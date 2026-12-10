import { DAY, HOUR, MINUTE } from './time.js';

/** The stretches of time the graphs can show, and how many points each is drawn with. */
export const RANGES = [
  { id: '1h', label: 'last hour', span: HOUR, points: 60 },
  { id: '3h', label: 'last 3 hours', span: 3 * HOUR, points: 36 },
  { id: '6h', label: 'last 6 hours', span: 6 * HOUR, points: 72 },
  { id: '9h', label: 'last 9 hours', span: 9 * HOUR, points: 108 },
  { id: '12h', label: 'last 12 hours', span: 12 * HOUR, points: 96 },
  { id: '24h', label: 'last 24 hours', span: DAY, points: 96 },
  { id: '7d', label: 'last 7 days', span: 7 * DAY, points: 84 },
  { id: '30d', label: 'last 30 days', span: 30 * DAY, points: 30 }
];

/** The session as a range: from its start, in steps of 5 minutes, at least 15. */
export function sessionRange(start, now) {
  const step = 5 * MINUTE,
    span = Math.max(3 * step, Math.ceil((now - start) / step) * step);
  return {
    id: 'session',
    name: 'Session',
    label: 'this session',
    span,
    points: Math.max(12, Math.min(120, Math.round(span / (5 * MINUTE))))
  };
}

const clamp = (v) => Math.max(0, Math.min(100, v));

/** Reads SAMPLE's output; null when the machine can't be read this way. */
export function parseSample(text) {
  const lines = text
    .trim()
    .split('\n')
    .map((line) => line.trim().split(/\s+/));
  const row = (name) =>
    lines
      .find((line) => line[0] === name)
      ?.slice(1)
      .map(Number);
  const cpu = row('cpu'),
    mem = row('mem'),
    disk = row('disk');
  if (!cpu || cpu.length < 4 || !mem?.[0]) return null;
  // user nice system idle iowait irq softirq steal; guest time is already inside user.
  const total = cpu.slice(0, 8).reduce((sum, v) => sum + v, 0);
  return {
    total,
    idle: cpu[3] + (cpu[4] ?? 0),
    memory: mem[0],
    ram: clamp(100 - (mem[1] / mem[0]) * 100),
    disk:
      disk && disk[0] + disk[1] > 0
        ? clamp((disk[0] / (disk[0] + disk[1])) * 100)
        : null,
    free: disk ? disk[1] * 1024 : null
  };
}

/** CPU use between two samples, or null when the counters can't be compared (a reboot). */
export function cpuBetween(before, after) {
  const total = after.total - (before?.total ?? Infinity);
  if (!(total > 0)) return null;
  return clamp((1 - (after.idle - before.idle) / total) * 100);
}

/** The last hour with a reading added, one averaged point per minute: [minute, cpu, ram, readings]. */
export function addReading(hour, at, cpu, ram) {
  const minute = Math.floor(at / MINUTE) * MINUTE;
  const kept = hour.filter((row) => row[0] >= at - HOUR - MINUTE);
  const last = kept.at(-1);
  if (last?.[0] !== minute) return [...kept, [minute, cpu, ram, 1]];
  const n = last[3],
    average = (old, value) => (old * n + value) / (n + 1);
  return [
    ...kept.slice(0, -1),
    [minute, average(last[1], cpu), average(last[2], ram), n + 1]
  ];
}

/**
 * Reads HISTORY's output: { recording, rows: [[ms, cpu, ram], ...] } with rows in time order.
 * `recording`: something was written in the last minutes, even if it doesn't make a row yet.
 */
export function parseHistory(text, memory) {
  const lines = text.trim().split('\n'),
    rows = [];
  for (const line of lines) {
    const [at, cpu, available] = line.split(' ').map(Number);
    if (!(at > 0)) continue;
    rows.push([
      at * 1000,
      Number.isFinite(cpu) ? clamp(cpu) : null,
      memory && Number.isFinite(available)
        ? clamp(100 - (available / memory) * 100)
        : null
    ]);
  }
  return { recording: lines.includes('recording'), rows };
}

// Drawing asks for the same points many times a minute. Rows are never changed, only replaced.
const drawn = new WeakMap();
export function points(rows, column, range, now) {
  const step = range.span / range.points / 4,
    time = Math.ceil(now / step) * step,
    key = `${column} ${range.id}`;
  if (!drawn.has(rows)) drawn.set(rows, new Map());
  const known = drawn.get(rows).get(key);
  if (known?.time === time) return known.points;
  const fresh = bucket(rows, column, range, time);
  drawn.get(rows).set(key, { time, points: fresh });
  return fresh;
}

/**
 * Averages rows into evenly spaced points for a graph. Each point is { x: 0..1, at, value };
 * value is null where nothing was recorded, so the line breaks there instead of making it up.
 */
export function bucket(rows, column, range, now) {
  const start = now - range.span,
    width = range.span / range.points;
  const sums = Array.from({ length: range.points }, () => [0, 0]);
  for (const row of rows) {
    const value = row[column],
      i = Math.floor((row[0] - start) / width);
    if (value === null || i < 0 || i >= range.points) continue;
    sums[i][0] += value;
    sums[i][1] += 1;
  }
  const out = sums.map(([sum, n], i) => ({
    x: (i + 1) / range.points,
    at: start + (i + 1) * width,
    value: n ? sum / n : null
  }));
  // One or two readings that came late are no gap.
  let last = -1;
  out.forEach((point, i) => {
    if (point.value === null) return;
    if (last >= 0 && i - last > 1 && i - last <= 3) {
      const from = out[last].value;
      for (let k = last + 1; k < i; k++)
        out[k].value = from + ((point.value - from) * (k - last)) / (i - last);
    }
    last = i;
  });
  return out;
}

/**
 * History plus what Steeple itself measured before its first and after its last reading, so a new
 * recorder has a graph right away and the newest minutes don't wait for it. Averaged over ten
 * minutes like the recorder's own readings, or they would count more than those.
 */
export function withLive(history, hour) {
  const first = history[0]?.[0] ?? Infinity,
    last = history.at(-1)?.[0] ?? -Infinity;
  const steps = new Map();
  for (const [at, cpu, ram] of hour) {
    if (at >= first && at <= last) continue;
    const step = Math.floor(at / (10 * MINUTE));
    const sum = steps.get(step) ?? [0, 0, 0, 0];
    [at, cpu, ram, 1].forEach((value, i) => (sum[i] += value));
    steps.set(step, sum);
  }
  const live = [...steps.values()].map(([at, cpu, ram, n]) => [
    at / n,
    cpu / n,
    ram / n
  ]);
  return [...live, ...history].sort((a, b) => a[0] - b[0]);
}

/** When the recordings start, if that is well inside the range (a new recorder); else null. */
export function startsAt(rows, range, now) {
  const first = rows.find((row) => row[0] >= now - range.span);
  return first && first[0] - (now - range.span) > range.span / 5
    ? first[0]
    : null;
}

export function bytes(n) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let i = 0;
  while (n >= 1000 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n < 10 && i > 2 ? n.toFixed(1) : Math.round(n)} ${units[i]}`;
}
