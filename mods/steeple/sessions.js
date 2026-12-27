import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { theme } from 'herdr';
import { amount, sessionUsage } from './limits.js';
import {
  caption,
  page,
  pageHeader,
  pageWidth,
  refreshButton
} from './components.js';
import {
  machineList,
  PAUSE,
  providerList,
  requestHistory,
  sessionList,
  store,
  tokenSnapshot
} from './store.js';
import {
  historyTotals,
  tokenHead,
  tokenAmounts,
  coverage,
  currency,
  currencyToggle,
  modelTable
} from './token-ui.js';
import { DAY, HOUR, MINUTE, clock, date, weekday } from './time.js';
import { programIcon } from './ui.js';

// Each row's day runs from 6 in the morning to 6 the next: a late session stays on its day.
const DAY_STARTS = 6;
const AXIS = [6, 12, 18, 0, 6];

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

function row(ctx, s, part) {
  const { t, now, providers, view, unit, wide, narrow } = ctx;
  const took = s.end - s.start;
  const worked = s.spans.reduce((sum, [a, b]) => sum + (b - a), 0);
  const open = view.tokenSession === s.start && Boolean(part?.models.size);
  const line = h_flex()
    .gap(16)
    .items_center()
    .min_h(32)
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
    .when(!narrow, (el) => el.child(timeline(t, s)))
    .when(narrow, (el) => el.child(div().flex_1()))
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
    );
  const limits = h_flex()
    .w(narrow ? 140 : 190)
    .flex_none()
    .gap(12)
    .justify_end()
    .text_size(12.5)
    .children(
      sessionUsage(providers, s.start, s.end)
        .filter(({ used, spent }) => used >= 1 || spent >= 1)
        .map(({ p, used, spent }) =>
          h_flex()
            .gap(5)
            .items_center()
            .whitespace_nowrap()
            .child(programIcon(t, p.program ?? p, 13))
            .child(
              spent >= 1 ? `${amount(spent)} credits` : `+${Math.round(used)}%`
            )
        )
    );
  const numbers = h_flex()
    .gap(6)
    .flex_none()
    .items_center()
    .text_size(12.5)
    .child(
      div()
        .w(10)
        .text_color(t.muted)
        .child(part?.models.size ? (open ? '▾' : '▸') : '')
    )
    .child(tokenAmounts(t, part?.all, unit));
  const stats = (
    ctx.width < 400 ? v_flex().items_end() : h_flex().items_center()
  )
    .gap(ctx.width < 400 ? 6 : 16)
    .justify_between()
    .child(limits)
    .child(numbers);
  return v_flex()
    .id(`session-${s.start}`)
    .py(8)
    .gap(6)
    .flex_none()
    .border_b(1)
    .border_color(t.border)
    .when(Boolean(part?.models.size), (el) =>
      el
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .tooltip(open ? 'Hide models' : 'Show tokens and estimate by model')
        .on_click((_e, cx) => {
          view.tokenSession = open ? null : s.start;
          cx.notify();
        })
    )
    .child(wide ? line.child(stats) : line)
    .when(narrow, (el) => el.child(h_flex().child(timeline(t, s))))
    .when(!wide, (el) => el.child(stats))
    .when(open, (el) => el.child(modelTable(t, part, unit, ctx.width)));
}

/** The sessions of the last 30 days, one row each, the one going on now first. */
export function sessionsPage(view) {
  const t = theme(),
    now = Date.now();
  const list = sessionList(now),
    providers = providerList(now);
  const unit = currency();
  const width = pageWidth(view);
  const wide = width >= 930,
    narrow = width < 670;
  const ctx = { t, now, providers, view, unit, wide, narrow, width };
  const query = store.historyQuery;
  const summary = query?.rows.has(list[0]?.start)
    ? tokenSnapshot(view, 'sessionTokens', machineList(), query)
    : null;
  const week = list.filter((s) => s.end > now - 7 * DAY);
  const total = week.reduce((sum, s) => sum + (s.end - s.start), 0);
  const subtitle = week.length
    ? `${week.length} session${week.length === 1 ? '' : 's'}, ${length(total)} in 7 days`
    : 'the sessions of the last 30 days';
  const head = pageHeader(t, 'History', subtitle)
    .child(currencyToggle(t))
    .child(
      refreshButton(
        t,
        'refresh-history',
        Boolean(summary?.pending),
        (_e, cx) => {
          requestHistory();
          cx.notify();
        }
      )
    );
  const axis = h_flex()
    .h(20)
    .gap(16)
    .items_center()
    .text_size(11.5)
    .text_color(t.dim)
    .when(!narrow, (el) => el.child(div().w(150).flex_none()))
    .child(
      h_flex()
        .flex_1()
        .min_w(80)
        .justify_between()
        .children(AXIS.map((h) => div().child(String(h))))
    )
    .when(!narrow, (el) =>
      el.child(
        div()
          .w(76 + 70 + 16 + (wide ? 190 + 16 : 0))
          .flex_none()
      )
    )
    .when(wide, (el) => el.child(tokenHead(unit).ml(16)));
  const rows = list.map((s) =>
    row(
      ctx,
      s,
      summary?.included ? summary.days[query.rows.get(s.start)] : null
    )
  );
  const note = (text) => caption(t, text);
  return page(view, t, head, [
    note(
      summary
        ? `${coverage(summary)} · ${clock(query.at)} · Click a session for model totals`
        : 'Reading local logs…'
    ),
    axis,
    ...rows,
    ...(summary?.included ? [historyTotals(t, summary, unit, width)] : []),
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
