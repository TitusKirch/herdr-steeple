import { DAY, HOUR, MINUTE } from './time.js';

// A reading is { at, minutes, used, reset }: at that moment, this much of a window of that many
// minutes was used, and it resets then. Times in ms. A credit reading is { at, balance }: what was
// left to spend once the limits are used up.

/** Reads CODEX's and CLAUDE's output. The account decides which windows there are; none is assumed. */
export function parseLimits(text) {
  const lines = text.trim().split('\n'),
    readings = [],
    credits = [];
  for (const line of lines) {
    const [time, ...rest] = line.split(' ');
    if (rest[0] === 'credits') {
      const at = Date.parse(time),
        balance = Number(rest[1]);
      if (Number.isFinite(at) && rest[1] !== '' && balance >= 0)
        credits.push({ at, balance });
      continue;
    }
    const [minutes, used, reset] = rest.map(Number),
      at = /^\d+$/.test(time) ? Number(time) * 1000 : Date.parse(time);
    if (Number.isFinite(at) && minutes > 0 && used >= 0 && reset > 0)
      readings.push({ at, minutes, used, reset: reset * 1000 });
  }
  return {
    present: lines.includes('present'),
    recording: lines.includes('recording'),
    readings,
    credits
  };
}

/**
 * Where the credits stand: the balance, what went per day over the last day (0: nothing), and
 * when it would be gone at that pace (null: not at all). Null without a reading.
 */
export function creditState(readings, now) {
  if (!readings.length) return null;
  const sorted = [...readings].sort((a, b) => a.at - b.at),
    last = sorted.at(-1);
  // The reading that was current a day ago, or the first one if they started later.
  const from = sorted.findLast((r) => r.at <= now - DAY) ?? sorted[0];
  const span = Math.max(now - Math.max(from.at, now - DAY), HOUR),
    spent = from.balance - last.balance;
  const perDay = spent > 0 ? (spent / span) * DAY : 0;
  return {
    balance: last.balance,
    readings: sorted,
    perDay,
    gone: perDay > 0 ? now + (last.balance / perDay) * DAY : null,
    // Whether they were spent in this stretch: shown only then, or while a limit is used up.
    spentSince: (time) => {
      const before = sorted.findLast((r) => r.at <= time) ?? sorted[0];
      return before.balance > last.balance;
    },
    // How many went from then until `until` (now if not given); a top-up in between counts as none spent.
    usedSince: (time, until = Infinity) => {
      const before = sorted.findLast((r) => r.at <= time) ?? sorted[0],
        after = sorted.findLast((r) => r.at <= until) ?? sorted[0];
      return Math.max(0, before.balance - after.balance);
    }
  };
}

/**
 * A window's readings in time order, split where it was reset early, which can happen with the same
 * reset time: use falls to almost nothing and the next reading agrees. Within a part use only grows,
 * so an older number arriving late (an idle session redrawing its status line) never lowers the
 * curve, and a lone number far above its neighbours (the same, from before a reset) is left out.
 */
export function splitRuns(readings) {
  const parts = [[]];
  let high = 0;
  readings.forEach((r, i) => {
    const part = parts.at(-1),
      next = readings[i + 1],
      before = part.at(-1);
    if (part.length && high >= 20 && r.used <= 5 && next && next.used <= 10) {
      parts.push([r]);
      high = r.used;
      return;
    }
    if (before && r.used > before.used + 20 && next && next.used < r.used - 20)
      return;
    // Parallel sessions repeat older, lower numbers: only a new high is news.
    if (before && r.used <= high) return;
    part.push(r);
    high = Math.max(high, r.used);
  });
  return parts.filter((part) => part.length);
}

/** The current window of each length, shortest first. */
export function windows(readings, now) {
  const lengths = new Map();
  for (const r of readings) {
    if (!lengths.has(r.minutes)) lengths.set(r.minutes, []);
    lengths.get(r.minutes).push(r);
  }
  return [...lengths]
    .sort((a, b) => a[0] - b[0])
    .flatMap(([minutes, all]) => {
      const reset = all.reduce((latest, r) => Math.max(latest, r.reset), 0),
        span = minutes * MINUTE;
      // Long gone and never renewed: the account probably has no such window any more.
      if (now - reset > Math.max(span, 24 * HOUR)) return [];
      if (reset <= now)
        return [
          {
            minutes,
            span,
            start: null,
            reset,
            used: 0,
            over: true,
            points: [],
            projected: null,
            empty: null
          }
        ];
      const start = reset - span;
      const own = all
        .filter(
          (r) =>
            Math.abs(r.reset - reset) < Math.min(span / 10, 10 * MINUTE) &&
            r.at >= start - MINUTE &&
            r.at <= now + MINUTE
        )
        .sort((a, b) => a.at - b.at);
      // Recording began after the window did: only that it started at 0 is known of the time before.
      const late = own.length > 0 && own[0].used > 3;
      const points = [
        late
          ? { at: own[0].at, used: Math.min(100, own[0].used) }
          : { at: start, used: 0 }
      ];
      // The readings as they came, for a closer look.
      const highs = [points[0]];
      const parts = splitRuns(own);
      parts.forEach((part, k) => {
        if (k > 0) {
          // Reset early: straight down to where the new part begins.
          const first = part[0];
          points.push({ at: first.at, used: points.at(-1).used });
          points.push({ at: first.at, used: Math.min(100, first.used) });
          highs.push(points.at(-1));
        }
        for (const r of part) {
          const last = points.at(-1);
          if (r.used <= last.used) continue;
          // Nothing was used between the two readings' moments as far as we know: a step, not a
          // slope, unless they are close together.
          if (r.at - last.at > span / 40)
            points.push({ at: r.at - span / 80, used: last.used });
          points.push({ at: r.at, used: Math.min(100, r.used) });
          highs.push(points.at(-1));
        }
      });
      // After an early reset the window runs on from there, to the same reset.
      const since = parts.length > 1 ? parts.at(-1)[0].at : start;
      const used = points.at(-1).used,
        gone = (now - since) / (reset - since),
        // An hour in, or a twentieth of the window if that is sooner.
        settled = now - since >= Math.min(HOUR, (reset - since) / 20);
      if (points.at(-1).at < now) points.push({ at: now, used });
      // Too early in a window, one busy minute would already predict the worst.
      const projected =
        used >= 100 ? null : settled && used > 0 ? used / gone : null;
      return [
        {
          minutes,
          span,
          start,
          reset,
          used,
          over: false,
          late,
          highs,
          points,
          projected,
          empty:
            projected !== null && projected > 100
              ? since + ((now - since) * 100) / used
              : null
        }
      ];
    });
}

/**
 * A closer look at the last `span` ms of a window: what was used in that time, from 0. Null when
 * the window isn't longer than that. `from`: where it starts, later than asked if the window or the
 * recording did. `top`: what the graph's height stands for.
 */
export function zoom(w, span, now) {
  if (w.over || span >= w.span) return null;
  const from = Math.max(now - span, w.start),
    known = Math.max(from, w.highs[0].at),
    base = w.highs.findLast((h) => h.at <= known).used;
  const points = [{ at: known, used: base }];
  for (const h of w.highs) {
    const last = points.at(-1);
    if (h.at <= known) continue;
    const step = Math.max(last.at, h.at - span / 80);
    if (step > last.at) points.push({ at: step, used: last.used });
    points.push(h);
  }
  if (points.at(-1).at < now) points.push({ at: now, used: w.used });
  const added = w.used - base;
  return { from, known, base, points, added, top: Math.max(10, added * 1.25) };
}

/**
 * A window's past, every time it ran, from its readings: { start, end, reset, readings } in order,
 * for those that ran within from..now. A window can be reset early: then it ends where the next
 * one began.
 */
/**
 * How much of a window's limit went between `from` and `now`, in percent, across resets: each
 * run's highest reading in that time, less where it stood at `from` (0 for a run begun since).
 */
export function usedIn(readings, minutes, from, now) {
  let total = 0;
  for (const run of history(readings, minutes, from, now)) {
    const inside = run.readings.filter((r) => r.at > from && r.at <= now);
    if (!inside.length) continue;
    const before = run.readings.findLast((r) => r.at <= from);
    const start = run.start >= from ? 0 : before ? before.used : inside[0].used;
    const high = Math.max(...inside.map((r) => r.used));
    total += Math.max(0, Math.min(100, high) - Math.min(100, start));
  }
  return total;
}

export function history(readings = [], minutes, from, now) {
  const span = minutes * MINUTE,
    near = Math.min(span / 10, 10 * MINUTE),
    runs = [];
  const own = readings
    .filter((r) => r.minutes === minutes && r.at <= now + MINUTE)
    .sort((a, b) => a.at - b.at);
  for (const r of own) {
    let run = runs.find((x) => Math.abs(x.reset - r.reset) < near);
    if (!run)
      runs.push(
        (run = {
          reset: r.reset,
          start: r.reset - span,
          end: r.reset,
          readings: /** @type {typeof own} */ ([])
        })
      );
    if (r.at >= run.start - MINUTE) run.readings.push(r);
  }
  const sorted = runs
    .filter((run) => run.readings.length)
    .flatMap((run) =>
      splitRuns(run.readings).map((part, k) => ({
        ...run,
        start: k ? part[0].at : run.start,
        readings: part
      }))
    )
    .sort((a, b) => a.readings[0].at - b.readings[0].at);
  sorted.forEach((run, i) => {
    const next = sorted[i + 1];
    run.end = next ? Math.min(run.reset, next.readings[0].at) : run.reset;
    if (i) run.start = Math.max(run.start, sorted[i - 1].end);
  });
  return sorted.filter((run) => run.end > from && run.start < now);
}

/** 9,954 below ten thousand, 17.9k and 61k above. */
export function amount(n) {
  const whole = Math.round(n);
  if (whole >= 100_000) return `${Math.round(whole / 1000)}k`;
  if (whole >= 10_000)
    return `${(whole / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(whole).replace(/\B(?=(\d{3})+$)/, ',');
}

export const isShort = (w) => w.minutes <= 24 * 60;
export function windowName(minutes) {
  if (minutes === 10080) return 'Week';
  if (minutes % 1440 === 0) return `${minutes / 1440}d`;
  return minutes % 60 === 0 ? `${minutes / 60}h` : `${minutes}m`;
}
