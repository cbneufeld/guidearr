import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import {
  browserTimeZone, zonedDayKey, addCalendarDays, calendarDate, calendarDayLabel,
  formatClock, zoneDescription, tabDateRange, WEEK_START_DAYS
} from '../public/timezone.js';
import { groupSchedule } from '../public/schedule.js';
import { groupMovieSchedule, movieDetail, movieStatusLabel } from '../public/movies.js';

const config = { DAYS_PAST: 1, DAYS_AHEAD: 28 };
const instant = value => new Date(value);

async function formatterHarness() {
  let constructions = 0;
  const source = (await readFile(new URL('../public/timezone.js', import.meta.url), 'utf8')).replace(/\bexport /g, '');
  const context = vm.createContext({
    Intl: { DateTimeFormat: function(...args) {
      constructions++;
      return new Intl.DateTimeFormat(...args);
    } }
  });
  vm.runInContext(source + '\nglobalThis.dateUI = { formatClock, formatInZone, calendarDayLabel, zoneDescription };', context);
  return { api: context.dateUI, constructions: () => constructions };
}

test('display formatters reuse equivalent options while preserving timezone, clock style, and DST', async () => {
  const { api, constructions } = await formatterHarness();
  const before = instant('2026-03-08T06:30:00Z');
  const after = instant('2026-03-08T07:30:00Z');
  assert.equal(api.formatClock(before, 'America/New_York'), formatClock(before, 'America/New_York'));
  assert.equal(api.formatClock(after, 'America/New_York'), formatClock(after, 'America/New_York'));
  assert.equal(constructions(), 1);
  api.formatClock(before, 'America/New_York', false);
  api.formatClock(before, 'Asia/Tokyo');
  assert.equal(constructions(), 3);
  const first = api.formatInZone(before, 'UTC', { year: 'numeric', month: 'long' });
  assert.equal(api.formatInZone(before, 'UTC', { month: 'long', year: 'numeric' }), first);
  assert.equal(constructions(), 4);
  api.calendarDayLabel('2026-03-08', { month: 'long', year: 'numeric', timeZone: 'Asia/Tokyo' });
  assert.equal(constructions(), 4, 'Calendar labels must force UTC and reuse equivalent formatting');
  assert.equal(api.calendarDayLabel('invalid'), '');
  assert.equal(constructions(), 4);
  assert.notEqual(api.zoneDescription('America/New_York', before), api.zoneDescription('America/New_York', after));
  assert.equal(constructions(), 5);
});

test('formatter keys treat undefined as omitted without masking invalid null options', async () => {
  const { api, constructions } = await formatterHarness();
  const now = instant('2026-12-12T12:00:00Z');
  const label = api.formatInZone(now, 'UTC');
  assert.equal(api.formatInZone(now, 'UTC', { year: undefined }), label);
  assert.equal(constructions(), 1);
  assert.throws(() => api.formatInZone(now, 'UTC', { year: null }));
  assert.equal(constructions(), 2);
});

test('display formatter cache is bounded and failed formats do not evict valid entries', async () => {
  const { api, constructions } = await formatterHarness();
  const zones = Intl.supportedValuesOf('timeZone').slice(0, 129);
  const now = instant('2026-12-12T12:00:00Z');
  for (const zone of zones.slice(0, 128)) api.formatInZone(now, zone);
  assert.equal(constructions(), 128);
  assert.throws(() => api.formatInZone(now, 'not-a-zone'));
  api.formatInZone(now, zones[0]);
  assert.equal(constructions(), 129, 'Invalid requests must not evict cached formatters');
  api.formatInZone(now, zones[128]);
  assert.equal(constructions(), 130);
  api.formatInZone(now, zones[128]);
  assert.equal(constructions(), 130);
  api.formatInZone(now, zones[0]);
  assert.equal(constructions(), 131, 'The oldest formatter must be evicted at the cache limit');
});

test('browser timezone detection safely falls back to UTC without location access', () => {
  assert.equal(browserTimeZone({ DateTimeFormat: () => ({ resolvedOptions: () => ({ timeZone: 'America/New_York' }) }) }), 'America/New_York');
  assert.equal(browserTimeZone({ DateTimeFormat: () => ({ resolvedOptions: () => ({}) }) }), 'UTC');
  assert.equal(browserTimeZone({ DateTimeFormat: () => ({ resolvedOptions: () => ({ timeZone: 'not-a-zone' }) }) }), 'UTC');
  assert.equal(browserTimeZone({ DateTimeFormat() { throw new Error('Unavailable'); } }), 'UTC');
});

test('Sunday and Today ranges are consecutive across DST, year, and leap-day boundaries', () => {
  for (const [now, sunday, today] of [
    ['2026-03-11T12:00:00Z', '2026-03-08', '2026-03-11'],
    ['2026-11-04T12:00:00Z', '2026-11-01', '2026-11-04'],
    ['2027-01-02T12:00:00Z', '2026-12-27', '2027-01-02'],
    ['2028-03-01T12:00:00Z', '2028-02-27', '2028-03-01'],
    ['2026-12-06T12:00:00Z', '2026-12-06', '2026-12-06']
  ]) {
    for (const WEEK_START of ['sunday', 'today']) {
      const options = { ...config, TIME_ZONE: 'America/New_York', WEEK_START };
      const start = WEEK_START === 'sunday' ? sunday : today;
      assert.deepEqual(tabDateRange('week', options, instant(now)), [start, addCalendarDays(start, 6)]);
      assert.deepEqual(tabDateRange('nextweek', options, instant(now)), [addCalendarDays(start, 7), addCalendarDays(start, 13)]);
      assert.deepEqual(tabDateRange('later', options, instant(now)), [addCalendarDays(start, 14), addCalendarDays(today, 28)]);
    }
  }
});

test('Sunday anchoring follows the viewer day even when UTC is already Monday', () => {
  const now = instant('2026-12-07T02:00:00Z');
  const options = { ...config, WEEK_START: 'sunday' };
  assert.deepEqual(tabDateRange('week', { ...options, TIME_ZONE: 'America/New_York' }, now), ['2026-12-06', '2026-12-12']);
  assert.deepEqual(tabDateRange('week', { ...options, TIME_ZONE: 'Asia/Tokyo' }, now), ['2026-12-06', '2026-12-12']);
  assert.deepEqual(tabDateRange('week', { ...options, WEEK_START: 'today', TIME_ZONE: 'Asia/Tokyo' }, now), ['2026-12-07', '2026-12-13']);
});

test('every weekday anchors seven-day periods for each day of its week across calendar boundaries', () => {
  for (const sunday of ['2026-03-08', '2026-11-01', '2026-12-27', '2028-02-27']) {
    for (const [index, WEEK_START] of WEEK_START_DAYS.entries()) {
      const start = addCalendarDays(sunday, index);
      for (let offset = 0; offset < 7; offset++) {
        const today = addCalendarDays(start, offset);
        const now = instant(`${today}T12:00:00Z`);
        const options = { ...config, TIME_ZONE: 'America/New_York', WEEK_START };
        assert.deepEqual(tabDateRange('week', options, now), [start, addCalendarDays(start, 6)]);
        assert.deepEqual(tabDateRange('nextweek', options, now), [addCalendarDays(start, 7), addCalendarDays(start, 13)]);
        assert.deepEqual(tabDateRange('later', options, now), [addCalendarDays(start, 14), addCalendarDays(today, 28)]);
      }
    }
  }
});

test('Monday starts follow the viewer date and invalid preferences fall back to Today', () => {
  const now = instant('2026-12-07T02:00:00Z');
  const options = { ...config, WEEK_START: 'monday' };
  assert.deepEqual(tabDateRange('week', { ...options, TIME_ZONE: 'America/New_York' }, now), ['2026-11-30', '2026-12-06']);
  assert.deepEqual(tabDateRange('week', { ...options, TIME_ZONE: 'Asia/Tokyo' }, now), ['2026-12-07', '2026-12-13']);
  for (const WEEK_START of [undefined, null, '', 'invalid', 'toString', 'MONDAY']) {
    assert.deepEqual(tabDateRange('week', { ...config, WEEK_START, TIME_ZONE: 'UTC' }, now), ['2026-12-07', '2026-12-13']);
  }
});

test('the same UTC air instant groups into different local days for different viewers', () => {
  const now = instant('2026-12-09T12:00:00Z');
  const data = { episodes: [{ id: 1, airDateUtc: '2026-12-09T07:30:00Z' }] };
  assert.deepEqual([...groupSchedule(data, { ...config, TIME_ZONE: 'America/New_York' }, now).days.keys()], ['2026-12-09']);
  assert.deepEqual([...groupSchedule(data, { ...config, TIME_ZONE: 'America/Los_Angeles' }, now).days.keys()], ['2026-12-08']);
  assert.deepEqual([...groupSchedule(data, { ...config, TIME_ZONE: 'Asia/Tokyo' }, now).days.keys()], ['2026-12-09']);
  assert.match(formatClock(instant(data.episodes[0].airDateUtc), 'America/New_York'), /02:30/);
  assert.match(formatClock(instant(data.episodes[0].airDateUtc), 'America/Los_Angeles'), /23:30/);
});

test('Eastern spring-forward skips the nonexistent hour and uses the air-date offset', () => {
  const before = instant('2026-03-08T06:30:00Z');
  const after = instant('2026-03-08T07:30:00Z');
  assert.match(formatClock(before, 'America/New_York'), /01:30/);
  assert.match(formatClock(after, 'America/New_York'), /03:30/);
  assert.notEqual(formatClock(before, 'America/New_York').split(' ').at(-1), formatClock(after, 'America/New_York').split(' ').at(-1));
  assert.equal(zonedDayKey(before, 'America/New_York'), '2026-03-08');
  assert.equal(zonedDayKey(after, 'America/New_York'), '2026-03-08');
  assert.equal(addCalendarDays('2026-03-08', 1), '2026-03-09');
});

test('Eastern fall-back preserves two distinct air instants with the same clock time', () => {
  const first = instant('2026-11-01T05:30:00Z');
  const second = instant('2026-11-01T06:30:00Z');
  assert.match(formatClock(first, 'America/New_York'), /01:30/);
  assert.match(formatClock(second, 'America/New_York'), /01:30/);
  assert.notEqual(formatClock(first, 'America/New_York'), formatClock(second, 'America/New_York'));
  const data = groupSchedule({ episodes: [
    { id: 1, airDateUtc: first.toISOString() }, { id: 2, airDateUtc: second.toISOString() }
  ] }, { ...config, TIME_ZONE: 'America/New_York' }, second);
  assert.equal(data.days.get('2026-11-01').length, 2);
  assert.equal(data.days.get('2026-11-01')[1].dt - data.days.get('2026-11-01')[0].dt, 3600000);
});

test('calendar arithmetic handles fractional offsets, date-line and year/leap boundaries', () => {
  assert.equal(zonedDayKey(instant('2026-12-08T20:00:00Z'), 'Asia/Kathmandu'), '2026-12-09');
  assert.match(formatClock(instant('2026-12-08T20:00:00Z'), 'Asia/Kathmandu'), /01:45/);
  assert.equal(zonedDayKey(instant('2026-12-31T12:00:00Z'), 'Pacific/Kiritimati'), '2027-01-01');
  assert.equal(addCalendarDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addCalendarDays('2028-02-28', 1), '2028-02-29');
  assert.equal(calendarDate('2026-02-30'), null);
  assert.throws(() => addCalendarDays('invalid', 1));
  assert.match(formatClock(instant('2026-12-09T05:00:00Z'), 'America/New_York'), /00:00/);
  assert.match(zoneDescription('America/New_York', instant('2026-07-01T12:00:00Z')), /America\/New_York/);
});

test('tab and horizon boundaries use local calendar days rather than server UTC or 24h increments', () => {
  const ny = { ...config, TIME_ZONE: 'America/New_York' };
  assert.deepEqual(tabDateRange('week', ny, instant('2026-03-08T12:00:00Z')), ['2026-03-08', '2026-03-14']);
  assert.deepEqual(tabDateRange('nextweek', ny, instant('2026-03-08T12:00:00Z')), ['2026-03-15', '2026-03-21']);
  assert.deepEqual(tabDateRange('later', ny, instant('2026-03-08T12:00:00Z')), ['2026-03-22', '2026-04-05']);
  const dates = ['2026-12-07T04:59:00Z', '2026-12-07T05:00:00Z', '2027-01-06T04:59:00Z', '2027-01-06T05:00:00Z'];
  const data = groupSchedule({ episodes: dates.map((airDateUtc, id) => ({ id, airDateUtc })) }, ny, instant('2026-12-08T17:00:00Z'));
  assert.deepEqual([...data.days.values()].flat().map(entry => entry.ep.id), [1, 2]);
});

test('movie release dates never shift when viewer timezones differ', () => {
  const now = instant('2026-12-08T12:00:00Z');
  const input = {
    movies: [{ id: 1, title: 'Movie', status: 'available', releases: { digital: '2026-12-08' }, genres: [] }],
    events: [{ id: '1:digital:2026-12-08', movieId: 1, type: 'digital', date: '2026-12-08' }]
  };
  const labels = [];
  for (const TIME_ZONE of ['America/New_York', 'America/Los_Angeles', 'Asia/Tokyo', 'Pacific/Kiritimati']) {
    const data = groupMovieSchedule(input, { ...config, TIME_ZONE }, now);
    assert.ok(data.days.has('2026-12-08'));
    assert.equal(data.days.get('2026-12-08')[0].event.date, '2026-12-08');
    labels.push(calendarDayLabel('2026-12-08', { year: 'numeric', month: 'long', day: 'numeric' }));
    assert.match(movieDetail(data.days.get('2026-12-08')[0], data, String), /December 8, 2026/);
  }
  assert.equal(new Set(labels).size, 1);
});

test('movie waiting/released wording uses the viewer date without changing availability facts', () => {
  const movie = { status: 'missing', releases: { digital: '2026-12-08' } };
  const now = instant('2026-12-08T04:00:00Z');
  assert.match(movieStatusLabel(movie, now, 'America/New_York').label, /Waiting for home release/);
  assert.match(movieStatusLabel(movie, now, 'Asia/Tokyo').label, /Released/);
  assert.match(movieStatusLabel({ ...movie, status: 'available' }, now, 'America/New_York').label, /In library/);
});
