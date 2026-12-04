import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  inferTimezone,
  matchesEventUrl,
  parseUpcoming,
  stateSlugFor,
  toRawEvent,
  trueInstant,
  withinArea,
} from '../src/scraper.js';

test('Australian wall times are rebuilt from Drivesome’s fixed UTC+10', () => {
  assert.equal(trueInstant('2026-12-05T04:00:00.000Z', 'Australia/Sydney'), '2026-12-05T03:00:00.000Z');
  assert.equal(trueInstant('2026-12-04T22:00:00.000Z', 'Australia/Perth'), '2026-12-05T00:00:00.000Z');
  assert.equal(trueInstant('2026-12-05T05:00:00.000Z', 'Australia/Adelaide'), '2026-12-05T04:30:00.000Z');
  assert.equal(trueInstant('2026-12-04T20:30:00.000Z', 'Australia/Brisbane'), '2026-12-04T20:30:00.000Z');
});

test('a real UTC listing is left alone', () => {
  assert.equal(trueInstant('2026-12-03T22:00:00.000Z', 'America/Chicago'), '2026-12-03T22:00:00.000Z');
});

test('the RSC payload yields the upcoming list, not the past one', () => {
  const payload = {
    upcoming: [
      { id: 'a', title: 'First meet', slug: 'first-meet', displayDate: '2026-12-05T04:00:00.000Z' },
      { id: 'b', title: 'Second meet', slug: 'second-meet', displayDate: '2026-12-06T04:00:00.000Z' },
    ],
    past: [{ id: 'c', title: 'Old meet', slug: 'old-meet', displayDate: '2026-01-01T00:00:00.000Z' }],
  };
  const html = `self.__next_f.push([1,${JSON.stringify(JSON.stringify(payload))}])`;
  const events = parseUpcoming(html);
  assert.deepEqual(events.map((event) => event.id), ['a', 'b']);
});

test('a recurring Sydney event uses its next date and keeps its duration', () => {
  const raw = toRawEvent({
    id: 'cmuc6alu000rjkv3zqlzuemzi',
    title: 'Forbynats 2, Sydney Dragway',
    slug: 'forbynats-2-sydney-dragway',
    startDate: '2026-06-01T04:00:00.000Z',
    endDate: '2026-06-01T08:00:00.000Z',
    displayDate: '2026-12-05T04:00:00.000Z',
    timezone: 'Australia/Sydney',
    location: 'Sydney Dragway',
    address: '396 Ferrers Rd, Eastern Creek NSW 2766',
    locationLat: -33.8064,
    locationLng: 150.8686,
    eventType: 'TRACK_DAY',
  });
  assert.ok(raw);
  assert.equal(raw.startTime, '2026-12-05T03:00:00.000Z');
  assert.equal(raw.endTime, '2026-12-05T07:00:00.000Z');
  assert.equal(raw.dateOnly, false);
  assert.equal(raw.category, 'Motorsport');
  assert.equal(raw.url, 'https://drivesome.com/events/forbynats-2-sydney-dragway');
});

test('a time-unknown Sydney event is all day on the intended local date', () => {
  const raw = toRawEvent({
    id: 'd',
    title: 'Bay Area Hot Rods 50th',
    slug: 'bay-area-hot-rods-50th',
    startDate: '2027-01-29T23:00:00.000Z',
    displayDate: '2027-01-29T23:00:00.000Z',
    timeUnknown: true,
    timezone: 'Australia/Sydney',
    address: 'Ramsgate RSL, Sydney, NSW',
  });
  assert.ok(raw);
  assert.equal(raw.dateOnly, true);
  assert.equal(raw.startTime, '2027-01-29T13:00:00.000Z');
  assert.equal(raw.endTime, undefined);
});

test('a time-unknown multi-day event covers its final day', () => {
  const raw = toRawEvent({
    id: 'e',
    title: 'Sydney Harbour Concours',
    slug: 'sydney-harbour-concours',
    startDate: '2027-02-25T23:00:00.000Z',
    endDate: '2027-02-27T23:00:00.000Z',
    displayDate: '2027-02-25T23:00:00.000Z',
    timeUnknown: true,
    timezone: 'Australia/Sydney',
  });
  assert.ok(raw);
  assert.equal(raw.startTime, '2027-02-25T13:00:00.000Z');
  assert.equal(raw.endTime, '2027-02-28T13:00:00.000Z');
});

test('state pages are chosen from the area coordinates', () => {
  assert.equal(stateSlugFor(-33.419, 149.577), 'new-south-wales'); // Bathurst
  assert.equal(stateSlugFor(-33.8688, 151.2093), 'new-south-wales'); // Sydney
  assert.equal(stateSlugFor(-37.8136, 144.9631), 'victoria'); // Melbourne
  assert.equal(stateSlugFor(-27.4698, 153.0251), 'queensland'); // Brisbane
  assert.equal(stateSlugFor(-31.9523, 115.8613), 'western-australia'); // Perth
  assert.equal(stateSlugFor(-34.9285, 138.6007), 'south-australia'); // Adelaide
  assert.equal(stateSlugFor(-42.8821, 147.3272), 'tasmania'); // Hobart
  assert.equal(stateSlugFor(-12.4634, 130.8456), 'northern-territory'); // Darwin
  assert.equal(stateSlugFor(-35.2809, 149.13), 'australian-capital-territory'); // Canberra
  assert.equal(stateSlugFor(-36.0737, 146.9135), 'new-south-wales'); // Albury
  assert.equal(stateSlugFor(51.5072, -0.1276), null); // London
});

test('an area keeps its own events and drops the other end of the state', () => {
  const bathurst = { lat: -33.419, lng: 149.577, radiusKm: 100 };
  const lithgow = { lat: -33.48, lng: 150.15 };
  const sydney = { lat: -33.8688, lng: 151.2093 };
  assert.equal(
    withinArea({ ...baseRaw, ...lithgow }, bathurst),
    true
  );
  assert.equal(
    withinArea({ ...baseRaw, ...sydney }, bathurst),
    false
  );
});

test('the importer matches event pages but not city listings', () => {
  assert.equal(matchesEventUrl('https://drivesome.com/events/forbynats-2-sydney-dragway'), true);
  assert.equal(matchesEventUrl('https://www.drivesome.com/events/cars-under-the-stars-wetherill-park/'), true);
  assert.equal(matchesEventUrl('https://drivesome.com/events/in/sydney'), false);
  assert.equal(matchesEventUrl('https://drivesome.com/events'), false);
});

test('an Australian address supplies the timezone when the listing omits it', () => {
  assert.equal(inferTimezone('396 Ferrers Rd, Eastern Creek NSW 2766'), 'Australia/Sydney');
  assert.equal(inferTimezone('Melbourne VIC 3000'), 'Australia/Melbourne');
  assert.equal(inferTimezone('Lone Oak, TX'), null);
});

const baseRaw = {
  sourceId: 'drivesome:x',
  title: 'Test',
  startTime: '2026-12-05T03:00:00.000Z',
};
