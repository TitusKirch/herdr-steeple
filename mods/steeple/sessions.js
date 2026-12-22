import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { theme } from 'herdr';
import { amount, isShort, usedIn } from './limits.js';
import { page } from './overview.js';
import { PAUSE, providerList, sessionList } from './store.js';
import { DAY, HOUR, MINUTE, clock, date, weekday } from './time.js';
import { programIcon } from './ui.js';

// Each row's day runs from 6 in the morning to 6 the next: a late session stays on its day.
const DAY_STARTS = 6;
const AXIS = [6, 12, 18, 0, 6];

// What a session used of each subscription: ended ones are worked out once, the current one
// once a minute.
const used = new Map();
function usage(providers, s, now) {
  const key = `${s.start} ${s.now ? Math.floor(now / MINUTE) : s.end}`;
  const had = used.get(s.start);
  if (had?.key === key && had.providers === providers.length) return had.use;
  const use = providers
    .map((p) => {
      const long = p.windows.findLast((w) => !isShort(w));
      return {
        p,
        percent: long ? usedIn(p.readings, long.minutes, s.start, s.end) : 0,
        credits: p.credits?.usedSince?.(s.start, s.end) ?? 0
      };
    })
    .filter((u) => u.percent >= 1 || u.credits >= 1);
  used.set(s.start, { key, providers: providers.length, use });
  return use;
}

const dayStart = (at) => {
  const d = new Date(at);
  if (d.getHours() < DAY_STARTS) d.setDate(d.getDate() - 1);
  d.setHours(DAY_STARTS, 0, 0, 0);
  return d.getTime();
};

function dayName(at, now) {
  const day = dayStart(at),
    today = dayStart(now);
  if (day === today) return 'Today';
  if (day === today - DAY) return 'Yesterday';
  return `${weekday(day).slice(0, 3)}, ${date(day)}`;
}

const length = (ms) => {
  const h = Math.floor(ms / HOUR),
    m = Math.floor((ms % HOUR) / MINUTE);
  return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`;
};

// The day as a bar, the stretches worked in drawn on it.
function timeline(t, s) {
  const from = dayStart(s.start);
  const at = (ms) => Math.max(0, Math.min(100, ((ms - from) / DAY) * 100));
  return div()
    .relative()
    .flex_1()
    .min_w(80)
    .h(14)
    .rounded(4)
    .bg(t.surface)
    .children(
      s.spans.map(([a, b]) =>
        div()
          .absolute()
          .top(2)
          .bottom(2)
          .left(`${at(a)}%`)
          .w(`${Math.max(0.6, at(Math.max(b, a + 5 * MINUTE)) - at(a))}%`)
          .rounded(3)
          .bg(s.now ? t.accent : `${t.accent}aa`)
      )
    );
}

function row(t, s, providers, now) {
  const took = s.end - s.start;
  const worked = s.spans.reduce((sum, [a, b]) => sum + (b - a), 0);
  return h_flex()
    .id(`session-${s.start}`)
    .min_h(46)
    .py(8)
    .gap(16)
    .items_center()
    .border_b(1)
    .border_color(t.border)
    .child(
      v_flex()
        .w(150)
        .flex_none()
        .child(
          h_flex()
            .gap(8)
            .items_center()
            .child(div().font_medium().child(dayName(s.start, now)))
            .when(Boolean(s.now), (el) =>
              el.child(div().text_size(11.5).text_color(t.accent).child('now'))
            )
        )
        .child(
          div()
            .text_size(12)
            .text_color(t.muted)
            .child(`${clock(s.start)} – ${s.now ? 'now' : clock(s.end)}`)
        )
    )
    .child(timeline(t, s))
    .child(
      v_flex()
        .w(76)
        .flex_none()
        .items_end()
        .child(div().font_medium().child(length(took)))
        .when(worked > 0 && took - worked >= 30 * MINUTE, (el) =>
          el.child(
            div()
              .text_size(11.5)
              .text_color(t.dim)
              .child(`${length(worked)} active`)
          )
        )
    )
    .child(
      div()
        .w(70)
        .flex_none()
        .text_right()
        .text_size(12.5)
        .text_color(t.muted)
        .child(`${s.turns} turn${s.turns === 1 ? '' : 's'}`)
    )
    .child(
      h_flex()
        .w(190)
        .flex_none()
        .gap(12)
        .justify_end()
        .text_size(12.5)
        .children(
          usage(providers, s, now).map(({ p, percent, credits }) =>
            h_flex()
              .gap(5)
              .items_center()
              .whitespace_nowrap()
              .child(programIcon(t, p.program ?? p, 13))
              .child(
                credits >= 1
                  ? `${amount(credits)} credits`
                  : `+${Math.round(percent)}%`
              )
          )
        )
    );
}

/** The sessions of the last 30 days, one row each, the one going on now first. */
export function sessionsPage(view) {
  const t = theme(),
    now = Date.now();
  const list = sessionList(now),
    providers = providerList(now);
  const week = list.filter((s) => s.end > now - 7 * DAY);
  const total = week.reduce((sum, s) => sum + (s.end - s.start), 0);
  const head = h_flex()
    .h(36)
    .gap(12)
    .items_center()
    .flex_none()
    .child(
      h_flex()
        .flex_1()
        .min_w(0)
        .gap(10)
        .items_baseline()
        .child(div().text_size(20).font_semibold().child('History'))
        .child(
          div()
            .text_size(12.5)
            .text_color(t.muted)
            .child(
              week.length
                ? `${week.length} session${week.length === 1 ? '' : 's'}, ${length(total)} in 7 days`
                : 'the sessions of the last 30 days'
            )
        )
    );
  const axis = h_flex()
    .h(20)
    .gap(16)
    .items_center()
    .text_size(11.5)
    .text_color(t.dim)
    .child(div().w(150).flex_none())
    .child(
      h_flex()
        .flex_1()
        .min_w(80)
        .justify_between()
        .children(AXIS.map((h) => div().child(String(h))))
    )
    .child(
      div()
        .w(76 + 70 + 190 + 32)
        .flex_none()
    );
  const rows = list.map((s) => row(t, s, providers, now));
  return page(view, t, head, [
    axis,
    ...rows,
    ...(list.length < 2
      ? [
          div()
            .mt(16)
            .text_size(12.5)
            .text_color(t.muted)
            .child(
              `Earlier sessions show here once one has ended: a session ends after ${PAUSE / HOUR} hours away.`
            )
        ]
      : [])
  ]);
}
