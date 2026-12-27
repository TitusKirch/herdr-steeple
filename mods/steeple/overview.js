import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { openOverlay, setShared, shared, theme } from 'herdr';
import { go } from './stage.js';
import { inboxKey, inboxSection } from './inbox.js';
import {
  machineList,
  overviewRange,
  providerList,
  requestTokens,
  sessionStart,
  store,
  tokenSnapshot
} from './store.js';
import { estimate, periods, shortTokens, tokenCount } from './tokens.js';
import {
  priceNotes,
  tokenAmounts,
  tokenHead,
  coverage,
  currency,
  currencyToggle,
  modelTable
} from './token-ui.js';
import { agentsByMachine, counts, pace } from './data.js';
import { RANGES, bytes, points, startsAt } from './metrics.js';
import { amount, isShort, sessionUsage, windowName, zoom } from './limits.js';
import {
  DAY,
  HOUR,
  MINUTE,
  age,
  clock,
  date,
  dayTime,
  moment,
  until,
  weekday
} from './time.js';
import {
  HIGH,
  bar,
  glyph,
  graph,
  mark,
  own,
  percent,
  programIcon,
  tone
} from './ui.js';

import {
  button,
  card,
  cardContentWidth,
  caption,
  page,
  pageHeader,
  pageWidth,
  refreshButton,
  segmented,
  shares
} from './components.js';

const GAP = 12;
const recorded = (m) => Boolean(m.long?.length);
const canRecord = (m) =>
  m.online &&
  Boolean(m.now) &&
  m.history !== null &&
  !m.history.recording &&
  !recorded(m);
const shortOnly = (m) =>
  m.history?.recording ? 'First readings in a minute' : 'Last hour only';
const at = (time, span) => (span <= DAY ? clock(time) : dayTime(time));

export const keepHistory = (names) =>
  openOverlay({
    mod: 'steeple',
    kind: 'dialog',
    width: 420,
    props: { part: 'history', machines: names }
  });
const claudeSetup = (names) =>
  openOverlay({
    mod: 'steeple',
    kind: 'dialog',
    width: 420,
    props: { part: 'claude', machines: names }
  });

export function overview(view) {
  const t = theme(),
    now = Date.now();
  const machines = machineList(),
    providers = providerList(now),
    working = agentsByMachine();
  const width = pageWidth(view);
  const { range, ranged, ranges } = overviewRange(machines, providers, now);
  const query = store.rangeQuery;
  const tokens =
    query?.id === 'range-' + range.id &&
    (range.id !== 'session' || query.starts[0] === sessionStart())
      ? tokenSnapshot(view, 'inlineTokens', machines, query)
      : null;
  // Grid, or compact: everything tighter. An old "table" reads as grid.
  const compact = shared('steeple.view') === 'compact';
  const ctx = {
    t,
    now,
    view,
    width,
    range,
    working,
    machines,
    compact,
    tokens,
    unit: currency()
  };

  // Not before every machine answered: one of them may have a recorder already.
  const settled = machines.every(
    (m) => !m.online || m.unsupported || m.history
  );
  const open = machines.filter(canRecord).map((m) => m.name);
  const head = pageHeader(t, 'Overview')
    .when(ranged, (el) =>
      el.child(
        segmented(t, 'range', ranges, range.id, (id) =>
          setShared('steeple.range', id)
        )
      )
    )
    .when(!ranged && settled && open.length > 0, (el) =>
      el.child(
        button(t, 'keep-history', 'Keep history', () => keepHistory(open))
      )
    )
    .when(!providers.length && !store.tokenQuery, (el) =>
      el.child(
        button(t, 'open-tokens', 'AI tokens', () => requestTokens('today'))
      )
    )
    .when(width >= 800, (el) => el.child(currencyToggle(t)))
    .child(viewChoice(t, compact));

  return page(
    view,
    t,
    head,
    [
      // Always first and always the same height, so choosing a range moves nothing.
      ...(sessionStart() ? [sessionCard(ctx, providers)] : []),
      ...(compact ? compactCards(ctx, providers) : cards(ctx, providers)),
      ...(store.tokenQuery ? [tokenCard(ctx)] : []),
      ...inboxSection(ctx, compact)
    ],
    inboxKey
  );
}

// Grid or compact, for the overview and the inbox alike.
const viewChoice = (t, compact) =>
  segmented(
    t,
    'view',
    [
      { id: 'grid', name: 'Grid', icon: 'grid' },
      { id: 'compact', name: 'Compact', icon: 'compact' }
    ],
    compact ? 'compact' : 'grid',
    (id) => setShared('steeple.view', id)
  );

/** The inbox on a page of its own: what needs the person, and nothing else. */
export function inboxPage(view) {
  const t = theme(),
    now = Date.now();
  const machines = machineList(),
    working = agentsByMachine();
  const width = pageWidth(view);
  const compact = shared('steeple.view') === 'compact';
  const ctx = {
    t,
    now,
    view,
    width,
    range: RANGES[0],
    working,
    machines,
    compact
  };
  const head = pageHeader(
    t,
    'Inbox',
    'what needs you, across all machines'
  ).child(viewChoice(t, compact));
  const body = inboxSection(ctx, compact, false);
  return page(
    view,
    t,
    head,
    body.length
      ? body
      : [
          div().mt(40).text_size(13).text_color(t.muted).child('No agents yet.')
        ],
    inboxKey
  );
}

// The session at the top: since when, what it used, what got done, who works now.
function sessionCard(ctx, providers) {
  const { t, now, working, compact } = ctx,
    start = sessionStart(),
    took = now - start;
  const hours = Math.floor(took / HOUR),
    minutes = Math.floor((took % HOUR) / MINUTE);
  const since =
    new Date(start).toDateString() === new Date(now).toDateString()
      ? clock(start)
      : dayTime(start);
  const finished = store.finished.filter((x) => x.at >= start);
  const n = counts([...working.values()].flat());
  // Grid: the label with a note beside it, the number under it, a thin bar. Compact: one line.
  const tile = ({
    label,
    icon = null,
    value,
    unit = '',
    note = '',
    bar = null
  }) =>
    compact
      ? h_flex()
          .flex_1()
          .min_w(0)
          .px(14)
          .gap(6)
          .items_center()
          .whitespace_nowrap()
          .overflow_hidden()
          .text_size(12)
          .when(Boolean(icon), (el) => el.child(icon))
          .child(div().text_color(t.muted).child(label))
          .child(div().text_size(13).font_semibold().child(value))
          .when(Boolean(unit), (el) =>
            el.child(div().min_w(0).truncate().text_color(t.muted).child(unit))
          )
      : v_flex()
          .flex_1()
          .min_w(0)
          .px(16)
          .child(
            h_flex()
              .h(18)
              .gap(6)
              .items_center()
              .text_size(12)
              .text_color(t.muted)
              .when(Boolean(icon), (el) => el.child(icon))
              .child(div().flex_none().child(label))
              .child(
                div()
                  .flex_1()
                  .min_w(0)
                  .truncate()
                  .text_right()
                  .text_size(11.5)
                  .text_color(t.dim)
                  .child(note)
              )
          )
          .child(
            h_flex()
              .gap(5)
              .items_baseline()
              .child(div().text_size(17).font_semibold().child(value))
              .when(Boolean(unit), (el) =>
                el.child(div().text_size(12).text_color(t.muted).child(unit))
              )
          )
          .child(bar ?? div().mt(6).h(3));
  const subscription = ({ p, long, used, spent }) => {
    const icon = programIcon(t, p.program ?? p, 13);
    if (spent >= 1 || (long && long.used >= 100))
      return tile({
        label: p.name,
        icon,
        value: amount(spent),
        unit: 'credits',
        note: p.credits?.balance
          ? `${amount(p.credits.balance)} left${used >= 1 ? `, ${Math.round(used)}% of the week too` : ''}`
          : '',
        bar:
          p.credits?.balance > 0
            ? shares(t, [
                {
                  share: (spent / (spent + p.credits.balance)) * 100,
                  color: t.ansi2 ?? t.done
                }
              ])
            : null
      });
    const window = long ? windowName(long.minutes).toLowerCase() : 'limit';
    return tile({
      label: p.name,
      icon,
      value: `${Math.round(used)}%`,
      unit: `of the ${window}`,
      note: long
        ? `${Math.round(100 - long.used)}% left until ${until(long.reset, now)}`
        : '',
      // What went before the session, then what the session took, of the whole window.
      bar: long
        ? shares(t, [
            { share: Math.max(0, long.used - used), color: t.dim },
            { share: used, color: t.accent }
          ])
        : null
    });
  };
  const last = finished.at(-1);
  const tiles = [
    tile({
      label: 'Session',
      value: hours ? `${hours}h ${minutes}m` : `${minutes}m`,
      note: `since ${since}, ends after 4h away`
    }),
    ...sessionUsage(providers, start, now).map(subscription),
    tile({
      label: 'Done',
      value: String(finished.length),
      unit: finished.length === 1 ? 'task' : 'tasks',
      note: last ? `last ${age(now - last.at)} ago in ${last.space}` : ''
    }),
    tile({
      label: 'Agents now',
      value: String(n.working + n.idle + n.done + n.blocked),
      note: [
        n.blocked ? `${n.blocked} waiting` : '',
        n.working ? `${n.working} working` : '',
        n.done ? `${n.done} done` : '',
        n.idle ? `${n.idle} idle` : ''
      ]
        .filter(Boolean)
        .join(', '),
      bar: shares(
        t,
        [
          ['blocked', t.blocked],
          ['working', t.working],
          ['done', t.done],
          ['idle', t.muted]
        ].map(([key, color]) => ({
          share:
            (n[key] / Math.max(1, n.working + n.idle + n.done + n.blocked)) *
            100,
          color
        }))
      )
    })
  ];
  return card(t, 'session')
    .mb(compact ? 8 : GAP)
    .px(0)
    .py(compact ? 7 : 10)
    .child(
      h_flex()
        .items_center()
        .children(
          tiles.flatMap((el, i) =>
            i
              ? [
                  div()
                    .w(1)
                    .h(compact ? 16 : 40)
                    .flex_none()
                    .bg(t.border),
                  el
                ]
              : [el]
          )
        )
    );
}

// The store renews each window once a minute or when new readings arrive.
// Keep the history for each range until then, including while the pointer moves.
const pastKept = new WeakMap();
function past(ctx, w, id) {
  const key = `${ctx.range.id} ${ctx.range.span}`;
  if (!pastKept.has(w)) pastKept.set(w, new Map());
  const kept = pastKept.get(w);
  if (!kept.has(key)) kept.set(key, workOutPast(ctx, w, id));
  return kept.get(key);
}

function workOutPast({ range, now }, w, id) {
  const view = zoom(w, range.span, now);
  if (!view) return null;
  const { from, known, base, points, added, count, exhausted } = view,
    x = (time) => (time - from) / range.span,
    late = known > from + range.span / 50;
  let note = '';
  if (range.span > w.span) {
    const name = w.minutes === 10080 ? 'weeks' : 'windows';
    if (count > 1) note = `used up in ${exhausted} of ${count} ${name}`;
  } else if (added > 0) {
    const when = late
      ? sinceText(known, range.span)
      : `in ${range.id === 'session' ? 'this session' : range.id}`;
    note = `−${Math.round(added)}% ${when}`;
  }
  return {
    id,
    span: range.span,
    from,
    to: now,
    top: true,
    points: points.map((u) => ({ x: x(u.at), at: u.at, value: 100 - u.used })),
    gap: late ? { x: x(known), at: known, used: base } : null,
    added: note,
    left: range.span > w.span ? date(from) : at(from, range.span),
    right: w.over
      ? 'starts with the next message'
      : `now, resets ${until(w.reset, now)}`
  };
}

// Graphs with the same `sync` share the pointer: each shows its own point at that moment.
function live(ctx, spec) {
  const { t, view } = ctx,
    key = spec.sync ?? spec.id;
  const own = hovered(ctx, key, spec.points),
    second = spec.under && hovered(ctx, key, spec.under.points);
  const hover = own && { ...own, x: view.hover.x };
  return graph(t, {
    ...spec,
    hover,
    hover_under: second,
    on_hover: (point, cx, x) => {
      // The two sides of a reset share a timestamp. Keep which side we approached.
      const before = point && x < point.x;
      if (view.hover?.id === key) {
        if (point && view.hover.x === point.x && view.hover.before === before)
          return;
      } else if (!point) return;
      view.hover = point && { id: key, point, x: point.x, before };
      cx.notify();
    }
  });
}
/** The point under the pointer; with `points`, the one of them nearest to it. */
function hovered(ctx, id, points) {
  const hover = ctx.view.hover;
  if (hover?.id !== id) return null;
  const known = points?.filter((p) => p.value !== null);
  if (!points) return hover.point;
  if (!known.length) return null;
  return known.reduce((best, p) => {
    if (p.x === best.x)
      return p.x < hover.x || (p.x === hover.x && !hover.before) ? p : best;
    return Math.abs(p.x - hover.x) < Math.abs(best.x - hover.x) ? p : best;
  });
}

function usage(ctx, m, kind) {
  const { range, now } = ctx;
  const column = kind === 'cpu' ? 1 : 2;
  const rows = range.span <= HOUR ? m.hour : (m.long ?? []);
  return {
    id: `${kind}-${m.name ?? ''}`,
    points: points(rows, column, range, now),
    value: m.now?.[kind] ?? null,
    since: range.span <= HOUR ? null : startsAt(rows, range, now)
  };
}
const sinceText = (since, span) =>
  `since ${span <= DAY || new Date(since).toDateString() === new Date().toDateString() ? clock(since) : span <= 7 * DAY ? weekday(since).slice(0, 3) : date(since)}`;

// Show the selected history or the current window up to its reset.
function limit(ctx, p, w) {
  const id = `${p.id}-${w.minutes}`,
    previous = past(ctx, w, id);
  if (previous) return previous;
  if (w.over)
    return { id, points: [], left: '', right: 'starts with the next message' };
  const x = (time) => (time - w.start) / w.span,
    last = w.points.at(-1);
  return {
    id,
    span: w.span,
    from: w.start,
    to: w.reset,
    top: true,
    points: w.points.map((point) => ({
      x: x(point.at),
      at: point.at,
      value: 100 - point.used
    })),
    ahead:
      w.projected === null
        ? null
        : {
            from: { x: x(last.at), value: 100 - w.used },
            to: w.empty
              ? { x: x(w.empty), value: 0 }
              : { x: 1, value: 100 - w.projected },
            color: w.empty ? ctx.t.working : ctx.t.muted
          },
    // Before the first reading it is unknown when that much was used: left blank.
    gap: w.late
      ? { x: x(w.points[0].at), at: w.points[0].at, used: w.points[0].used }
      : null,
    now: x(ctx.now) < 0.995 ? x(ctx.now) : null,
    scale: ['100%', '0'],
    left: at(w.start, w.span),
    right: `resets ${until(w.reset, ctx.now)}`
  };
}

// A round number above `n`, so the scale holds while the balance moves: 61k gives 75k.
function ceiling(n) {
  const power = 10 ** Math.floor(Math.log10(Math.max(n, 1)));
  const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 7.5, 8, 10].find(
    (f) => f * power >= n
  );
  return step * power;
}

// In the long window's graph, as a second line, the credits: spent once a limit is used up. Drawn
// as a share of the most there were in that time, always, as long as there are any.
function credits(ctx, p, l) {
  const c = p.credits;
  if (!c || !l.points.length) return null;
  const usedUp = p.windows.some((w) => !w.over && w.used >= 100);
  const before = c.readings.findLast((r) => r.at <= l.from);
  const shown = [
    ...(before ? [{ at: l.from, balance: before.balance }] : []),
    ...c.readings.filter((r) => r.at > l.from)
  ];
  if (!shown.some((r) => r.balance > 0)) return null;
  const end = Math.min(ctx.now, l.to);
  if (shown.at(-1).at < end) shown.push({ at: end, balance: c.balance });
  // Scaled to what there was in the time shown: against the most there ever were, a balance
  // running low would lie flat on the floor.
  const most = ceiling(Math.max(...shown.map((r) => r.balance), c.balance)),
    x = (time) => (time - l.from) / (l.to - l.from),
    y = (balance) => (100 * balance) / most;
  const reset = p.windows.findLast((w) => !isShort(w))?.reset ?? l.to,
    soon = c.gone !== null && c.gone < reset;
  return {
    sync: l.id,
    span: l.span,
    color: ctx.t.ansi2 ?? ctx.t.done,
    most,
    points: shown.map((r) => ({
      x: x(r.at),
      at: r.at,
      value: y(r.balance),
      shown: r.balance
    })),
    // Credits only go while a limit is used up: with room in the limits, no pace ahead.
    ahead:
      usedUp && c.balance > 0 && c.perDay > 0 && l.to > ctx.now
        ? {
            from: { x: x(ctx.now), value: y(c.balance) },
            to:
              c.gone < l.to
                ? { x: x(c.gone), value: 0 }
                : {
                    x: 1,
                    value: y(c.balance - (c.perDay * (l.to - ctx.now)) / DAY)
                  },
            color: soon ? ctx.t.working : ctx.t.muted
          }
        : null,
    balance: c.balance,
    note: !usedUp
      ? 'not spent while the limits have room'
      : c.perDay > 0
        ? `−${amount(c.perDay)} a day`
        : 'no net drop in the last day'
  };
}

// The graph with what its top and bottom stand for beside it: one column, or two when the credits
// share the graph, each in its line's color.
const gutter = (spec) => (spec.under ? 80 : 34);
function scaled(ctx, spec, height) {
  const { t } = ctx,
    label = (text, color = t.dim) =>
      div().text_size(11).line_height(1).text_color(color).child(text);
  const column = (top, bottom, color) =>
    v_flex()
      .h(height)
      .justify_between()
      .items_end()
      .child(label(top, color))
      .child(label(bottom, color));
  return h_flex()
    .gap(8)
    .w_full()
    .child(
      div()
        .flex_1()
        .min_w(0)
        .child(live(ctx, { ...spec, height }))
    )
    .child(
      h_flex()
        .w(gutter(spec))
        .flex_none()
        .justify_end()
        .gap(10)
        .when(Boolean(spec.under), (el) =>
          el
            .child(column('100%', '0%', spec.color))
            .child(column(amount(spec.under.most), '0', spec.under.color))
        )
        .when(!spec.under, (el) => el.child(column('100%', '0')))
    );
}

// Where the time axis gets a mark: midnights for days, round hours or quarters within a day.
function ticks(from, to) {
  const span = to - from,
    weeks = span > 10 * DAY;
  const step = weeks
    ? 7 * DAY
    : span <= 2 * HOUR
      ? 15 * MINUTE
      : span <= 6 * HOUR
        ? HOUR
        : span <= 1.5 * DAY
          ? 6 * HOUR
          : DAY;
  const d = new Date(from);
  d.setHours(0, 0, 0, 0);
  // Weeks start on Monday.
  if (weeks) d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  const out = [];
  for (let time = d.getTime(); time < to;) {
    if (time > from) out.push(time);
    if (step >= DAY) {
      d.setDate(d.getDate() + step / DAY);
      time = d.getTime();
    } else time += step;
  }
  return out.map((time) => ({
    x: (time - from) / span,
    text: weeks
      ? date(time)
      : step === DAY
        ? weekday(time).slice(0, 3)
        : clock(time)
  }));
}

// Start and end of the time axis, marks between them, and "Now" where the present is. Labels that
// would run into one another are left out. `width`: about how wide the graph is, in pixels.
function axis(t, l, room, width) {
  const est = (text) => text.length * 6.2;
  const taken = [
    [0, est(l.left)],
    [width - est(l.right), width]
  ];
  const free = (a, b) => taken.every(([c, d]) => b + 12 < c || a > d + 12);
  const placed = [];
  const put = (x, text, color) => {
    const half = est(text) / 2,
      mid = x * width;
    if (!free(mid - half, mid + half)) return false;
    taken.push([mid - half, mid + half]);
    placed.push({ x, text, color, half });
    return true;
  };
  if (l.now != null) put(l.now, 'Now', t.foreground);
  const marks = l.from ? ticks(l.from, l.to) : [];
  for (const m of marks) put(m.x, m.text, t.muted);
  const pct = (x) => `${Math.round(x * 10000) / 100}%`;
  return div()
    .relative()
    .h(18)
    .mr(room)
    .text_size(11)
    .text_color(t.muted)
    .whitespace_nowrap()
    .children([
      ...marks.map((m) =>
        div().absolute().top(0).left(pct(m.x)).w(1).h(4).bg(t.border)
      ),
      div().absolute().top(5).left(0).child(l.left),
      div().absolute().top(5).right(0).child(l.right),
      ...placed.map((p) =>
        div()
          .absolute()
          .top(5)
          .left(pct(p.x))
          .ml(-p.half)
          .text_color(p.color)
          .child(p.text)
      )
    ]);
}

// Name, value, and while the pointer is on the graph the value and moment there instead.
function reading(
  ctx,
  id,
  label,
  value,
  span,
  note = '',
  left = false,
  points = undefined
) {
  const { t } = ctx,
    point = hovered(ctx, id, points),
    shown = point ? (point.shown ?? point.value) : value;
  return h_flex()
    .h(18)
    .gap(7)
    .items_center()
    .min_w(0)
    .whitespace_nowrap()
    .overflow_hidden()
    .when(left, (el) =>
      el.child(div().w(10).h(2).rounded(1).flex_none().bg(t.accent))
    )
    .child(div().text_size(12).text_color(t.muted).flex_none().child(label))
    .child(
      div()
        .font_medium()
        .flex_none()
        .text_color(left ? leftTone(t, shown) : tone(t, shown))
        .child(left ? `${percent(shown)} left` : percent(shown))
    )
    .when(Boolean(point || note), (el) =>
      el.child(
        div()
          .text_size(11.5)
          .text_color(point ? t.dim : t.muted)
          .child(point ? moment(point.at, span) : note)
      )
    );
}

const leftTone = (t, value) =>
  value !== null && value <= 100 - HIGH ? t.working : t.foreground;

function away(m) {
  if (m.loading) return 'Connecting';
  return m.seen
    ? `Last seen ${age(Date.now() - m.seen)} ago`
    : 'Not reached yet';
}

// ---- Grid

function inRows(items, columns, key, width, gap = GAP) {
  const each = (width - gap * (columns - 1)) / columns;
  const rows = [];
  for (let i = 0; i < items.length; i += columns) {
    const row = items.slice(i, i + columns).map((item) => item.w(each));
    rows.push(
      h_flex()
        .id(`${key}-${i}`)
        .w_full()
        .mb(gap)
        .gap(gap)
        .items_stretch()
        .flex_none()
        .children(row)
    );
  }
  return rows;
}

// One count per provider, next to its longest limit. The current balance is
// account-wide, while the token count covers the selected time on known machines.
function tokenLabel(ctx, p, room) {
  const { t, range, tokens, unit } = ctx;
  const part = tokens?.sources.has(p.id) ? tokens.total[p.id] : null;
  const period = range.id === 'session' ? 'this session' : `in ${range.id}`;
  const cost = part && estimate(part, unit);
  const partial =
    tokens && (tokens.cached || tokens.included < tokens.devices.length);
  const label = part
    ? `${partial ? 'Partial · ' : ''}${shortTokens(part.tokens)} tokens ${room >= 235 ? 'used ' : ''}${period}${cost !== '–' ? ` (≈${cost})` : ''}`
    : !tokens || tokens.pending
      ? 'Reading tokens…'
      : 'Tokens unavailable';
  const hint = [
    part ? `${tokenCount(part.tokens)} tokens ${period}` : label,
    cost && cost !== '–' && `Est. ${cost}`,
    part?.unpriced ? `${tokenCount(part.unpriced)} without prices` : '',
    tokens && coverage(tokens),
    tokens && `as of ${clock(store.rangeQuery.at)}`,
    'Click for calendar totals'
  ]
    .filter(Boolean)
    .join(' · ');
  return div()
    .id(`tokens-${p.id}`)
    .min_w(0)
    .truncate()
    .text_size(11.5)
    .text_color(t.muted)
    .cursor_pointer()
    .hover((s) => s.text_color(t.foreground))
    .tooltip(hint)
    .on_click((_e, cx) => {
      requestTokens(store.tokenQuery ? null : 'today');
      cx.notify();
    })
    .child(label);
}

function limitLabels(ctx, p, width, reading, credit) {
  const stack = width < (ctx.range.id === '7d' ? 350 : 425);
  const row = (stack ? v_flex() : h_flex())
    .gap(stack ? 3 : 16)
    .min_w(0)
    .child(reading)
    .child(tokenLabel(ctx, p, stack ? width : width - 135));
  if (!credit) return row;
  return (width < 700 ? v_flex() : h_flex())
    .gap(width < 700 ? 3 : 16)
    .min_w(0)
    .child(row)
    .child(credit);
}

function tokenCard({ t, machines, view, width, compact, unit }) {
  const query = store.tokenQuery;
  const choose = (id, cx) => {
    requestTokens(id);
    cx.notify();
  };
  const summary = tokenSnapshot(view, 'tokenCache', machines, query);
  const { total, sources, devices, days, included, pending } = summary;
  const title = h_flex()
    .flex_1()
    .items_center()
    .gap(10)
    .child(div().font_semibold().child('AI tokens'))
    .when(width < 800, (el) => el.child(currencyToggle(t)))
    .child(button(t, 'token-close', 'Close', () => requestTokens(null)));
  const controls = h_flex()
    .gap(8)
    .items_center()
    .flex_wrap()
    .child(segmented(t, 'token-days', periods, query.id, choose))
    .child(
      refreshButton(t, 'token-refresh', Boolean(pending), (_e, cx) =>
        choose(query.id, cx)
      )
    );
  const box = card(t, 'tokens')
    .w_full()
    .mb(GAP)
    .gap(8)
    .child(
      width < 625
        ? v_flex().gap(6).child(title).child(controls)
        : h_flex().items_center().child(title).child(controls)
    );
  const note = (text) => caption(t, text);
  if (included) {
    const column = (label, part, available = true) =>
      v_flex()
        .flex_1()
        .min_w(0)
        .gap(2)
        .child(note(label))
        .child(
          div()
            .text_size(compact || width < 600 ? 14 : 18)
            .font_semibold()
            .child(available ? tokenCount(part.tokens) : '–')
        )
        .child(note(estimate(part, unit)));
    box.child(
      h_flex()
        .gap(8)
        .child(column('All tokens', total.all))
        .child(column('Codex', total.codex, sources.has('codex')))
        .child(column('Claude Code', total.claude, sources.has('claude')))
    );
    box.child(
      note(`Estimated ${unit} at standard token rates · Includes cache reads`)
    );
    box.children(priceNotes(t, total.all, unit));
  }
  const status = pending
    ? coverage(summary)
    : `${date(query.at)} ${clock(query.at)} · ${coverage(summary)}`;
  box.child(
    h_flex()
      .items_center()
      .gap(8)
      .child(note(status).flex_1())
      .child(
        button(
          t,
          'token-details',
          view.tokenDetails ? 'Hide details' : 'Details',
          (_e, cx) => {
            view.tokenDetails = !view.tokenDetails;
            cx.notify();
          }
        )
      )
  );
  if (view.tokenDetails) {
    const row = (label, part) =>
      h_flex()
        .gap(8)
        .items_center()
        .text_size(12)
        .child(div().flex_1().min_w(0).truncate().child(label))
        .when(width >= 630, (el) =>
          el.children(
            ['codex', 'claude'].map((source) =>
              div()
                .w(108)
                .text_right()
                .child(
                  !part
                    ? source === 'codex'
                      ? 'Codex'
                      : 'Claude Code'
                    : part[source] && sources.has(source)
                      ? tokenCount(part[source].tokens)
                      : '–'
                )
            )
          )
        )
        .child(part ? tokenAmounts(t, part.all, unit) : tokenHead(unit));
    box.child(row('Machine').text_color(t.muted));
    for (const device of devices)
      box.child(
        row([device.label, device.status].filter(Boolean).join(' · '), device)
      );
    if (total.models.size)
      box.child(modelTable(t, total, unit, cardContentWidth(width)));
    if (days.length > 1 && included) {
      box.child(row('Day').text_color(t.muted));
      for (const day of days)
        box.child(row(`${weekday(day.at).slice(0, 3)} ${date(day.at)}`, day));
    }
  }
  return box;
}

function cards(ctx, providers) {
  const { width, machines } = ctx;
  const fit = (wanted) =>
    Math.max(1, Math.min(wanted, Math.floor((width + GAP) / (340 + GAP))));
  const columns = fit(machines.length >= 3 || providers.length >= 3 ? 3 : 2);
  // Two subscriptions below three machines still fill the row.
  const beside = Math.min(columns, Math.max(2, providers.length));
  return [
    ...inRows(
      machines.map((m) => machineCard(ctx, m, columns)),
      columns,
      'machines',
      width
    ),
    ...inRows(
      providers.map((p) => providerCard(ctx, p, beside)),
      beside,
      'providers',
      width
    )
  ];
}

// How many of a machine's agents need the person, work and are done: "! 1  ◌ 2  • 1".
function statusCounts(t, n) {
  // Every state that has an agent, sub-agents included.
  const shown = [
    ['blocked', n.blocked],
    ['working', n.working],
    ['done', n.done],
    ['idle', n.idle]
  ].filter(([, count]) => count > 0);
  if (!shown.length)
    return div().text_size(12).text_color(t.muted).child('no agents');
  return h_flex()
    .gap(10)
    .flex_none()
    .text_size(12)
    .children(
      shown.map(([status, count]) =>
        h_flex()
          .gap(5)
          .items_center()
          .child(mark(t, status))
          .child(
            div()
              .text_color(status === 'blocked' ? t.blocked : t.muted)
              .child(String(count))
          )
      )
    );
}

// Compact: one small card per machine and per subscription, the numbers and a short curve, so the
// inbox below starts high on the screen.
function compactCards(ctx, providers) {
  const { t, width, machines, working, now } = ctx;
  const columns = Math.max(
    1,
    Math.min(machines.length, Math.floor((width + GAP) / (300 + GAP)))
  );
  const small = (id) => card(t, id).pt(8).pb(8).px(12).gap(6);
  const title = (icon, label, right) =>
    h_flex()
      .h(20)
      .gap(8)
      .items_center()
      .child(icon)
      .child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .text_size(13.5)
          .font_semibold()
          .child(label)
      )
      .child(right);
  const value = (label, v) =>
    h_flex()
      .gap(5)
      .child(div().text_color(t.muted).child(label))
      .child(div().text_color(tone(t, v)).child(percent(v)));
  const machine = (m) =>
    small(`compact-${m.name ?? ''}`)
      .child(
        title(
          glyph(m.name ? 'server' : 'monitor', 14).text_color(t.muted),
          m.label,
          m.online
            ? statusCounts(t, counts(working.get(m.name) ?? []))
            : div()
                .text_size(12)
                .text_color(t.muted)
                .child(m.loading ? '' : 'unreachable')
        )
      )
      .child(
        m.online
          ? h_flex()
              .gap(14)
              .text_size(12)
              .child(value('CPU', m.now?.cpu))
              .child(value('RAM', m.now?.ram))
              .child(value('Disk', m.now?.disk))
          : div().text_size(12).text_color(t.dim).child(away(m))
      );
  const subscription = (p) => {
    const ahead = pace(p, now),
      long = p.windows.findLast((w) => !isShort(w));
    const l = long && limit(ctx, p, long);
    // A used-up week says nothing more; the credits it runs on now do.
    const c = l && long.used >= 100 ? credits(ctx, p, l) : null;
    const room = providers.length > 1 ? (width - 8) / 2 - 24 : width - 24;
    return small(`compact-${p.id}`)
      .child(
        title(
          programIcon(t, p.program ?? p, 14),
          p.name,
          paceText(t, ahead, now)
        )
      )
      .when(!long, (el) => el.child(tokenLabel(ctx, p, room)))
      .when(Boolean(long), (el) =>
        el
          .child(
            limitLabels(
              ctx,
              p,
              room,
              h_flex()
                .text_size(12)
                .gap(5)
                .child(
                  div().text_color(t.muted).child(windowName(long.minutes))
                )
                .child(
                  div()
                    .font_medium()
                    .text_color(leftTone(t, 100 - long.used))
                    .child(
                      long.used >= 100
                        ? 'used up'
                        : `${percent(100 - long.used)} left`
                    )
                ),
              p.credits?.balance > 0
                ? div()
                    .text_size(12)
                    .text_color(t.muted)
                    .child(`Credits ${amount(p.credits.balance)}`)
                : null
            )
          )
          .when(Boolean(c?.points.length), (el) =>
            el.child(live(ctx, { ...c, height: 30, fill: '14' }))
          )
          .when(!c && Boolean(l?.points.length), (el) =>
            el.child(
              live(ctx, { ...l, height: 30, color: t.accent, fill: '14' })
            )
          )
      );
  };
  return [
    ...inRows(machines.map(machine), columns, 'compact-machines', width, 8),
    ...inRows(
      providers.map(subscription),
      Math.max(1, Math.min(providers.length, 2)),
      'compact-providers',
      width,
      8
    )
  ];
}

function machineCard(ctx, m, columns) {
  const { t, view, working, range } = ctx;
  const list = working.get(m.name) ?? [];
  const right = !m.online ? (m.loading ? '' : 'unreachable') : null;
  const head = h_flex()
    .h(20)
    .gap(8)
    .items_center()
    .child(glyph(m.name ? 'server' : 'monitor', 15).text_color(t.muted))
    .child(
      div()
        .flex_1()
        .min_w(0)
        .truncate()
        .text_size(14)
        .font_semibold()
        .text_color(m.online ? t.foreground : t.muted)
        .child(m.label)
    )
    .child(
      right === null
        ? statusCounts(t, counts(list))
        : div().text_size(12).text_color(t.muted).child(right)
    );
  const box = card(t, `machine-${m.name ?? ''}`).child(head);
  if (!m.online)
    return box.child(
      v_flex()
        .flex_1()
        .min_h(110)
        .items_center()
        .justify_center()
        .text_color(t.muted)
        .child(away(m))
    );

  const cell = () => v_flex().flex_1().min_w(0).gap(10);
  const usageCell = (kind) => {
    const u = usage(ctx, m, kind);
    return cell()
      .child(reading(ctx, u.id, kind.toUpperCase(), u.value, range.span))
      .child(
        div()
          .relative()
          .w_full()
          .child(
            live(ctx, {
              id: u.id,
              points: u.points,
              height: 40,
              color: u.value >= HIGH ? t.working : t.accent,
              fill: true
            })
          )
          .when(Boolean(u.since), (el) =>
            el.child(
              div()
                .absolute()
                .left(0)
                .bottom(5)
                .text_size(11.5)
                .text_color(t.muted)
                .child(sinceText(u.since, range.span))
            )
          )
      );
  };
  const disk = cell()
    .child(reading(ctx, '', 'Disk', m.now?.disk, 0))
    .when(typeof m.now?.disk === 'number', (el) =>
      el.child(
        v_flex()
          .h(40)
          .pt(12)
          .gap(9)
          .child(bar(t, m.now.disk))
          .child(
            div()
              .text_size(11.5)
              .text_color(t.muted)
              .child(`${bytes(m.now.free)} free`)
          )
      )
    );

  let body;
  if (m.unsupported)
    body = div()
      .h(68)
      .pt(10)
      .text_color(t.muted)
      .child('CPU, RAM and disk need Linux there');
  else if (range.span > HOUR && !recorded(m)) {
    // The same three columns as every other card. The note is wider than the first one,
    // so it lies over the empty place of both graphs.
    const note = h_flex()
      .absolute()
      .top(38)
      .left(0)
      .h(40)
      .gap(12)
      .items_center()
      .whitespace_nowrap()
      .child(div().text_size(12).text_color(t.muted).child(shortOnly(m)))
      .when(canRecord(m), (el) =>
        el.child(
          button(t, `keep-${m.name ?? ''}`, 'Keep history', () =>
            keepHistory([m.name])
          )
        )
      );
    body = h_flex()
      .relative()
      .pt(10)
      .gap(columns > 2 ? 16 : 24)
      .items_start()
      .child(
        cell()
          .child(reading(ctx, '', 'CPU', m.now?.cpu, 0))
          .child(div().h(40))
      )
      .child(cell().child(reading(ctx, '', 'RAM', m.now?.ram, 0)))
      .child(disk)
      .child(note);
  } else
    body = h_flex()
      .pt(10)
      .gap(columns > 2 ? 16 : 24)
      .items_start()
      .child(usageCell('cpu'))
      .child(usageCell('ram'))
      .child(disk);
  box.child(body);
  if (!list.length) return box;

  const most = columns > 2 ? 3 : 6,
    all = view.expanded.has(m.name) || list.length <= most;
  const shown = all ? list : list.slice(0, most - 1);
  return box
    .child(div().mt(13).mb(8).w_full().h(1).flex_none().bg(t.border))
    .children(shown.map((a) => agentRow(ctx, a)))
    .when(!all || (view.expanded.has(m.name) && list.length > most), (el) =>
      el.child(
        h_flex()
          .id(`more-${m.name ?? ''}`)
          .h(28)
          .gap(9)
          .items_center()
          .text_color(t.muted)
          .cursor_pointer()
          .hover((s) => s.text_color(t.foreground))
          .on_click((_e, cx) => {
            if (all) view.expanded.delete(m.name);
            else view.expanded.add(m.name);
            cx.notify();
          })
          .child(
            h_flex()
              .w(15)
              .flex_none()
              .justify_center()
              .child(all ? own('chevron-up', 13) : glyph('chevron-down', 13))
          )
          .child(all ? 'Show fewer' : `${list.length - shown.length} more`)
      )
    );
}

function agentRow({ t, now }, a) {
  return h_flex()
    .id(`agent-${a.address}`)
    .h(28)
    .mx(-8)
    .px(8)
    .gap(9)
    .items_center()
    .rounded(6)
    .cursor_pointer()
    .hover((s) => s.bg(t.hover))
    .on_click(() => go('pane.focus', { terminal: a.address }))
    .child(programIcon(t, a.program, 15))
    .child(
      h_flex()
        .flex_1()
        .min_w(0)
        .gap(7)
        .whitespace_nowrap()
        .overflow_hidden()
        .child(div().flex_none().child(a.space_name))
        .child(div().min_w(0).truncate().text_color(t.muted).child(a.says))
    )
    .when(a.since !== null, (el) =>
      el.child(
        div()
          .text_size(11.5)
          .text_color(t.muted)
          .child(age(now - a.since))
      )
    )
    .child(mark(t, a.status));
}

function providerCard(ctx, p, columns) {
  const { t, now } = ctx,
    ahead = pace(p, now),
    height = columns > 2 ? 64 : 84;
  // About how wide the graphs come out, for the time axis: the card, less its padding, shared out.
  const inner = (ctx.width - GAP * (columns - 1)) / columns - 32,
    between = columns > 2 ? 24 : 32,
    both = p.windows.length > 1;
  const across = (w) =>
    both ? ((inner - between) * (isShort(w) ? 1 : 2)) / 3 : inner;
  const box = card(t, `provider-${p.id}`).child(
    h_flex()
      .h(20)
      .gap(8)
      .items_center()
      .child(programIcon(t, p.program ?? p, 15))
      .child(div().text_size(14).font_semibold().child(p.name))
      .when(p.windows.length > 0 && missing(p).length > 0, (el) =>
        el.child(
          div()
            .id(`missing-${p.id}`)
            .text_size(12)
            .text_color(t.dim)
            .cursor_pointer()
            .hover((s) => s.text_color(t.foreground))
            .tooltip('Add the script on the other machines')
            .on_click(() => claudeSetup(missing(p)))
            .child(`from ${p.recording.size} of ${p.on.length} machines`)
        )
      )
      .child(div().flex_1())
      .when(Boolean(ahead), (el) => el.child(paceText(t, ahead, now)))
  );
  if (!p.windows.length)
    return box.child(
      v_flex()
        .flex_1()
        .min_h(96)
        .gap(12)
        .items_center()
        .justify_center()
        .child(div().text_color(t.muted).child(waiting(p)))
        .child(tokenLabel(ctx, p, inner))
        .when(needsSetup(p), (el) => el.child(setupButton(t, p)))
    );
  // The long window first: it is the one that decides the week.
  return box.child(
    h_flex()
      .pt(10)
      .gap(columns > 2 ? 24 : 32)
      .items_start()
      .children(
        [...p.windows].reverse().map((w, i) => {
          const l = limit(ctx, p, w),
            c = i ? null : credits(ctx, p, l);
          const value = reading(
            ctx,
            l.id,
            windowName(w.minutes),
            100 - w.used,
            l.span,
            l.added,
            true,
            l.points
          );
          return v_flex()
            .min_w(0)
            .flex_basis(0)
            .flex_grow(isShort(w) ? 1 : 2)
            .gap(6)
            .child(
              i
                ? value
                : limitLabels(ctx, p, across(w), value, c && creditLine(ctx, c))
            )
            .child(
              div()
                .relative()
                .w_full()
                .child(
                  !l.from
                    ? live(ctx, { ...l, height, color: t.accent, fill: true })
                    : scaled(
                        ctx,
                        {
                          ...l,
                          color: t.accent,
                          fill: '14',
                          grid: true,
                          under: c,
                          start: l.gap && {
                            x: l.gap.x,
                            value: 100 - l.gap.used
                          }
                        },
                        height
                      )
                )
                .when(Boolean(l.gap) && l.gap.x > 0.08, (el) =>
                  el.child(
                    div()
                      .absolute()
                      .left(0)
                      .top(height / 2 - 7)
                      .max_w(`${Math.round(l.gap.x * 100) - 2}%`)
                      .truncate()
                      .text_size(11)
                      .text_color(t.muted)
                      .child(
                        l.gap.x > 0.3
                          ? `First reading ${at(l.gap.at, l.span)} · ${Math.round(l.gap.used)}% used by then`
                          : 'First reading'
                      )
                  )
                )
            )
            .child(
              !l.from
                ? foot(t, l.left, l.right, false)
                : axis(
                    t,
                    l,
                    gutter({ under: c }) + 8,
                    across(w) - gutter({ under: c }) - 8
                  )
            );
        })
      )
  );
}

const foot = (t, left, right, room) =>
  h_flex()
    .justify_between()
    .when(room, (el) => el.pr(42))
    .text_size(11.5)
    .text_color(t.muted)
    .whitespace_nowrap()
    .overflow_hidden()
    .child(left)
    .child(right);

function creditLine(ctx, c) {
  const { t } = ctx,
    point = hovered(ctx, c.sync, c.points);
  return (
    h_flex()
      .h(18)
      .gap(7)
      .items_center()
      .whitespace_nowrap()
      .overflow_hidden()
      // Dashed as its line in the graph.
      .child(
        h_flex()
          .gap(2)
          .child(div().w(4).h(2).rounded(1).bg(c.color))
          .child(div().w(4).h(2).rounded(1).bg(c.color))
      )
      .child(div().text_size(12).text_color(t.muted).child('Credits'))
      .child(
        div()
          .font_medium()
          .child(`${amount(point ? point.shown : c.balance)} left`)
      )
      .child(
        div()
          .text_size(11.5)
          .text_color(point ? t.dim : t.muted)
          .child(point ? moment(point.at, c.span) : c.note)
      )
  );
}

// Where a limit is heading, a warning in its color, and when it resets beside it in grey.
function paceText(t, ahead, now) {
  return h_flex()
    .gap(6)
    .flex_none()
    .text_size(12)
    .whitespace_nowrap()
    .child(
      div()
        .text_color(ahead?.warn ? t.working : t.muted)
        .child(ahead?.text ?? '')
    )
    .when(Boolean(ahead?.resets), (el) =>
      el.child(
        div()
          .text_color(t.muted)
          .child(`resets ${until(ahead.resets, now)}`)
      )
    );
}

// Machines with Claude Code that don't note its limits yet.
const missing = (p) =>
  p.id === 'claude' ? p.on.filter((name) => !p.recording.has(name)) : [];
const needsSetup = (p) => p.id === 'claude' && p.recording.size === 0;
const waiting = (p) =>
  needsSetup(p)
    ? 'Claude Code tells its limits only to its status line'
    : `Shows after the next ${p.name} answer`;
const setupButton = (t, p) =>
  button(t, `setup-${p.id}`, 'Show limits', () => claudeSetup(missing(p)));
