# Drivesome Events for PhotoScout

A PhotoScout event source for [Drivesome](https://drivesome.com/events), the Australian car-enthusiast social network. It brings car meets, shows, cruises and track days from Drivesome's public state calendars onto the Events page.

## How it reads the calendar

Drivesome's `/events/in/<state>` pages are server-rendered Next.js pages. Each one embeds the full upcoming list in its React Server Component payload:

```
self.__next_f.push([1,"…\"upcoming\":[…]"…])
```

The plugin fetches the state page for the area being refreshed, joins those chunks, reads the `upcoming` array and maps each listing. It does **not** call `/api/events/browse`: `robots.txt` disallows `/api` for ordinary clients. The public `/events/` pages are allowed.

One page covers a whole state, so a Bathurst area and an Eastern Creek area share one fetch. Results are cached for six hours.

## Times

Drivesome writes every Australian wall time as if the country were UTC+10, summer or winter. Its own pages add ten hours back, so the clock on the site is right, but the UTC instant underneath is wrong for daylight-saving states:

- a 2:00 pm Sydney event is stored as `04:00Z` instead of `03:00Z`;
- an 8:00 am Perth event is stored as `22:00Z` the day before instead of `00:00Z`.

The plugin rebuilds the intended wall time and converts it in the event's own IANA zone, so PhotoScout shows the same local time Drivesome does. Non-Australian listings are left as real UTC.

## Requirements

- PhotoScout 1.3 or newer.
- Outbound HTTPS to `drivesome.com`.

No browser, cookie or API key.

## Install

```bash
npm install
npm run check
```

Upload `dist/events.24thframe.drivesome-1.0.0.zip` under **Settings → Manage plugins → Upload**, or install it from the registry.

Then enable it. It appears under **Settings → Events → Sources** as **Drivesome events**.

## What it adds

- An event source, run once per events refresh. It reads the state page that contains the area, keeps listings within the area radius plus 25 km, and caches the page for six hours.
- A link importer: pasting a `https://drivesome.com/events/<slug>` link into **Add from a link** reads that event's schema.org JSON-LD.
- `GET /api/plugins/events.24thframe.drivesome/status?state=new-south-wales` for the next few listings.
- `POST /api/plugins/events.24thframe.drivesome/scrape-now` for admins. Body: `{ "state": "new-south-wales" }` or `{ "area": { "city": "Bathurst", "lat": -33.419, "lng": 149.577, "radiusKm": 100 } }`.

## Development

```bash
npm run typecheck
npm test
npm run build
```

## Known limits

- Recurring events carry one row: the **next** occurrence from `displayDate`. After that date passes, the next refresh advances it. The full future series is not expanded into separate rows.
- Only Australian state pages are mapped by coordinates. An area outside Australia falls back to a city slug such as `/events/in/london`, and returns nothing if Drivesome has no such page.
- The state pages are Next.js RSC payloads. If Drivesome changes framework or page shape, the parser needs updating; there is a shorter schema.org ItemList fallback.
- Drivesome's timezone bug is corrected by a fixed +10 reconstruction, which assumes its Australian listings all use that convention. A page that starts storing true UTC would need this rule removed.
