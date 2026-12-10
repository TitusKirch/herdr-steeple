import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { settings } from 'herdr';
import { go } from './stage.js';
import { quietFor, screen, sessionStart, store } from './store.js';
import {
  answerStart,
  counts,
  inbox,
  screenText,
  subagentText
} from './data.js';
import { MINUTE, age, clock } from './time.js';
import { glyph, mark, own, programIcon, smallButton } from './ui.js';

// A working agent whose screen stayed the same this long may be stuck.
const STUCK = 20 * MINUTE;

// Under the machines and subscriptions: what needs the person, across all machines. `compact`: one
// line per agent, and the screen of the one under the pointer beside the list.
// `titled`: with its own heading, as a part of the overview; a page of its own has one already.
export function inboxSection(ctx, compact, titled = true) {
  const { t, working, view } = ctx,
    groups = inbox(working);
  const finished = doneThisSession();
  // The rows in the order the keys walk them, filled while the rows are built.
  view.order = [];
  const quiet = !groups.blocked.length && !groups.done.length;
  if (
    quiet &&
    !groups.working.length &&
    !groups.idle.length &&
    !finished.length
  )
    return [];
  const out = [
    h_flex()
      .mt(titled ? (compact ? 10 : 20) : 4)
      .h(titled ? 26 : 18)
      .gap(10)
      .items_center()
      .when(titled, (el) =>
        el
          .child(div().text_size(16).font_semibold().child('Inbox'))
          .child(
            div()
              .text_size(12)
              .text_color(t.muted)
              .child('what needs you, across all machines')
          )
      )
      .child(div().flex_1())
      .child(
        div()
          .text_size(11.5)
          .text_color(t.dim)
          .child('j / k to move, enter to open')
      )
  ];
  if (quiet) out.push(calm(ctx, groups));
  const lists = groupsOf(ctx, groups, finished, compact);
  if (compact && !quiet) {
    const shown = pointed(ctx, groups);
    out.push(
      h_flex()
        .gap(16)
        .items_start()
        .child(v_flex().flex_1().min_w(0).gap(12).children(lists))
        .child(
          v_flex()
            .w(440)
            .flex_none()
            .gap(8)
            .when(Boolean(shown), (el) => el.child(waiting(ctx, shown, true)))
        )
    );
  } else out.push(...lists);
  // One column with room between its groups.
  return [
    v_flex()
      .gap(compact ? 12 : 20)
      .pb(8)
      .children(out)
  ];
}

/** Keys on the overview: j / k (or the arrows) walk the inbox, enter opens. True when used. */
export function inboxKey(view, event, cx) {
  const order = view.order ?? [];
  if (!order.length) return false;
  const at = order.findIndex((row) => row.address === view.selected);
  const step =
    event.key === 'j' || event.key === 'down'
      ? 1
      : event.key === 'k' || event.key === 'up'
        ? -1
        : 0;
  if (step) {
    const next =
      at < 0
        ? step > 0
          ? 0
          : order.length - 1
        : Math.max(0, Math.min(order.length - 1, at + step));
    view.selected = order[next].address;
    cx.notify();
    return true;
  }
  if ((event.key === 'enter' || event.key === 'o') && at >= 0) {
    order[at].open();
    return true;
  }
  if (event.key === 'escape' && view.selected) {
    view.selected = null;
    cx.notify();
    return true;
  }
  return false;
}

const machineLabel = (ctx, name) =>
  ctx.machines.find((m) => m.name === name)?.label ?? 'This computer';

// How many agents in a group are in its state, sub-agents included, as the status row
// counts them: { n, subs }. `states`: the statuses that count.
function tally(list, states) {
  const own = list.filter((a) => states.includes(a.status)).length,
    subs = list
      .flatMap((a) => a.subs ?? [])
      .filter((x) => states.includes(x.status)).length;
  return { n: own + subs, subs };
}

// A group's title and count; with `toggle`, a click folds or unfolds it. `n`: a number,
// or a tally, whose sub-agents are named beside it.
function heading(t, title, n, color, toggle = null, small = false) {
  const count = typeof n === 'number' ? { n, subs: 0 } : n;
  return h_flex()
    .id(`heading-${title}`)
    .h(small ? 20 : 24)
    .mb(small ? 0 : 2)
    .gap(8)
    .items_center()
    .when(Boolean(toggle), (el) =>
      el
        .cursor_pointer()
        .on_click((_e, cx) => {
          toggle.flip();
          cx.notify();
        })
        .child(
          glyph(toggle?.open ? 'chevron-down' : 'chevron-right', 13).text_color(
            t.muted
          )
        )
    )
    .child(div().text_size(13.5).font_semibold().child(title))
    .child(
      div().text_size(12).font_medium().text_color(color).child(String(count.n))
    )
    .when(count.subs > 0, (el) =>
      el.child(
        div()
          .text_size(11.5)
          .text_color(t.dim)
          .child(`incl. ${count.subs} sub-agent${count.subs === 1 ? '' : 's'}`)
      )
    );
}

// A fold whose state lives on the view: `key` names it.
const fold = (view, key, open = false) => ({
  open: view[key] ?? open,
  flip: () => {
    view[key] = !(view[key] ?? open);
  }
});

function where(ctx, a) {
  const { t } = ctx;
  return h_flex()
    .w(ctx.width > 900 ? 280 : 200)
    .gap(6)
    .items_center()
    .flex_none()
    .overflow_hidden()
    .whitespace_nowrap()
    .text_size(12.5)
    .child(div().flex_none().font_medium().child(a.space_name))
    .child(div().text_color(t.dim).child('·'))
    .child(
      div()
        .min_w(0)
        .truncate()
        .text_color(t.muted)
        .child(machineLabel(ctx, a.machine))
    );
}

// A sub-agent has no pane: Herdr shows it on its own.
const open = (a) => () =>
  a.sub
    ? go('agent.focus', { terminal: a.address })
    : go('pane.focus', { terminal: a.address });

// `says`: what to show for it, its title unless given. `right`: [text, color].
function line(ctx, a, [right, rightColor] = [''], says = a.says) {
  const { t, view } = ctx;
  const team = fold(view, `team ${a.address}`);
  return h_flex()
    .gap(12)
    .items_center()
    .min_w(0)
    .child(mark(t, a.status))
    .child(programIcon(t, a.program, 15))
    .child(where(ctx, a))
    .child(
      div()
        .flex_1()
        .min_w(0)
        .truncate()
        .text_size(13)
        .text_color(t.muted)
        .child(says)
    )
    .when(Boolean(a.branch), (el) =>
      el.child(
        div()
          .flex_none()
          .max_w(180)
          .truncate()
          .px(6)
          .rounded(4)
          .bg(t.surface)
          .text_size(11.5)
          .text_color(t.muted)
          .child(a.branch)
      )
    )
    .when(Boolean(a.subs?.length), (el) =>
      el.child(
        h_flex()
          .id(`subs-${a.address}`)
          .flex_none()
          .gap(4)
          .items_center()
          .px(6)
          .h(22)
          .rounded(5)
          .cursor_pointer()
          .text_size(12)
          .text_color(t.dim)
          .hover((s) => s.text_color(t.foreground).bg(t.surface))
          .on_mouse_down('left', (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => {
            cx.stop_propagation();
            team.flip();
            cx.notify();
          })
          .child(subagentText(a.subs))
          .child(team.open ? own('chevron-up', 12) : glyph('chevron-down', 12))
      )
    )
    .child(
      div()
        .flex_none()
        .min_w(64)
        .text_right()
        .text_size(12)
        .text_color(rightColor ?? t.muted)
        .child(right)
    );
}

const box = (t, id) =>
  v_flex().id(id).px(16).py(14).rounded(11).border(1).border_color(t.border);

// The screen's lines, as the terminal shows them.
function screenBox(ctx, lines) {
  const { t } = ctx;
  return v_flex()
    .mt(12)
    .px(12)
    .py(10)
    .rounded(7)
    .border(1)
    .border_color(t.border)
    .bg(t.surface)
    .font_family(String(settings().font ?? 'monospace'))
    .text_size(12)
    .line_height('18px')
    .text_color(t.muted)
    .overflow_hidden()
    .children(
      lines.map((text, i) =>
        div()
          .h(18)
          .flex_none()
          .truncate()
          .when(i === 0 || /\?\s*$/.test(text), (el) =>
            el.text_color(t.foreground)
          )
          .child(text)
      )
    );
}

function waiting(ctx, a, alone = false) {
  const { t, now, view } = ctx,
    text = screen(a);
  const lines = text === null ? null : screenText(text, true);
  if (!alone) view.order.push({ address: a.address, open: open(a) });
  return box(t, `inbox-${a.address}`)
    .border_color(`${t.blocked}55`)
    .bg(`${t.blocked}0d`)
    .when(!alone && view.selected === a.address, (el) =>
      el.border_color(t.blocked)
    )
    .child(
      line(ctx, a, [
        a.since === null ? 'waiting' : `waiting ${age(now - a.since)}`,
        t.blocked
      ])
    )
    .child(
      lines === null
        ? div()
            .mt(8)
            .text_size(12)
            .text_color(t.dim)
            .child('Reading its screen…')
        : lines.length
          ? screenBox(ctx, lines)
          : div()
              .mt(8)
              .text_size(12)
              .text_color(t.dim)
              .child('Its screen is empty')
    )
    .child(
      h_flex()
        .mt(12)
        .gap(8)
        .items_center()
        .child(smallButton(t, `open-${a.address}`, 'Open', open(a)))
        .when(!alone, (el) => el.child(div().flex_1()))
    );
}

// The sub-agents below an agent, as its rows unfold them.
function subRows(ctx, a) {
  const { t, now, view } = ctx;
  return a.subs.map((x) => {
    const sub = { ...x, sub: true };
    view.order.push({ address: x.address, open: open(sub) });
    return h_flex()
      .id(`inbox-${x.address}`)
      .h(ctx.compact ? 26 : 32)
      .pl(44)
      .pr(16)
      .gap(10)
      .items_center()
      .border_t(1)
      .border_color(t.border)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .when(view.selected === x.address, (el) => el.bg(t.hover))
      .on_click(open(sub))
      .child(div().text_color(t.dim).child('└'))
      .child(mark(t, x.status))
      .child(programIcon(t, x.program, 13))
      .child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .text_size(12.5)
          .child(x.name ?? x.address)
      )
      .child(
        div()
          .flex_none()
          .text_size(12)
          .text_color(x.status === 'working' ? t.working : t.muted)
          .child(
            x.since ? `${x.status} ${age(now - x.since)}` : String(x.status)
          )
      );
  });
}

// One line per agent in a framed list; `right(a)` gives [text, color], `says(a)` what to show.
function rows(ctx, list, right, says = (a) => a.says, hover = false) {
  const { t, view } = ctx;
  return v_flex()
    .rounded(11)
    .border(1)
    .border_color(t.border)
    .overflow_hidden()
    .children(
      list.map((a, i) => {
        view.order.push({ address: a.address, open: open(a) });
        const team = fold(view, `team ${a.address}`);
        return v_flex()
          .when(i > 0, (el) => el.border_t(1).border_color(t.border))
          .child(
            h_flex()
              .id(`inbox-${a.address}`)
              .h(ctx.compact ? 32 : 40)
              .px(16)
              .items_center()
              .cursor_pointer()
              .hover((s) => s.bg(t.hover))
              .when(view.selected === a.address, (el) =>
                el.bg(t.hover).border_l(2).border_color(t.accent)
              )
              .on_click(open(a))
              .when(hover, (el) =>
                el.on_hover((over, cx) => {
                  if (over && view.pointed !== a.address) {
                    view.pointed = a.address;
                    cx.notify();
                  }
                })
              )
              .child(
                div()
                  .flex_1()
                  .min_w(0)
                  .child(line(ctx, a, right(a), says(a)))
              )
          )
          .when(team.open && a.subs?.length > 0, (el) =>
            el.children(subRows(ctx, a))
          );
      })
    );
}

// The turn that just ended: how long it took, when Steeple saw it end.
function lastTurn(a) {
  return store.finished.findLast((x) => x.address === a.address) ?? null;
}

function groupsOf(ctx, { blocked, done, working, idle }, finished, compact) {
  const { t, now, view } = ctx,
    out = [];
  const ago = (a) => (a.since === null ? '' : age(now - a.since));
  if (blocked.length)
    out.push(
      v_flex()
        .gap(compact ? 4 : 6)
        .child(
          heading(t, 'Needs you', blocked.length, t.blocked, null, compact)
        )
        .child(
          compact
            ? rows(
                ctx,
                blocked,
                (a) => [`waiting ${ago(a)}`, t.blocked],
                undefined,
                true
              )
            : v_flex()
                .gap(compact ? 4 : 6)
                .children(blocked.map((a) => waiting(ctx, a)))
        )
    );
  if (done.length)
    out.push(
      v_flex()
        .gap(compact ? 4 : 6)
        .child(
          heading(
            t,
            'Done, not seen yet',
            tally(done, ['done']),
            t.done,
            null,
            compact
          )
        )
        .child(
          rows(
            ctx,
            done,
            (a) => {
              const turn = lastTurn(a);
              return [
                turn?.took ? `took ${age(turn.took)}, ${ago(a)} ago` : ago(a)
              ];
            },
            // Where its answer begins says what it did; the screen is read further up for it.
            (a) => {
              const text = screen(a, 200);
              return (text && answerStart(text)) || a.says;
            },
            compact
          )
        )
    );
  if (working.length) {
    // The ones whose screen stayed still longest first: they may be stuck.
    const still = new Map(
      working.map((a) => [
        a.address,
        a.status === 'working' ? quietFor(a, now) : null
      ])
    );
    const stuck = (a) => (still.get(a.address) ?? 0) >= STUCK;
    const sorted = [...working].sort(
      (a, b) => Number(stuck(b)) - Number(stuck(a))
    );
    out.push(
      v_flex()
        .gap(compact ? 4 : 6)
        .child(
          heading(
            t,
            'Working',
            tally(working, ['working']),
            t.working,
            null,
            compact
          )
        )
        .child(
          rows(
            ctx,
            sorted,
            (a) =>
              stuck(a)
                ? [`no output for ${age(still.get(a.address))}`, t.blocked]
                : a.status === 'working'
                  ? [ago(a)]
                  : ['waits for its sub-agents', t.muted],
            undefined,
            compact
          )
        )
    );
  }
  // Folded: the agents with nothing to do, and what this session got done.
  if (idle.length) {
    const shown = fold(view, 'idle open');
    out.push(
      v_flex()
        .gap(compact ? 4 : 6)
        .child(
          heading(t, 'Idle', tally(idle, ['idle']), t.muted, shown, compact)
        )
        .when(shown.open, (el) =>
          el.child(rows(ctx, idle, (a) => [ago(a)], undefined, compact))
        )
    );
  }
  if (finished.length) {
    const shown = fold(view, 'finished open');
    out.push(
      v_flex()
        .gap(compact ? 4 : 6)
        .child(
          heading(
            t,
            'Done this session',
            finished.length,
            t.done,
            shown,
            compact
          )
        )
        .when(shown.open, (el) => el.child(finishedRows(ctx, finished)))
    );
  }
  return out;
}

// What agents finished since the session began, newest first.
function doneThisSession() {
  const start = sessionStart();
  return start ? store.finished.filter((x) => x.at >= start).reverse() : [];
}

function finishedRows(ctx, list) {
  const { t, view } = ctx;
  return v_flex()
    .rounded(11)
    .border(1)
    .border_color(t.border)
    .overflow_hidden()
    .children(
      list.map((x, i) => {
        const key = `${x.address} ${x.at}`,
          go_ = () => go('pane.focus', { terminal: x.address });
        view.order.push({ address: key, open: go_ });
        return h_flex()
          .id(`finished-${key}`)
          .h(ctx.compact ? 28 : 34)
          .px(16)
          .gap(12)
          .items_center()
          .cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .when(view.selected === key, (el) => el.bg(t.hover))
          .when(i > 0, (el) => el.border_t(1).border_color(t.border))
          .on_click(go_)
          .child(
            div()
              .w(44)
              .flex_none()
              .text_size(12)
              .text_color(t.muted)
              .child(clock(x.at))
          )
          .child(
            div()
              .w(ctx.width > 900 ? 220 : 160)
              .flex_none()
              .truncate()
              .text_size(12.5)
              .font_medium()
              .child(x.space ?? '')
          )
          .child(
            div()
              .flex_1()
              .min_w(0)
              .truncate()
              .text_size(13)
              .text_color(t.muted)
              .child(x.title ?? '')
          )
          .child(
            div()
              .flex_none()
              .text_size(12)
              .text_color(t.muted)
              .child(x.took ? `took ${age(x.took)}` : '')
          );
      })
    );
}

function pointed(ctx, { blocked, done }) {
  const all = [...blocked, ...done];
  return (
    all.find((a) => a.address === ctx.view.pointed && a.status !== 'done') ??
    blocked[0] ??
    null
  );
}

function calm(ctx, { working, idle }) {
  // In agents, sub-agents counted like any other.
  const n = counts([...working, ...idle]),
    total = n.working + n.idle;
  const text = total
    ? `${total} ${total === 1 ? 'agent' : 'agents'}: ${[
        n.working ? `${n.working} working` : '',
        n.idle ? `${n.idle} idle` : ''
      ]
        .filter(Boolean)
        .join(', ')}.`
    : 'No agents.';
  const { t } = ctx;
  return h_flex()
    .px(ctx.compact ? 14 : 20)
    .py(ctx.compact ? 8 : 16)
    .gap(16)
    .items_center()
    .rounded(11)
    .border(1)
    .border_color(t.border)
    .child(div().text_color(t.done).child('✓'))
    .child(
      v_flex()
        .child(div().text_size(14).font_semibold().child('Nothing needs you'))
        .child(div().text_size(12.5).text_color(t.muted).child(text))
    );
}
