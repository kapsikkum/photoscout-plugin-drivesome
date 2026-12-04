import type { PluginEventLocation, PluginRawEvent } from './sdk/server-api.js';

export const BASE = 'https://drivesome.com';
export const USER_AGENT = 'PhotoScout/1.3 (+https://github.com/24th-Frame-Media/photoscout)';
const PAGE_TIMEOUT_MS = 20_000;
export const CACHE_TTL_MS = 6 * 3600_000;

/** One event as the state page's Next.js RSC payload carries it. */
export interface DrivesomeEvent {
  id?: string;
  title?: string;
  slug?: string;
  description?: string | null;
  coverImage?: string | null;
  flyerUrl?: string | null;
  location?: string | null;
  address?: string | null;
  locationLat?: number | null;
  locationLng?: number | null;
  startDate?: string | null;
  endDate?: string | null;
  displayDate?: string | null;
  timeUnknown?: boolean | null;
  displayDateTba?: boolean | null;
  timezone?: string | null;
  eventType?: string | null;
  ticketPrice?: string | null;
  isRecurring?: boolean | null;
  recurrencePattern?: string | null;
}

interface StateBox {
  slug: string;
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

/**
 * Rough Australian state boxes, for choosing which Drivesome listing page to
 * read. Exact borders are not needed: an area a few kilometres over a line
 * still reads the neighbouring state's page and returns its own events.
 */
const STATE_BOXES: StateBox[] = [
  { slug: 'australian-capital-territory', minLat: -35.95, maxLat: -35.1, minLng: 148.75, maxLng: 149.4 },
  { slug: 'tasmania', minLat: -43.7, maxLat: -39.0, minLng: 143.8, maxLng: 148.6 },
  { slug: 'western-australia', minLat: -35.2, maxLat: -13.6, minLng: 112.9, maxLng: 129.1 },
  { slug: 'south-australia', minLat: -38.2, maxLat: -25.9, minLng: 128.9, maxLng: 141.1 },
  { slug: 'northern-territory', minLat: -26.1, maxLat: -10.9, minLng: 128.9, maxLng: 138.1 },
  { slug: 'queensland', minLat: -29.2, maxLat: -9.9, minLng: 138.0, maxLng: 154.0 },
];

/** The Victorian border with NSW: the Murray, then south-east to the coast. */
function onTheMurray(lng: number): number {
  return lng < 148 ? -36.08 : -36.08 - (lng - 148) * 0.71;
}

export function stateSlugFor(lat: number, lng: number): string | null {
  for (const box of STATE_BOXES) {
    if (lat >= box.minLat && lat <= box.maxLat && lng >= box.minLng && lng <= box.maxLng) return box.slug;
  }
  // Victoria and NSW share a long border; check the line before the NSW box
  // so Melbourne does not read the NSW calendar, and Wagga does not read VIC.
  if (lat >= -39.2 && lat <= -33.9 && lng >= 140.9 && lng <= 150.1) {
    return lat < onTheMurray(lng) ? 'victoria' : 'new-south-wales';
  }
  if (lat >= -37.6 && lat <= -28.1 && lng >= 140.9 && lng <= 154.0) return 'new-south-wales';
  return null;
}

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function zoneOffsetMinutes(at: Date, timeZone: string): number {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts = Object.fromEntries(
    dtf.formatToParts(at).filter((part) => part.type !== 'literal').map((part) => [part.type, part.value])
  ) as Record<string, string>;
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return (asUtc - at.getTime()) / 60000;
}

/** A wall-clock Date (its UTC fields are the local clock) in a real zone, as a real instant. */
export function wallToUtc(wall: Date, timeZone: string): Date {
  let ms = wall.getTime();
  for (let i = 0; i < 3; i++) {
    const next = wall.getTime() - zoneOffsetMinutes(new Date(ms), timeZone) * 60000;
    if (next === ms) break;
    ms = next;
  }
  return new Date(ms);
}

const AUSTRALIA = /^Australia\//;

/**
 * Drivesome stores every Australian wall time as if the country were UTC+10,
 * summer or winter. Its pages add ten hours back, so the clock shown on the
 * site is right — but the UTC instant underneath is an hour late in Sydney,
 * Melbourne, Adelaide and Hobart during daylight saving, and two hours early
 * in Perth. Rebuild the intended wall time, then convert it in the event's
 * own zone. Non-Australian listings are left alone; their instants are real.
 */
export function trueInstant(iso: string, timeZone: string | null): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  const tz = timeZone || 'Australia/Sydney';
  if (!AUSTRALIA.test(tz)) return at.toISOString();
  return wallToUtc(new Date(at.getTime() + 10 * 3600_000), tz).toISOString();
}

/** The intended local date of an Australian timestamp, and its midnight as a real instant. */
export function localDateMidnight(iso: string, timeZone: string | null, plusDays = 0): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  const tz = timeZone || 'Australia/Sydney';
  if (AUSTRALIA.test(tz)) {
    const wall = new Date(at.getTime() + 10 * 3600_000);
    const midnight = new Date(Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate() + plusDays));
    return wallToUtc(midnight, tz).toISOString();
  }
  const dtf = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  const parts = Object.fromEntries(dtf.formatToParts(at).filter((p) => p.type !== 'literal').map((p) => [p.type, p.value])) as Record<string, string>;
  const midnight = new Date(Date.UTC(+parts.year, +parts.month - 1, +parts.day + plusDays));
  return wallToUtc(midnight, tz).toISOString();
}

function localDayDifference(from: string, to: string, timeZone: string | null): number {
  const tz = timeZone || 'Australia/Sydney';
  const dateOf = (iso: string): number => {
    const at = new Date(iso);
    if (AUSTRALIA.test(tz)) {
      const wall = new Date(at.getTime() + 10 * 3600_000);
      return Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate());
    }
    const dtf = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
    const p = Object.fromEntries(dtf.formatToParts(at).filter((x) => x.type !== 'literal').map((x) => [x.type, x.value])) as Record<string, string>;
    return Date.UTC(+p.year, +p.month - 1, +p.day);
  };
  return Math.round((dateOf(to) - dateOf(from)) / 86400000);
}

/** A state page's escaped RSC chunks, concatenated into the flight payload. */
export function decodeRsc(html: string): string {
  const chunk = /self\.__next_f\.push\(\[1,\s*"((?:[^"\\]|\\.)*)"\s*\]\)/g;
  let out = '';
  for (const match of html.matchAll(chunk)) {
    try {
      out += JSON.parse(`"${match[1]}"`);
    } catch {
      // A malformed chunk is not worth losing the rest of the page over.
    }
  }
  return out;
}

/** The balanced JSON array starting at `start`, string-aware. */
function balancedArray(text: string, start: number): string | null {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === '[' || char === '{') depth++;
    else if (char === ']' || char === '}') {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

function jsonLdBlocks(html: string): unknown[] {
  const blocks = [...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  const out: unknown[] = [];
  for (const block of blocks) {
    try {
      out.push(JSON.parse(block[1]));
    } catch {
      // Ignore malformed blocks; the RSC is the primary source.
    }
  }
  return out;
}

function eventFromJsonLd(node: Record<string, unknown>, fallbackUrl = ''): DrivesomeEvent | null {
  const url = typeof node.url === 'string' ? node.url : fallbackUrl;
  const slug = url.match(/\/events\/([^/?#]+)/)?.[1] ?? '';
  const name = typeof node.name === 'string' ? node.name : '';
  const startDate = typeof node.startDate === 'string' ? node.startDate : '';
  if (!name || !startDate) return null;
  const location = (node.location ?? {}) as Record<string, unknown>;
  const geo = (location.geo ?? {}) as Record<string, unknown>;
  const image = Array.isArray(node.image) ? node.image[0] : node.image;
  const address = typeof location.address === 'string'
    ? location.address
    : typeof (location.address as Record<string, unknown> | undefined)?.streetAddress === 'string'
      ? [
          (location.address as Record<string, unknown>).streetAddress,
          (location.address as Record<string, unknown>).addressLocality,
          (location.address as Record<string, unknown>).addressRegion,
          (location.address as Record<string, unknown>).postalCode,
        ].filter(Boolean).join(', ')
      : '';
  return {
    id: slug || url,
    title: name,
    slug,
    description: typeof node.description === 'string' ? node.description : '',
    coverImage: typeof image === 'string' ? image : null,
    location: typeof location.name === 'string' ? location.name : '',
    address,
    locationLat: Number.isFinite(Number(geo.latitude)) ? Number(geo.latitude) : null,
    locationLng: Number.isFinite(Number(geo.longitude)) ? Number(geo.longitude) : null,
    startDate,
    endDate: typeof node.endDate === 'string' ? node.endDate : null,
    displayDate: startDate,
    timeUnknown: false,
    timezone: inferTimezone(address),
    eventType: null,
    ticketPrice: null,
  };
}

/** The next-occurrence list from a state page, with a JSON-LD fallback. */
export function parseUpcoming(html: string): DrivesomeEvent[] {
  const payload = decodeRsc(html);
  const key = '"upcoming":[';
  const at = payload.indexOf(key);
  if (at >= 0) {
    const json = balancedArray(payload, at + key.length - 1);
    if (json) {
      try {
        const parsed = JSON.parse(json) as unknown;
        if (Array.isArray(parsed)) return parsed as DrivesomeEvent[];
      } catch {
        // Fall through to the much shorter schema.org list.
      }
    }
  }
  const out: DrivesomeEvent[] = [];
  for (const block of jsonLdBlocks(html)) {
    const nodes = Array.isArray(block) ? block : [block];
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue;
      const record = node as Record<string, unknown>;
      if (record['@type'] === 'Event') {
        const event = eventFromJsonLd(record);
        if (event) out.push(event);
      } else if (record['@type'] === 'ItemList' && Array.isArray(record.itemListElement)) {
        for (const item of record.itemListElement as Record<string, unknown>[]) {
          const inner = item?.item as Record<string, unknown> | undefined;
          if (inner?.['@type'] === 'Event') {
            const event = eventFromJsonLd(inner);
            if (event) out.push(event);
          }
        }
      }
    }
  }
  return out;
}

export function inferTimezone(address: string | null | undefined): string | null {
  const text = (address ?? '').toUpperCase();
  if (/\b(NSW|ACT)\b/.test(text)) return 'Australia/Sydney';
  if (/\bVIC\b/.test(text)) return 'Australia/Melbourne';
  if (/\bQLD\b/.test(text)) return 'Australia/Brisbane';
  if (/\bSA\b/.test(text)) return 'Australia/Adelaide';
  if (/\bWA\b/.test(text)) return 'Australia/Perth';
  if (/\bTAS\b/.test(text)) return 'Australia/Hobart';
  if (/\bNT\b/.test(text)) return 'Australia/Darwin';
  return null;
}

const CATEGORY: Record<string, string> = {
  TRACK_DAY: 'Motorsport',
  CAR_SHOW: 'Cars & bikes',
  MEET: 'Cars & bikes',
  CRUISE: 'Cars & bikes',
};

/** One Drivesome listing as the event engine's raw shape. */
export function toRawEvent(ev: DrivesomeEvent): PluginRawEvent | null {
  if (!ev.id || !ev.title) return null;
  const display = ev.displayDate || ev.startDate;
  if (!display) return null;
  const timezone = ev.timezone || inferTimezone(ev.address);
  const dateOnly = ev.timeUnknown === true || ev.displayDateTba === true;

  let startTime: string;
  let endTime: string | undefined;
  if (dateOnly) {
    startTime = localDateMidnight(display, timezone);
    if (ev.endDate && ev.startDate && Date.parse(ev.endDate) > Date.parse(ev.startDate)) {
      const days = localDayDifference(display, ev.endDate, timezone);
      if (days > 0) endTime = localDateMidnight(display, timezone, days + 1);
    }
  } else {
    startTime = trueInstant(display, timezone);
    if (ev.endDate && ev.startDate && Date.parse(ev.endDate) > Date.parse(ev.startDate)) {
      endTime = new Date(Date.parse(startTime) + (Date.parse(ev.endDate) - Date.parse(ev.startDate))).toISOString();
    }
  }

  const url = ev.slug ? `${BASE}/events/${ev.slug}` : undefined;
  const category = CATEGORY[ev.eventType ?? ''] ?? undefined;
  return {
    sourceId: `drivesome:${ev.id}`,
    title: ev.title.trim(),
    ...(ev.description ? { description: ev.description } : {}),
    startTime,
    ...(endTime ? { endTime } : {}),
    dateOnly,
    ...(ev.location ? { venueName: ev.location } : {}),
    ...(ev.address ? { address: ev.address } : {}),
    ...(Number.isFinite(Number(ev.locationLat)) ? { lat: Number(ev.locationLat) } : {}),
    ...(Number.isFinite(Number(ev.locationLng)) ? { lng: Number(ev.locationLng) } : {}),
    ...(url ? { url } : {}),
    ...(ev.coverImage ? { imageUrl: ev.coverImage } : {}),
    ...(ev.ticketPrice ? { priceText: ev.ticketPrice } : {}),
    ...(category ? { category } : {}),
    isOnline: false,
  };
}

const cache = new Map<string, { at: number; events: DrivesomeEvent[] }>();
const inFlight = new Map<string, Promise<DrivesomeEvent[]>>();

export function clearCache(): void {
  cache.clear();
  inFlight.clear();
}

async function fetchPage(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { accept: 'text/html', 'user-agent': USER_AGENT },
    redirect: 'follow',
    signal: AbortSignal.timeout(PAGE_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url.replace(BASE, '')}`);
  return res.text();
}

/** All upcoming events on one state page, cached for six hours. */
export async function fetchStateEvents(state: string): Promise<DrivesomeEvent[]> {
  const hit = cache.get(state);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.events;
  const already = inFlight.get(state);
  if (already) return already;

  const request = (async () => {
    const html = await fetchPage(`${BASE}/events/in/${state}`);
    const events = parseUpcoming(html);
    if (events.length === 0) throw new Error(`No events found on /events/in/${state}`);
    cache.set(state, { at: Date.now(), events });
    return events;
  })().finally(() => inFlight.delete(state));

  inFlight.set(state, request);
  return request;
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = (deg: number): number => (deg * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Whether a listing belongs to an area, with a little slack for a venue just over the line. */
export function withinArea(event: PluginRawEvent, area: Pick<PluginEventLocation, 'lat' | 'lng' | 'radiusKm'>): boolean {
  if (event.lat == null || event.lng == null) return true;
  return haversineKm(area.lat, area.lng, event.lat, event.lng) <= area.radiusKm + 25;
}

/** Read one area's Australian state page and keep the events around it. */
export async function fetchDrivesomeEvents(area: PluginEventLocation): Promise<PluginRawEvent[]> {
  const state = stateSlugFor(area.lat, area.lng);
  const inAustralia = state !== null;
  const slug = state ?? slugify(area.city);
  if (!slug) return [];

  let events: DrivesomeEvent[];
  try {
    events = await fetchStateEvents(slug);
  } catch (err) {
    // A city slug for a place Drivesome does not cover is simply empty; a
    // failing Australian state page is worth reporting to the refresh status.
    if (!inAustralia) return [];
    throw err;
  }

  const out: PluginRawEvent[] = [];
  const cutoff = Date.now() - 36 * 3600_000;
  for (const ev of events) {
    const raw = toRawEvent(ev);
    if (!raw) continue;
    if (Date.parse(raw.startTime) < cutoff) continue;
    if (!withinArea(raw, area)) continue;
    out.push(raw);
  }
  out.sort((a, b) => a.startTime.localeCompare(b.startTime));
  return out;
}

/** One event page, for "Add from a link". */
export async function readEventPage(url: string): Promise<PluginRawEvent | null> {
  try {
    const html = await fetchPage(url);
    for (const block of jsonLdBlocks(html)) {
      const nodes = Array.isArray(block) ? block : [block];
      for (const node of nodes) {
        if (!node || typeof node !== 'object') continue;
        const record = node as Record<string, unknown>;
        if (record['@type'] !== 'Event') continue;
        const event = eventFromJsonLd(record, url);
        const raw = event ? toRawEvent(event) : null;
        if (raw) return raw;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function matchesEventUrl(url: string): boolean {
  return /^https?:\/\/(?:www\.)?drivesome\.com\/events\/(?!in(?:\/|$))[^/?#]+\/?$/i.test(url);
}
