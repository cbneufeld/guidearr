const dayFormatters = new Map();
const displayFormatters = new Map();
export const WEEK_START_DAYS = Object.freeze(['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']);

function displayFormatter(options) {
  const key = JSON.stringify(Object.entries(options).filter(([, value]) => value !== undefined)
    .sort(([a], [b]) => a.localeCompare(b)));
  if (!displayFormatters.has(key)) {
    const formatter = new Intl.DateTimeFormat(undefined, options);
    if (displayFormatters.size >= 128) displayFormatters.delete(displayFormatters.keys().next().value);
    displayFormatters.set(key, formatter);
  }
  return displayFormatters.get(key);
}

export function browserTimeZone(intl = Intl) {
  try {
    const zone = intl.DateTimeFormat().resolvedOptions().timeZone;
    if (typeof zone !== 'string' || !zone) return 'UTC';
    new Intl.DateTimeFormat(undefined, { timeZone: zone }).format();
    return zone;
  } catch {
    return 'UTC';
  }
}

export function zonedDayKey(date, timeZone = browserTimeZone()) {
  if (!dayFormatters.has(timeZone)) {
    if (dayFormatters.size >= 64) dayFormatters.delete(dayFormatters.keys().next().value);
    dayFormatters.set(timeZone, new Intl.DateTimeFormat('en-US-u-ca-gregory-nu-latn', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit'
    }));
  }
  const parts = Object.fromEntries(dayFormatters.get(timeZone).formatToParts(date).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function calendarDate(key) {
  if (typeof key !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
  const date = new Date(key + 'T12:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === key ? date : null;
}

export function addCalendarDays(key, days) {
  const date = calendarDate(key);
  if (!date || !Number.isInteger(days)) throw new RangeError('Invalid calendar date or day offset.');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function calendarDayLabel(key, options = { year: 'numeric', month: 'short', day: 'numeric' }) {
  const date = calendarDate(key);
  // Calendar dates are not instants. Format in UTC only to preserve their written date.
  return date ? displayFormatter({ ...options, timeZone: 'UTC' }).format(date) : '';
}

export function formatInZone(date, timeZone = browserTimeZone(), options = {}) {
  return displayFormatter({ ...options, timeZone }).format(date);
}

export function formatClock(date, timeZone = browserTimeZone(), use24h = true) {
  return formatInZone(date, timeZone, {
    hour: '2-digit', minute: '2-digit', hourCycle: use24h ? 'h23' : 'h12', timeZoneName: 'short'
  });
}

export function zoneDescription(timeZone, date = new Date()) {
  const abbreviation = displayFormatter({ timeZone, timeZoneName: 'short' })
    .formatToParts(date).find(part => part.type === 'timeZoneName')?.value || timeZone;
  return `${timeZone} (${abbreviation})`;
}

export function tabDateRange(tab, config, now = new Date()) {
  const today = zonedDayKey(now, config.TIME_ZONE || browserTimeZone());
  const weekday = WEEK_START_DAYS.indexOf(config.WEEK_START);
  const start = weekday === -1 ? today
    : addCalendarDays(today, -((calendarDate(today).getUTCDay() - weekday + 7) % 7));
  const offsets = {
    week: [0, 6], nextweek: [7, 13]
  }[tab];
  if (offsets) return offsets.map(offset => addCalendarDays(start, offset));
  return [addCalendarDays(start, tab === 'later' ? 14 : 0), addCalendarDays(today, config.DAYS_AHEAD)];
}
