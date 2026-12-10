import { div } from 'gpui-kit';
import { h_flex } from 'gpui-base';
import { openOverlay, run, settings, theme, updates } from 'herdr';
import { showOverview } from './stage.js';
import { machineList, providerList } from './store.js';
import { agentsByMachine, counts, pace } from './data.js';
import { amount, windowName } from './limits.js';
import { dayTime, clock, DAY } from './time.js';
import { HIGH, glyph, mark, percent, programIcon, tone } from './ui.js';

const metrics = (m) =>
  [
    ['CPU', m.now?.cpu],
    ['RAM', m.now?.ram],
    ['Disk', m.now?.disk]
  ].filter(([, v]) => v !== null && v !== undefined);

// Herdr's sidebar footer has the machine menu and the settings. This row replaces it.
const machineMenu = () =>
  openOverlay({
    mod: 'steeple-side',
    kind: 'popup',
    width: 220,
    height: 320,
    props: { menu: 'machines' }
  });
function settingsButton(t) {
  const { app, mode } = updates(),
    news =
      app.ready || (app.available && !(mode === 'auto' && app.downloading));
  return h_flex()
    .id('steeple-settings')
    .relative()
    .size(24)
    .mr(-6)
    .flex_none()
    .items_center()
    .justify_center()
    .rounded(6)
    .text_color(t.muted)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .accessibility_label('Settings')
    .tooltip('Settings')
    .on_click(() => run('app.settings'))
    .child(glyph('settings', 14))
    .when(Boolean(news), (el) =>
      el.child(
        div().absolute().top(2).right(2).size(5).rounded_full().bg(t.accent)
      )
    );
}

export function statusRow(view) {
  const t = theme(),
    now = Date.now();
  const machines = machineList(),
    providers = providerList(now).filter((p) => p.windows.length);
  const width = (view.width ?? 1600) / settings().zoom;
  // What the row needs, measured: names differ, everything else is about as wide.
  const room = width - 350;
  const full =
    machines.reduce((sum, m) => sum + 210 + m.label.length * 6, 0) +
    providers.reduce((sum, p) => sum + 161 + p.windows.length * 70, 0);
  const short = full > room;
  // Very narrow: what needs someone matters more than machines that are fine.
  const tiny = short && machines.length * 115 + providers.length * 170 > room;

  const pair = (label, value) =>
    h_flex()
      .gap(5)
      .flex_none()
      .child(div().text_color(t.muted).child(label))
      .child(div().text_color(tone(t, value)).child(percent(value)));
  // Limits show what is left: little left is the warning.
  const left = (label, used) =>
    h_flex()
      .gap(5)
      .flex_none()
      .child(div().text_color(t.muted).child(label))
      .child(
        div()
          .text_color(tone(t, used))
          .child(used >= 100 ? 'used up' : `${percent(100 - used)} left`)
      );
  const count = (status, n, text) =>
    h_flex()
      .gap(7)
      .flex_none()
      .items_center()
      .child(mark(t, status))
      .child(
        div()
          .text_color(status === 'blocked' ? t.blocked : t.muted)
          .child(`${n} ${text}`)
      );
  const machine = (m) => {
    const shown = m.online
      ? short
        ? metrics(m).filter(([, v]) => v >= HIGH)
        : metrics(m)
      : [];
    if (tiny && m.online && !shown.length) return null;
    return h_flex()
      .id(`status-${m.name ?? ''}`)
      .gap(8)
      .flex_none()
      .items_center()
      .cursor_pointer()
      .on_click(machineMenu)
      .child(
        h_flex()
          .gap(6)
          .items_center()
          .text_color(m.online ? t.muted : t.dim)
          .child(glyph(m.name ? 'server' : 'monitor', 13))
          .child(m.label)
      )
      .children(shown.map(([label, value]) => pair(label, value)))
      .when(!m.online, (el) =>
        el.child(
          div()
            .text_color(t.dim)
            .child(m.loading ? 'connecting' : 'unreachable')
        )
      );
  };
  const provider = (p) => {
    const ahead = pace(p, now),
      longest = p.windows.at(-1);
    const el = h_flex()
      .gap(8)
      .flex_none()
      .items_center()
      .child(programIcon(t, p.program ?? p, 14));
    if (short)
      return el.child(div().text_color(t.muted).child(p.name)).child(
        div()
          .text_color(ahead?.warn ? t.working : tone(t, longest.used))
          .child(
            ahead?.warn && !tiny
              ? `${percent(100 - longest.used)} left, ${ahead.text[0].toLowerCase()}${ahead.text.slice(1)}`
              : `${percent(100 - longest.used)} left`
          )
      );
    const onCredits =
      p.credits?.balance > 0 && p.windows.some((w) => !w.over && w.used >= 100);
    return el
      .children(p.windows.map((w) => left(windowName(w.minutes), w.used)))
      .when(onCredits, (el) =>
        el.child(
          h_flex()
            .gap(5)
            .flex_none()
            .child(div().text_color(t.muted).child('Credits'))
            .child(div().child(amount(p.credits.balance)))
        )
      )
      .when(!longest.over, (el) =>
        el.child(
          div()
            .text_color(t.muted)
            .child(
              `resets ${longest.reset - now < DAY ? clock(longest.reset) : dayTime(longest.reset)}`
            )
        )
      );
  };

  const n = counts([...agentsByMachine().values()].flat());
  return h_flex()
    .id('steeple-status')
    .size_full()
    .px(16)
    .gap(16)
    .items_center()
    .overflow_hidden()
    .text_size(11.5)
    .whitespace_nowrap()
    .on_size_change(({ width }, cx) => {
      if (width !== view.width) {
        view.width = width;
        cx.notify();
      }
    })
    .child(
      h_flex()
        .id('steeple-counts')
        .gap(20)
        .flex_none()
        .items_center()
        .cursor_pointer()
        .on_click(showOverview)
        .when(n.blocked > 0, (el) =>
          el.child(
            count(
              'blocked',
              n.blocked,
              n.blocked === 1 ? 'needs you' : 'need you'
            )
          )
        )
        .when(n.working > 0, (el) =>
          el.child(count('working', n.working, 'working'))
        )
        .when(n.done > 0, (el) => el.child(count('done', n.done, 'done')))
        .when(!n.blocked && !n.working && !n.done, (el) =>
          el.child(div().text_color(t.dim).child('No agents at work'))
        )
    )
    .child(div().w(1).h(12).flex_none().bg(t.border))
    .child(
      h_flex()
        .flex_1()
        .min_w(0)
        .gap(16)
        .overflow_hidden()
        .children(machines.map(machine).filter(Boolean))
    )
    .children(providers.map(provider))
    .child(settingsButton(t));
}
