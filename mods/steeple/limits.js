import { HOUR, MINUTE } from './time.js';

// A reading is { at, minutes, used, reset }: at that moment, this much of a window of that many
// minutes was used, and it resets then. Times in ms.

/** Reads CODEX's and CLAUDE's output. The account decides which windows there are; none is assumed. */
export function parseLimits(text) {
  const lines = text.trim().split('\n'),
    readings = [];
  for (const line of lines) {
    const [time, ...rest] = line.split(' ');
    const [minutes, used, reset] = rest.map(Number),
      at = /^\d+$/.test(time) ? Number(time) * 1000 : Date.parse(time);
    if (Number.isFinite(at) && minutes > 0 && used >= 0 && reset > 0)
      readings.push({ at, minutes, used, reset: reset * 1000 });
  }
  return {
    present: lines.includes('present'),
    recording: lines.includes('recording'),
    readings
  };
}

/**
 * The current window of each length, shortest first. Use only ever grows inside a window, so an
 * older number arriving late (an idle session redrawing its status line) never lowers the curve.
 */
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
      for (const r of own) {
        const last = points.at(-1);
        if (r.used <= last.used) continue;
        // Nothing was used between the two readings' moments as far as we know: a step, not a slope,
        // unless they are close together.
        if (r.at - last.at > span / 40)
          points.push({ at: r.at - span / 80, used: last.used });
        points.push({ at: r.at, used: Math.min(100, r.used) });
        highs.push(points.at(-1));
      }
      const used = points.at(-1).used,
        gone = (now - start) / span;
      if (points.at(-1).at < now) points.push({ at: now, used });
      // Too early in a window, one busy minute would already predict the worst.
      const projected =
        used >= 100 ? null : gone > 0.05 && used > 0 ? used / gone : null;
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
              ? start + ((now - start) * 100) / used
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

export const isShort = (w) => w.minutes <= 24 * 60;
export function windowName(minutes) {
  if (minutes === 10080) return 'Week';
  if (minutes % 1440 === 0) return `${minutes / 1440}d`;
  return minutes % 60 === 0 ? `${minutes / 60}h` : `${minutes}m`;
}
