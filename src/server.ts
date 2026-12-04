import type { PluginContext, PluginRawEvent, ServerPlugin } from './sdk/server-api.js';
import { clearCache, fetchDrivesomeEvents, fetchStateEvents, matchesEventUrl, readEventPage, stateSlugFor, toRawEvent } from './scraper.js';

const DEFAULT_STATE = 'new-south-wales';

function probeState(value: unknown): string {
  return typeof value === 'string' && /^[a-z0-9-]+$/.test(value.trim()) ? value.trim() : DEFAULT_STATE;
}

function mapped(events: Awaited<ReturnType<typeof fetchStateEvents>>): PluginRawEvent[] {
  const out: PluginRawEvent[] = [];
  for (const event of events) {
    const raw = toRawEvent(event);
    if (raw && Date.parse(raw.startTime) > Date.now() - 36 * 3600_000) out.push(raw);
  }
  return out.sort((a, b) => a.startTime.localeCompare(b.startTime));
}

const plugin: ServerPlugin = {
  activate(ctx: PluginContext) {
    ctx.events.registerSource({
      id: 'drivesome-events',
      label: 'Drivesome events',
      description: "Car meets, shows, cruises and track days from Drivesome's public Australian calendar.",
      unofficial: true,
      areaScoped: false,
      async fetch(area) {
        try {
          const events = await fetchDrivesomeEvents(area);
          ctx.log.info(`Drivesome: ${events.length} events near ${area.city}`);
          return events;
        } catch (err) {
          throw new Error(`Drivesome: ${(err as Error).message}`);
        }
      },
    });

    ctx.events.registerImporter({
      id: 'drivesome-event',
      label: 'Drivesome',
      match: matchesEventUrl,
      async read(url: string): Promise<readonly PluginRawEvent[] | null> {
        const event = await readEventPage(url);
        return event ? [event] : null;
      },
    });

    ctx.router.get('/status', async (req, res) => {
      const state = probeState(req.query.state);
      try {
        const events = mapped(await fetchStateEvents(state));
        res.json({
          ok: true,
          state,
          events: events.length,
          next: events.slice(0, 5).map((e) => ({ title: e.title, startTime: e.startTime, venue: e.venueName })),
        });
      } catch (err) {
        res.status(502).json({ ok: false, state, error: (err as Error).message });
      }
    });

    ctx.router.post('/scrape-now', async (req, res) => {
      if (!ctx.auth.requireAdmin(req, res)) return;
      const body = (req.body ?? {}) as { state?: unknown; area?: { lat?: unknown; lng?: unknown; radiusKm?: unknown; city?: unknown } };
      const area = body.area;
      const hasArea = Number.isFinite(Number(area?.lat)) && Number.isFinite(Number(area?.lng));
      clearCache();
      try {
        const events = hasArea
          ? await fetchDrivesomeEvents({
              city: typeof area?.city === 'string' ? area.city : 'Drivesome',
              lat: Number(area?.lat),
              lng: Number(area?.lng),
              radiusKm: Number.isFinite(Number(area?.radiusKm)) ? Number(area?.radiusKm) : 100,
              topics: [],
              terms: [],
            })
          : mapped(await fetchStateEvents(probeState(body.state)));
        const stats = await ctx.events.ingest('drivesome-events', events);
        res.json({ ok: true, found: events.length, ...stats });
      } catch (err) {
        res.status(502).json({ ok: false, error: (err as Error).message });
      }
    });

    ctx.log.info(`Drivesome source ready (Australian state pages; default ${stateSlugFor(-33.419, 149.577) ?? DEFAULT_STATE})`);
  },
};

export default plugin;
