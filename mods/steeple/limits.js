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

// Index just past the last reading at or before time. Equal timestamps belong
// to the baseline at the start of a session and to the total at its end.
function upperBound(readings, time) {
  let lo = 0,
    hi = readings.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (readings[mid].at <= time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// Most scans arrive in order. Only merged or conflicting reports need
// the sort and its comparison callbacks. Callers pass a fresh array.
function chronological(rows, compare) {
  for (let i = 1; i < rows.length; i++) {
    if (rows[i - 1].at >= rows[i].at) return rows.sort(compare);
  }
  return rows;
}

/**
 * Where the credits stand: the balance, what went per day over the last day (0: nothing), and
 * when it would be gone at that pace (null: not at all). Null without a reading.
 */
export function creditState(readings, now) {
  // Match the collector's lowest balance rule for conflicting reports at one instant.
  const sorted = chronological(
    readings.filter((r) => r.at <= now),
    (a, b) => a.at - b.at || a.balance - b.balance
  ).filter((r, i, all) => !i || all[i - 1].at !== r.at);
  if (!sorted.length) return null;
  const last = sorted.at(-1);
  // The reading that was current a day ago, or the first one if they started later.
  const at = (time) => sorted[Math.max(0, upperBound(sorted, time) - 1)];
  const from = at(now - DAY);
  const span = Math.max(now - Math.max(from.at, now - DAY), HOUR),
    spent = from.balance - last.balance;
  const perDay = spent > 0 ? (spent / span) * DAY : 0;
  return {
    balance: last.balance,
    readings: sorted,
    perDay,
    gone: perDay > 0 ? now + (last.balance / perDay) * DAY : null,
    // Whether they were spent in this stretch: shown only then, or while a limit is used up.
    spentSince: (time) => at(time).balance > last.balance,
    // How many went from then until `until` (now if not given); a top-up in between counts as none spent.
    usedSince: (time, until = Infinity) =>
      Math.max(0, at(time).balance - at(until).balance)
  };
}

// For simultaneous reports, take the highest use in the window, in either arrival order.
const byTime = (a, b) => a.at - b.at || b.used - a.used || a.reset - b.reset;

/**
 * A window's readings in time order, split where it was reset early, which can happen with the same
 * reset time: use falls to almost nothing and the next reading agrees. Within a part use only grows,
 * so an older number arriving late (an idle session redrawing its status line) never lowers the
 * curve, and a lone number far above its neighbours (the same, from before a reset) is left out.
 */
export function splitRuns(readings) {
  if (!readings.length) return [];
  let part = [],
    high = 0;
  const parts = [part];
  for (let i = 0; i < readings.length;) {
    const r = readings[i++];
    // Several machines can report the same instant. Only a later reading can confirm a reset.
    while (i < readings.length && readings[i].at === r.at) i++;
    const next = readings[i];
    if (part.length && high >= 20 && r.used <= 5 && next && next.used <= 10) {
      part = [r];
      parts.push(part);
      high = r.used;
      continue;
    }
    if (part.length && r.used > high + 20 && next && next.used < r.used - 20)
      continue;
    // Parallel sessions repeat older, lower numbers: only a new high is news.
    if (part.length && r.used <= high) continue;
    part.push(r);
    high = r.used;
  }
  return parts;
}

/** The current window of each length, shortest first. */
export function windows(readings, now) {
  const lengths = new Map();
  for (const r of readings) {
    // Keep reports from a fast clock in the store until their time arrives.
    if (r.at > now) continue;
    let rows = lengths.get(r.minutes);
    if (!rows) lengths.set(r.minutes, (rows = []));
    rows.push(r);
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
            readings: all,
            points: [],
            projected: null,
            empty: null
          }
        ];
      const start = reset - span;
      const own = chronological(
        all.filter(
          (r) =>
            Math.abs(r.reset - reset) < Math.min(span / 10, 10 * MINUTE) &&
            r.at >= start - MINUTE
        ),
        byTime
      );
      // Recording began after the window did: only that it started at 0 is known of the time before.
      const late = own.length > 0 && own[0].used > 3;
      const points = [
        late
          ? { at: own[0].at, used: Math.min(100, own[0].used) }
          : { at: start, used: 0 }
      ];
      const parts = splitRuns(own);
      parts.forEach((part, k) => {
        if (k > 0) {
          // Reset early: straight down to where the new part begins.
          const first = part[0];
          points.push({ at: first.at, used: points.at(-1).used });
          points.push({ at: first.at, used: Math.min(100, first.used) });
        }
        for (const r of part) {
          const last = points.at(-1);
          if (r.used <= last.used) continue;
          // Nothing was used between the two readings' moments as far as we know: a step, not a
          // slope, unless they are close together.
          if (r.at - last.at > span / 40)
            points.push({ at: r.at - span / 80, used: last.used });
          points.push({ at: r.at, used: Math.min(100, r.used) });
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
          readings: all,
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

// The store replaces a window on a new snapshot or minute. Its readings
// already exclude future timestamps. Resolve resets once for all sessions
// and the graph, and release the runs when that snapshot goes away.
const histories = new WeakMap();
function longHistory(w) {
  if (!histories.has(w))
    histories.set(w, history(w.readings, w.minutes, -Infinity, Infinity));
  return histories.get(w);
}

export function sessionUsage(providers, from, until) {
  return providers.map((p) => {
    const long = p.windows.findLast((w) => !isShort(w));
    return {
      p,
      long,
      used: long ? usedDuring(longHistory(long), from, until) : 0,
      spent: p.credits?.usedSince(from, until) ?? 0
    };
  });
}

/**
 * The last `span` ms, including earlier windows. A reset is a jump at one instant.
 * Keep the whole time axis even when the first known value comes later. Null
 * when the card shows the current window with its forecast instead.
 */
export function zoom(w, span, now) {
  if (span === w.span || (span > w.span && isShort(w))) return null;
  const from = now - span;
  const runs = isShort(w)
    ? history(w.readings, w.minutes, from, now)
    : longHistory(w).filter((run) => run.end > from && run.start < now);
  if (!runs.length) return null;
  const points = [];
  for (const run of runs) {
    const first = run.readings[0],
      start = Math.max(from, run.start),
      end = Math.min(now, run.end),
      before = run.readings[upperBound(run.readings, start) - 1];
    if (!points.length && !before && first.used > 3)
      points.push({ at: first.at, used: Math.min(100, first.used) });
    else if (!points.length || points.at(-1).at < start)
      points.push({ at: start, used: Math.min(100, before?.used ?? 0) });
    for (const r of run.readings) {
      const last = points.at(-1);
      if (r.at < start || r.at > end || r.used <= last.used) continue;
      const step = r.at - span / 80;
      if (span < w.span && step > last.at)
        points.push({ at: step, used: last.used });
      points.push({ at: r.at, used: Math.min(100, r.used) });
    }
    if (points.at(-1).at < end)
      points.push({ at: end, used: points.at(-1).used });
    if (run.end <= now) points.push({ at: end, used: 0 });
  }
  if (points.at(-1).at < now) points.push({ at: now, used: 0 });
  const { at: known, used: base } = points[0];
  return {
    from,
    known,
    base,
    points,
    added: usedDuring(runs, known, now),
    count: runs.length,
    exhausted: runs.filter((run) => run.readings.at(-1).used >= 100).length
  };
}

/**
 * How much of a window's limit went between `from` and `now`, in percent, across resets: each
 * run's highest reading in that time, less where it stood at `from` (0 for a run begun since).
 */
export function usedIn(readings, minutes, from, now) {
  return usedDuring(history(readings, minutes, from, now), from, now);
}

function usedDuring(runs, from, now) {
  let total = 0;
  for (const run of runs) {
    if (run.end <= from || run.start >= now) continue;
    const first = upperBound(run.readings, from);
    const end = upperBound(run.readings, now);
    if (first === end) continue;
    const start =
      run.start >= from ? 0 : run.readings[Math.max(0, first - 1)].used;
    // splitRuns keeps only increasing values, so the last one is the high.
    const high = run.readings[end - 1].used;
    total += Math.max(0, Math.min(100, high) - Math.min(100, start));
  }
  return total;
}

/** A window's runs in time order, cut short at early resets. */
export function history(readings = [], minutes, from, now) {
  const span = minutes * MINUTE,
    near = Math.min(span / 10, 10 * MINUTE),
    runs = [];
  const own = chronological(
    readings.filter(
      (r) =>
        r.minutes === minutes &&
        r.reset > from - near &&
        r.at <= now &&
        r.at <= r.reset
    ),
    byTime
  );
  // Reset times normally repeat exactly. Resolve each distinct timestamp
  // against the tolerance once, preserving the first matching run.
  const byReset = new Map();
  for (const r of own) {
    let run = byReset.get(r.reset);
    if (!run) {
      run = runs.find((x) => Math.abs(x.reset - r.reset) < near);
      if (!run) {
        run = {
          reset: r.reset,
          start: r.reset - span,
          end: r.reset,
          readings: /** @type {typeof own} */ ([])
        };
        runs.push(run);
      }
      byReset.set(r.reset, run);
    }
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
    if (next) {
      // The next window may have started before its first reading. Trust that start
      // unless we still saw the old window after it.
      const change =
        next.start >= run.readings.at(-1).at ? next.start : next.readings[0].at;
      run.end = Math.min(run.reset, change);
    }
    if (i) run.start = Math.max(run.start, sorted[i - 1].end);
    // A session on another machine may still report this window after it ended.
    // Keep the totals and the graph on the same side of the reset.
    if (run.readings.at(-1).at > run.end)
      run.readings = run.readings.filter((r) => r.at <= run.end);
  });
  return sorted.filter(
    (run) => run.readings.length && run.end > from && run.start < now
  );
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
