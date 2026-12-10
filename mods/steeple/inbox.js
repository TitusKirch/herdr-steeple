import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { run, settings } from 'herdr';
import { go, markSeen, unmarkSeen } from './stage.js';
import {
  answer,
  nudge,
  quietFor,
  screen,
  sessionStart,
  store
} from './store.js';
import {
  answerStart,
  choices,
  inbox,
  teamStatus,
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
          .child('j / k to move, 1–9 to answer, enter to open')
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
      .gap(compact ? 18 : 24)
      .pb(8)
      .children(out)
  ];
}

/** Keys on the overview: j / k (or the arrows) walk the inbox, enter opens, 1–9 answers. True
 *  when used. */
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
  // A digit answers the selected agent's question, as a click on that option would.
  if (/^[1-9]$/.test(event.key) && at >= 0 && order[at].answer)
    return order[at].answer(Number(event.key), cx);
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
  const own = list.filter((a) => states.includes(teamStatus(a))).length,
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

// How wide a row's columns are: roomy when the list has the page's width, tighter beside the
// screen in compact.
function columns(ctx) {
  const room = ctx.compact ? ctx.width - 456 : ctx.width;
  return room > 1100
    ? { where: 280, branch: 170, subs: 170, right: 150 }
    : { where: 200, branch: 130, subs: 120, right: 90 };
}

function where(ctx, a, narrow = false) {
  const { t } = ctx;
  return h_flex()
    .when(narrow, (el) => el.flex_1().min_w(0))
    .when(!narrow, (el) => el.w(columns(ctx).where).flex_none())
    .gap(6)
    .items_center()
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

// `says`: what to show for it, its title unless given. `right`: [text, color, tools], tools being
// small buttons before the text.
// `narrow`: beside the list, where only who it is fits; its screen below says the rest.
function line(
  ctx,
  a,
  [right, rightColor, tools = null] = [''],
  says = a.says,
  narrow = false
) {
  const { t, view } = ctx;
  const team = fold(view, `team ${a.address}`);
  return (
    h_flex()
      .gap(12)
      .items_center()
      .min_w(0)
      .child(mark(t, a.status))
      .child(programIcon(t, a.program, 15))
      .child(where(ctx, a, narrow))
      .when(!narrow, (el) =>
        el.child(
          div()
            .flex_1()
            .min_w(0)
            .truncate()
            .text_size(13)
            .text_color(t.muted)
            .child(says)
        )
      )
      // Branch, sub-agents and time in columns of their own width, so the rows of a list line up;
      // one without a branch or sub-agents leaves its column empty.
      .when(!narrow, (el) =>
        el.child(
          h_flex()
            .w(columns(ctx).branch)
            .flex_none()
            .min_w(0)
            .when(Boolean(a.branch), (c) =>
              c.child(
                div()
                  .min_w(0)
                  .truncate()
                  .px(6)
                  .rounded(4)
                  .bg(t.surface)
                  .text_size(11.5)
                  .text_color(t.muted)
                  .child(a.branch)
              )
            )
        )
      )
      .when(!narrow, (el) =>
        el.child(
          h_flex()
            .w(columns(ctx).subs)
            .flex_none()
            .when(Boolean(a.subs?.length), (c) =>
              c.child(subsToggle(ctx, a, team))
            )
        )
      )
      .when(narrow && Boolean(a.subs?.length), (el) =>
        el.child(subsToggle(ctx, a, team))
      )
      .when(Boolean(tools), (el) => el.child(tools))
      .child(
        div()
          .flex_none()
          .when(narrow, (c) => c.min_w(64))
          .when(!narrow, (c) => c.w(columns(ctx).right).truncate())
          .text_right()
          .text_size(12)
          .text_color(rightColor ?? t.muted)
          .child(right)
      )
  );
}

// The button that unfolds an agent's sub-agents.
function subsToggle(ctx, a, team) {
  const { t } = ctx;
  return h_flex()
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
    .child(team.open ? own('chevron-up', 12) : glyph('chevron-down', 12));
}

// An action beside a group's heading, framed like the choices in the page's head.
function headingAction(t, id, icon, label, action, color = null) {
  return h_flex()
    .id(id)
    .h(28)
    .px(10)
    .gap(6)
    .items_center()
    .rounded(8)
    .border(1)
    .border_color(t.border)
    .bg(t.surface)
    .flex_none()
    .cursor_pointer()
    .text_size(12)
    .text_color(color ?? t.muted)
    .hover((s) => s.text_color(color ?? t.foreground))
    .on_mouse_down('left', (_e, cx) => cx.stop_propagation())
    .on_click((e, cx) => {
      cx.stop_propagation();
      action(e, cx);
    })
    .child(icon)
    .child(label);
}

// A small icon button in a row; a click on it is not a click on the row.
function tool(t, id, icon, label, action, color = null) {
  return h_flex()
    .id(id)
    .size(24)
    .flex_none()
    .items_center()
    .justify_center()
    .rounded(6)
    .cursor_pointer()
    .text_color(color ?? t.muted)
    .hover((s) => s.bg(t.surface).text_color(color ?? t.foreground))
    .tooltip(label)
    .accessibility_label(label)
    .on_mouse_down('left', (_e, cx) => cx.stop_propagation())
    .on_click((e, cx) => {
      cx.stop_propagation();
      action(e, cx);
    })
    .child(icon);
}

// What a click on a row's tool just did, by address: { text, at }. Shown for a minute.
const did = new Map();
const recently = (a, now) => {
  const x = did.get(a.address);
  return x && now - x.at < MINUTE ? x.text : null;
};

// A working agent that may be stuck: stop its turn, or ask where it stands.
function stuckTools(ctx, a) {
  const { t } = ctx;
  const act = (kind, text) => (_e, cx) => {
    did.set(a.address, { text: 'sending…', at: Date.now() });
    cx.notify();
    nudge(a, kind)
      .catch(() => false)
      .then((ok) => {
        did.set(a.address, {
          text: ok ? text : 'could not reach it',
          at: Date.now()
        });
        store.version += 1;
      });
  };
  return h_flex()
    .gap(2)
    .child(
      tool(
        t,
        `ask-${a.address}`,
        own('message', 14),
        'Ask where it stands',
        act('ask', 'asked')
      )
    )
    .child(
      tool(
        t,
        `interrupt-${a.address}`,
        own('pause', 14),
        'Interrupt its turn',
        act('interrupt', 'interrupted')
      )
    );
}

// Idle this long: worth closing.
const IDLE_LONG = 60 * MINUTE;

// Closes an agent's terminal, and with it what it started. Asks once more first.
function closeTool(ctx, a) {
  const { t, view } = ctx;
  const asking = view.confirm === `close ${a.address}`;
  return tool(
    t,
    `close-${a.address}`,
    asking ? div().text_size(11.5).child('Close?') : own('close', 13),
    asking ? 'Click again to close it' : 'Close this agent',
    (_e, cx) => {
      if (!asking) {
        view.confirm = `close ${a.address}`;
        cx.notify();
        return;
      }
      view.confirm = null;
      run('terminal.kill', { terminal: a.address });
      cx.notify();
    },
    asking ? t.blocked : null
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
  const menu = text ? choices(text) : null;
  if (!alone)
    view.order.push({
      address: a.address,
      open: open(a),
      // 1–9 on the keyboard: the same as a click on that option.
      answer: menu ? (n, cx) => pickOption(ctx, a, menu, n, cx) : null
    });
  return (
    box(t, `inbox-${a.address}`)
      .border_color(`${t.blocked}55`)
      .bg(`${t.blocked}0d`)
      .when(!alone && view.selected === a.address, (el) =>
        el.border_color(t.blocked)
      )
      .child(
        line(
          ctx,
          a,
          [
            a.since === null ? 'waiting' : `waiting ${age(now - a.since)}`,
            t.blocked
          ],
          a.says,
          alone
        )
      )
      // Its sub-agents, unfolded by the button in its line, as in the other groups.
      .when(fold(view, `team ${a.address}`).open && a.subs?.length > 0, (el) =>
        el.child(
          v_flex()
            .mt(10)
            .rounded(8)
            .border(1)
            .border_color(t.border)
            .overflow_hidden()
            .children(subRows(ctx, a))
        )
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
      .child(answers(ctx, a, menu))
      .child(
        h_flex()
          .mt(12)
          .gap(8)
          .items_center()
          .child(smallButton(t, `open-${a.address}`, 'Open', open(a)))
          .when(!alone, (el) => el.child(div().flex_1()))
      )
  );
}

// What answering from here did, by address: { text, key }. Shown until the menu changes.
const replies = new Map();

// The agent's choices as buttons, a permission or a question alike. One that allows something for
// good asks once more; the recommended one stands out. Options that lead to typing stay in the
// terminal, and so does a menu that picks several.
// Picks option `n`, from a click or a digit. One that allows something for good asks once more.
// False when there is no such option to pick here.
function pickOption(ctx, a, menu, n, cx) {
  const { view } = ctx;
  const o = menu.options.find((x) => x.n === n);
  if (!o || o.typing) return false;
  const id = `${a.address} ${o.n}`;
  if (o.always && view.confirm !== id) {
    view.confirm = id;
    cx.notify();
    return true;
  }
  view.confirm = null;
  replies.set(a.address, { text: 'Sending…', key: menu.key });
  cx.notify();
  answer(a, menu, o.n)
    .catch(() => 'Could not send the answer. Open it to answer.')
    .then((said) => {
      replies.set(a.address, { text: said, key: menu.key });
      store.version += 1;
    });
  return true;
}

function answers(ctx, a, menu) {
  const { t, view } = ctx;
  if (!menu) return div();
  const reply = replies.get(a.address);
  const pick = (o) => (_e, cx) => pickOption(ctx, a, menu, o.n, cx);
  const button = (o) => {
    const asking = view.confirm === `${a.address} ${o.n}`;
    return h_flex()
      .id(`answer-${a.address}-${o.n}`)
      .h(26)
      .px(10)
      .gap(6)
      .items_center()
      .rounded(6)
      .text_size(12)
      .flex_none()
      .max_w(320)
      .cursor_pointer()
      .border(1)
      .border_color(
        asking
          ? t.blocked
          : o.recommended
            ? t.accent
            : o.always
              ? t.border
              : t.raised
      )
      .bg(o.recommended ? `${t.accent}22` : o.always ? t.background : t.raised)
      .text_color(asking ? t.blocked : t.foreground)
      .hover((s) => s.bg(t.hover))
      .on_mouse_down('left', (_e, cx) => cx.stop_propagation())
      .on_click(pick(o))
      .child(div().text_color(t.muted).child(String(o.n)))
      .child(
        div()
          .min_w(0)
          .truncate()
          .child(asking ? 'Really allow this for good? Click again' : o.label)
      );
  };
  return v_flex()
    .mt(10)
    .gap(6)
    .child(
      h_flex()
        .flex_wrap()
        .gap(6)
        .children(menu.options.filter((o) => !o.typing).map(button))
    )
    .when(reply?.key === menu.key, (el) =>
      el.child(div().text_size(12).text_color(t.muted).child(reply.text))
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
      .h(ctx.compact ? 30 : 34)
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
              .h(ctx.compact ? 36 : 42)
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
        .gap(compact ? 6 : 8)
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
                .gap(compact ? 6 : 8)
                .children(blocked.map((a) => waiting(ctx, a)))
        )
    );
  if (done.length)
    out.push(
      v_flex()
        .gap(compact ? 6 : 8)
        .child(
          heading(
            t,
            'Done, not seen yet',
            tally(done, ['done']),
            t.done,
            null,
            compact
          )
            .child(div().flex_1())
            .child(
              headingAction(
                t,
                'mark-seen',
                own('check', 13),
                'Mark all seen',
                (_e, cx) => {
                  const list = [...done];
                  markSeen(list);
                  view.unseen = { list, at: Date.now() };
                  cx.notify();
                }
              )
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
  // Just marked seen: a minute to take it back.
  const undo = view.unseen;
  if (!done.length && undo && now - undo.at < MINUTE)
    out.push(
      h_flex()
        .h(24)
        .gap(10)
        .items_center()
        .text_size(12.5)
        .text_color(t.muted)
        .child(
          `${undo.list.length} marked seen. They show again when they finish their next turn.`
        )
        .child(
          smallButton(t, 'unmark-seen', 'Undo', (_e, cx) => {
            unmarkSeen(undo.list);
            view.unseen = null;
            cx.notify();
          })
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
        .gap(compact ? 6 : 8)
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
              recently(a, now)
                ? [recently(a, now), t.muted, stuckTools(ctx, a)]
                : stuck(a)
                  ? [
                      `no output for ${age(still.get(a.address))}`,
                      t.blocked,
                      stuckTools(ctx, a)
                    ]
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
    // Idle for an hour or more: closing them keeps the lists short.
    const long = idle.filter(
      (a) => a.since !== null && now - a.since >= IDLE_LONG
    );
    const asking = view.confirm === 'close idle';
    out.push(
      v_flex()
        .gap(compact ? 6 : 8)
        .child(
          heading(t, 'Idle', tally(idle, ['idle']), t.muted, shown, compact)
            .child(div().flex_1())
            .when(long.length > 0, (el) =>
              el.child(
                headingAction(
                  t,
                  'close-idle',
                  own('close', 12),
                  asking
                    ? `Close ${long.length}? Click again`
                    : `Close ${long.length} idle over 1h`,
                  (_e, cx) => {
                    if (!asking) {
                      view.confirm = 'close idle';
                      cx.notify();
                      return;
                    }
                    view.confirm = null;
                    for (const a of long)
                      run('terminal.kill', { terminal: a.address });
                    cx.notify();
                  },
                  asking ? t.blocked : null
                )
              )
            )
        )
        .when(shown.open, (el) =>
          el.child(
            rows(
              ctx,
              idle,
              (a) => [ago(a), null, closeTool(ctx, a)],
              undefined,
              compact
            )
          )
        )
    );
  }
  if (finished.length) {
    const shown = fold(view, 'finished open');
    out.push(
      v_flex()
        .gap(compact ? 6 : 8)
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
          .h(ctx.compact ? 30 : 34)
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
  // The same numbers as the groups below it, sub-agents counted as they count them.
  const busy = tally(working, ['working']).n,
    resting = tally(idle, ['idle']).n;
  const text =
    busy || resting
      ? [busy ? `${busy} working` : '', resting ? `${resting} idle` : '']
          .filter(Boolean)
          .join(', ') + '.'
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
