import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { openOverlay, settings, setShared, shared, theme } from 'herdr';
import { go } from './stage.js';
import { machineList, providerList } from './store.js';
import { agentsByMachine, counts, pace } from './data.js';
import { RANGES, bytes, points, startsAt } from './metrics.js';
import { isShort, windowName, zoom } from './limits.js';
import {
  DAY,
  MINUTE,
  age,
  clock,
  date,
  dayTime,
  moment,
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
  segmented,
  smallButton,
  tone
} from './ui.js';

const PADDING = 28,
  GAP = 12;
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
  const width = (view.width ?? 1290) / settings().zoom - 2 * PADDING;
  const anyHistory = machines.some(recorded);
  // The range is for limits too, and those need no recorder.
  const ranged = anyHistory || providers.some((p) => p.windows.length > 0);
  const range =
    RANGES.find((r) => ranged && r.id === shared('steeple.range')) ??
    RANGES.find((r) => r.id === (anyHistory ? '7d' : '1h'));
  const table = shared('steeple.view') === 'table';
  const ctx = { t, now, view, width, range, working, machines };

  // Not before every machine answered: one of them may have a recorder already.
  const settled = machines.every(
    (m) => !m.online || m.unsupported || m.history
  );
  const open = machines.filter(canRecord).map((m) => m.name);
  const head = h_flex()
    .h(36)
    .gap(12)
    .items_center()
    .flex_none()
    .child(
      div().flex_1().min_w(0).text_size(20).font_semibold().child('Overview')
    )
    .when(ranged, (el) =>
      el.child(
        segmented(t, 'range', RANGES, range.id, (id) =>
          setShared('steeple.range', id)
        )
      )
    )
    .when(!ranged && settled && open.length > 0, (el) =>
      el.child(
        smallButton(t, 'keep-history', 'Keep history', () => keepHistory(open))
      )
    )
    .child(
      segmented(
        t,
        'view',
        [
          { id: 'grid', name: 'Grid', icon: 'grid' },
          { id: 'table', name: 'Table', icon: 'rows' }
        ],
        table ? 'table' : 'grid',
        (id) => setShared('steeple.view', id)
      )
    );

  return v_flex()
    .id('steeple-overview')
    .size_full()
    .track_focus(view.focus)
    .text_size(13)
    .text_color(t.foreground)
    .on_size_change(({ width }, cx) => {
      if (width !== view.width) {
        view.width = width;
        cx.notify();
      }
    })
    .child(div().px(PADDING).pt(16).pb(10).flex_none().child(head))
    .child(
      v_flex()
        .id('steeple-scroll')
        .flex_1()
        .min_h(0)
        .w_full()
        .px(PADDING)
        .pb(24)
        .overflow_y_scrollbar()
        .mode('hover')
        .track_scroll(view.scroll)
        .children(table ? tables(ctx, providers) : cards(ctx, providers))
    );
}

// A graph that tells the overview which of its points the pointer is on.
function live(ctx, spec) {
  const { t, view } = ctx;
  const hover = view.hover?.id === spec.id ? view.hover.point : null;
  return graph(t, {
    ...spec,
    hover,
    on_hover: (point, cx) => {
      if (point === null ? view.hover?.id !== spec.id : hover?.at === point.at)
        return;
      view.hover = point && { id: spec.id, point };
      cx.notify();
    }
  });
}
const hovered = (ctx, id) =>
  ctx.view.hover?.id === id ? ctx.view.hover.point : null;

function usage(ctx, m, kind) {
  const { range, now } = ctx;
  const column = kind === 'cpu' ? 1 : 2;
  const rows = range.id === '1h' ? m.hour : (m.long ?? []);
  return {
    id: `${kind}-${m.name ?? ''}`,
    points: points(rows, column, range, now),
    value: m.now?.[kind] ?? null,
    since: range.id === '1h' ? null : startsAt(rows, range, now)
  };
}
const sinceText = (since, span) =>
  `since ${span <= DAY || new Date(since).toDateString() === new Date().toDateString() ? clock(since) : span <= 7 * DAY ? weekday(since).slice(0, 3) : date(since)}`;

// What to draw for a limit window: all of it up to the reset, or, if the range is shorter than the
// window, a closer look at that time.
function limit(ctx, p, w) {
  const id = `${p.id}-${w.minutes}`,
    { range } = ctx;
  if (w.over)
    return { id, points: [], left: '', right: 'starts with the next message' };
  const near = zoom(w, range.span, ctx.now);
  if (near) {
    const width = ctx.now - near.from;
    const short = near.known > ctx.now - range.span + width / 50;
    return {
      id,
      span: range.span,
      points: near.points.map((point) => ({
        x: (point.at - near.from) / width,
        at: point.at,
        value: ((point.used - near.base) / near.top) * 100,
        shown: point.used
      })),
      added: `+${Math.round(near.added)}% ${short ? sinceText(near.known, range.span) : `in ${range.id}`}`,
      left: at(near.from, range.span),
      right: `now, resets ${at(w.reset, w.span)}`
    };
  }
  const x = (time) => (time - w.start) / w.span,
    last = w.points.at(-1);
  return {
    id,
    span: w.span,
    top: true,
    points: w.points.map((point) => ({
      x: x(point.at),
      at: point.at,
      value: point.used
    })),
    ahead:
      w.projected === null
        ? null
        : {
            from: { x: x(last.at), value: w.used },
            to: w.empty
              ? { x: x(w.empty), value: 100 }
              : { x: 1, value: w.projected },
            color: w.empty ? ctx.t.working : ctx.t.muted
          },
    before: w.late
      ? {
          from: { x: 0, value: 0 },
          to: { x: x(w.points[0].at), value: w.points[0].used },
          color: ctx.t.dim
        }
      : null,
    left: at(w.start, w.span),
    right: `resets ${at(w.reset, w.span)}`
  };
}

// Name, value, and while the pointer is on the graph the value and moment there instead.
function reading(ctx, id, label, value, span, note = '') {
  const { t } = ctx,
    point = hovered(ctx, id),
    shown = point ? (point.shown ?? point.value) : value;
  return h_flex()
    .h(18)
    .gap(7)
    .items_center()
    .min_w(0)
    .whitespace_nowrap()
    .overflow_hidden()
    .child(div().text_size(12).text_color(t.muted).flex_none().child(label))
    .child(
      div()
        .font_medium()
        .flex_none()
        .text_color(tone(t, shown))
        .child(percent(shown))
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

function away(m) {
  if (m.loading) return 'Connecting';
  return m.seen
    ? `Last seen ${age(Date.now() - m.seen)} ago`
    : 'Not reached yet';
}

// ---- Grid

function inRows(items, columns, key, width) {
  const each = (width - GAP * (columns - 1)) / columns;
  const rows = [];
  for (let i = 0; i < items.length; i += columns) {
    const row = items.slice(i, i + columns).map((item) => item.w(each));
    rows.push(
      h_flex()
        .id(`${key}-${i}`)
        .w_full()
        .mb(GAP)
        .gap(GAP)
        .items_stretch()
        .flex_none()
        .children(row)
    );
  }
  return rows;
}

const card = (t, id) =>
  v_flex()
    .id(id)
    .flex_none()
    .min_w(0)
    .px(16)
    .pt(12)
    .pb(14)
    .rounded(11)
    .border(1)
    .border_color(t.border);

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

function machineCard(ctx, m, columns) {
  const { t, view, working, range } = ctx;
  const list = working.get(m.name) ?? [];
  const right = !m.online
    ? m.loading
      ? ''
      : 'unreachable'
    : `${list.length} ${list.length === 1 ? 'agent' : 'agents'}`;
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
    .child(div().text_size(12).text_color(t.muted).child(right));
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
  else if (range.id !== '1h' && !recorded(m)) {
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
          smallButton(t, `keep-${m.name ?? ''}`, 'Keep history', () =>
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
    height = columns > 2 ? 56 : 72;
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
      .when(Boolean(ahead), (el) =>
        el.child(
          div()
            .text_size(12)
            .text_color(ahead?.warn ? t.working : t.muted)
            .child(ahead?.text ?? '')
        )
      )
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
        .when(needsSetup(p), (el) => el.child(setupButton(t, p)))
    );
  // The long window first: it is the one that decides the week.
  return box.child(
    h_flex()
      .pt(10)
      .gap(columns > 2 ? 24 : 32)
      .items_start()
      .children(
        [...p.windows].reverse().map((w) => {
          const l = limit(ctx, p, w);
          return v_flex()
            .min_w(0)
            .flex_basis(0)
            .flex_grow(isShort(w) ? 1 : 2)
            .gap(6)
            .child(
              reading(ctx, l.id, windowName(w.minutes), w.used, l.span, l.added)
            )
            .child(
              div()
                .relative()
                .w_full()
                .child(
                  live(ctx, {
                    ...l,
                    height,
                    color: t.accent,
                    fill: true
                  })
                )
                .when(Boolean(l.before) && l.before.to.x > 0.3, (el) =>
                  el.child(
                    div()
                      .absolute()
                      .left(0)
                      .top(8)
                      .text_size(11.5)
                      .text_color(t.muted)
                      .child(`recorded ${sinceText(w.points[0].at, w.span)}`)
                  )
                )
            )
            .child(
              h_flex()
                .justify_between()
                .text_size(11.5)
                .text_color(t.muted)
                .whitespace_nowrap()
                .overflow_hidden()
                .child(l.left)
                .child(l.right)
            );
        })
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
  smallButton(t, `setup-${p.id}`, 'Show limits', () => claudeSetup(missing(p)));

// ---- Table

// Shares of the width. Set as widths, not as flex growth, so both tables line up.
const COLUMNS = [200, 270, 280, 270, 214],
  ALL = COLUMNS.reduce((a, b) => a + b);
const share = (i, grow = 1) =>
  COLUMNS.slice(i, i + grow).reduce((a, b) => a + b) / ALL;
const cellOf = (i, grow = 1) =>
  h_flex()
    .w(`${share(i, grow) * 100}%`)
    .flex_none()
    .min_w(0)
    .pr(20)
    .gap(10)
    .items_center()
    .whitespace_nowrap()
    .overflow_hidden();
const line = (t, id, height) =>
  h_flex()
    .id(id)
    .w_full()
    .h(height)
    .flex_none()
    .items_center()
    .border_b(1)
    .border_color(t.border);
const header = (t, id, names) =>
  line(t, id, 32)
    .text_size(12)
    .text_color(t.muted)
    .children(
      names.map(([name, i, grow], n) =>
        cellOf(i, grow).child(
          n
            ? name
            : div()
                .text_size(14)
                .font_semibold()
                .text_color(t.foreground)
                .child(name)
        )
      )
    );

function tables(ctx, providers) {
  const { t, range, machines } = ctx;
  const out = [
    header(t, 'head-machines', [
      ['Machines', 0],
      [`CPU, ${range.label}`, 1],
      [`RAM, ${range.label}`, 2],
      ['Disk', 3],
      ['Agents', 4]
    ]),
    ...machines.map((m) => machineLine(ctx, m))
  ];
  if (!providers.length) return out;
  // The column goes only when no subscription has such a limit; otherwise each one says it has none.
  const short = providers.flatMap((p) => p.windows).find(isShort);
  // Says so where a graph is a closer look.
  const near = (minutes) =>
    range.span < minutes * MINUTE ? `, ${range.label}` : '';
  const names = short
    ? [
        ['Limits', 0],
        [
          (short.minutes % 60
            ? windowName(short.minutes)
            : `${short.minutes / 60} hours`) + near(short.minutes),
          1
        ],
        [`Week${near(10080)}`, 2],
        ['At this pace', 3, 2]
      ]
    : [
        ['Limits', 0],
        [`Week${near(10080)}`, 1, 2],
        ['At this pace', 3, 2]
      ];
  return [
    ...out,
    div().h(32).flex_none(),
    header(t, 'head-limits', names),
    ...providers.map((p) => providerLine(ctx, p, short))
  ];
}

const number = (t, value) =>
  div()
    .w(36)
    .flex_none()
    .font_medium()
    .text_color(tone(t, value))
    .child(percent(value));

function machineLine(ctx, m) {
  const { t, range, working } = ctx,
    n = counts(working.get(m.name) ?? []);
  const row = line(t, `line-${m.name ?? ''}`, 52).child(
    cellOf(0)
      .child(glyph(m.name ? 'server' : 'monitor', 15).text_color(t.muted))
      .child(
        div()
          .min_w(0)
          .truncate()
          .font_medium()
          .text_color(m.online ? t.foreground : t.muted)
          .child(m.label)
      )
  );
  if (!m.online)
    return row.child(
      cellOf(1, 4)
        .text_color(t.muted)
        .child(m.loading ? away(m) : `Unreachable, ${away(m).toLowerCase()}`)
    );
  const usageCell = (kind, i) => {
    const u = usage(ctx, m, kind),
      point = hovered(ctx, u.id);
    // Leaves room for the moment under the pointer, so the graph doesn't move when it shows.
    const room = ctx.width * share(i) - 20 - 46,
      graphWidth = room > 140 ? Math.min(150, room - 72) : room;
    return cellOf(i)
      .child(number(t, point ? point.value : u.value))
      .child(
        div()
          .relative()
          .flex_none()
          .w(graphWidth)
          .child(
            live(ctx, {
              id: u.id,
              points: u.points,
              height: 28,
              color: u.value >= HIGH ? t.working : t.accent
            })
          )
          .when(Boolean(u.since) && graphWidth > 100, (el) =>
            el.child(
              div()
                .absolute()
                .left(0)
                .bottom(4)
                .text_size(11.5)
                .text_color(t.muted)
                .child(sinceText(u.since, range.span))
            )
          )
      )
      .when(Boolean(point) && room > 140, (el) =>
        el.child(
          div()
            .text_size(11.5)
            .text_color(t.dim)
            .child(moment(point?.at, range.span))
        )
      );
  };
  if (m.unsupported)
    row.child(
      cellOf(1, 3)
        .text_color(t.muted)
        .child('CPU, RAM and disk need Linux there')
    );
  else {
    if (range.id !== '1h' && !recorded(m))
      row
        .child(
          cellOf(1)
            .child(number(t, m.now?.cpu))
            .child(div().text_color(t.muted).child(shortOnly(m)))
        )
        .child(
          cellOf(2)
            .child(number(t, m.now?.ram))
            .when(canRecord(m), (el) =>
              el.child(
                smallButton(t, `keep-${m.name ?? ''}`, 'Keep history', () =>
                  keepHistory([m.name])
                )
              )
            )
        );
    else row.child(usageCell('cpu', 1)).child(usageCell('ram', 2));
    row.child(
      cellOf(3)
        .child(number(t, m.now?.disk))
        .when(typeof m.now?.disk === 'number', (el) =>
          el
            .when(ctx.width > 820, (el) =>
              el.child(
                div().flex_1().max_w(110).min_w(0).child(bar(t, m.now.disk))
              )
            )
            .child(
              div()
                .text_size(12)
                .text_color(t.muted)
                .child(`${bytes(m.now.free)} free`)
            )
        )
    );
  }
  return row.child(
    cellOf(4)
      .gap(ctx.width > 820 ? 16 : 8)
      .pr(0)
      .children(
        ['blocked', 'working', 'done', ...(ctx.width > 820 ? ['idle'] : [])]
          .filter((s) => n[s])
          .map((s) =>
            h_flex()
              .gap(6)
              .items_center()
              .flex_none()
              .child(mark(t, s))
              .child(div().text_color(t.muted).child(String(n[s])))
          )
      )
  );
}

function providerLine(ctx, p, short) {
  const { t, now } = ctx,
    ahead = pace(p, now, true);
  const row = line(t, `line-${p.id}`, 52).child(
    cellOf(0)
      .child(programIcon(t, p.program ?? p, 15))
      .child(div().font_medium().child(p.name))
  );
  if (!p.windows.length)
    return row.child(
      cellOf(1, 4)
        .text_color(t.muted)
        .child(waiting(p))
        .when(needsSetup(p), (el) => el.child(setupButton(t, p)))
    );
  const windowCell = (w, i, grow, max) => {
    if (!w)
      return cellOf(i, grow)
        .text_color(t.muted)
        .child(
          isShort(short ?? { minutes: 0 }) && i === 1
            ? `No ${windowName(short.minutes)} limit`
            : ''
        );
    const l = limit(ctx, p, w),
      point = hovered(ctx, l.id);
    const roomy = ctx.width * share(i, grow) > 225;
    return cellOf(i, grow)
      .child(number(t, point ? (point.shown ?? point.value) : w.used))
      .child(
        div()
          .flex_1()
          .max_w(max)
          .min_w(0)
          .child(live(ctx, { ...l, height: 28, color: t.accent }))
      )
      .when(roomy, (el) =>
        el.child(
          div()
            .text_size(12)
            .text_color(point ? t.dim : t.muted)
            .child(
              point
                ? moment(point.at, l.span)
                : w.over
                  ? 'not started'
                  : (l.added ?? `resets ${at(w.reset, w.span)}`)
            )
        )
      );
  };
  const long = p.windows.findLast((w) => !isShort(w));
  if (short)
    row
      .child(windowCell(p.windows.find(isShort), 1, 1, 110))
      .child(windowCell(long, 2, 1, 110));
  else row.child(windowCell(long, 1, 2, 360));
  return row.child(
    cellOf(3, 2)
      .text_color(ahead?.warn ? t.working : t.muted)
      .child(ahead?.text ?? '')
  );
}
