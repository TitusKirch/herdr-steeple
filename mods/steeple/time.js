export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday'
];
const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec'
];
const two = (n) => String(n).padStart(2, '0');

export const clock = (at) => {
  const d = new Date(at);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
};
export const weekday = (at) => WEEKDAYS[new Date(at).getDay()];
export const date = (at) => {
  const d = new Date(at);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
};
export const dayTime = (at) => `${weekday(at).slice(0, 3)} ${clock(at)}`;
const partOfDay = (at) => {
  const h = new Date(at).getHours();
  return h < 5
    ? 'night'
    : h < 12
      ? 'morning'
      : h < 17
        ? 'afternoon'
        : h < 22
          ? 'evening'
          : 'night';
};
const sameDay = (a, b) =>
  new Date(a).toDateString() === new Date(b).toDateString();

/** A time ahead: "09:00" today, "tomorrow 09:00", "Tue 09:00" within the week, else the date. */
export const until = (at, now) =>
  sameDay(at, now)
    ? clock(at)
    : sameDay(at, now + DAY)
      ? `tomorrow ${clock(at)}`
      : at - now < 7 * DAY
        ? dayTime(at)
        : `${date(at)} ${clock(at)}`;

/** A moment as precisely as the stretch of time around it needs. */
export const moment = (at, span) =>
  span <= DAY ? clock(at) : span <= 8 * DAY ? dayTime(at) : date(at);

/** "today 21:40", "Saturday evening" */
export const roughly = (at, now) =>
  sameDay(at, now)
    ? `today ${clock(at)}`
    : at - now < 6 * DAY
      ? `${weekday(at)} ${partOfDay(at)}`
      : date(at);

export function age(ms) {
  const minutes = Math.floor(ms / MINUTE);
  if (minutes < 1) return '<1m';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}
