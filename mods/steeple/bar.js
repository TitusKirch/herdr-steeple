import { div, svg } from 'gpui-kit';
import { h_flex } from 'gpui-base';
import {
  layout,
  openOverlay,
  panes,
  run,
  settings,
  spaces,
  theme,
  window
} from 'herdr';
import { PAGES, find, go, pinned, showPage, togglePin } from './stage.js';
import { glyph, mark, own, programIcon } from './ui.js';

const HEIGHT = 35;
const stop = (_e, cx) => cx.stop_propagation();

// The pinned pages, and the one shown if it isn't pinned, first.
function shownPages(page) {
  const pins = pinned();
  return pins.some((p) => p.id === page)
    ? pins
    : [PAGES.find((p) => p.id === page) ?? PAGES[0], ...pins];
}

// One of Steeple's pages as a tab: the shown one joins the sheet below, as a terminal's tab does.
function pageTab(t, page, active, foot) {
  const pins = pinned().some((p) => p.id === page.id);
  const body = h_flex()
    .id(`page-${page.id}`)
    .h(HEIGHT)
    .px(active ? 13 : 11)
    .gap(7)
    .rounded_t(9)
    .items_center()
    .text_size(12.5)
    .when(active, (el) =>
      el.bg(t.background).font_medium().text_color(t.foreground)
    )
    .when(!active, (el) =>
      el
        .text_color(t.muted)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_mouse_down('left', stop)
        .on_click(() => showPage(page.id))
    )
    .when(pins, (el) =>
      el
        .tooltip(`${page.name} · right-click to unpin`)
        .on_mouse_down('right', (_e, cx) => {
          cx.stop_propagation();
          togglePin(page.id);
        })
    )
    .child(own(page.icon, 14))
    .child(page.name);
  if (!active) return body;
  return div()
    .relative()
    .h(HEIGHT)
    .px(9)
    .flex_none()
    .child(body)
    .child(foot('left').left(0))
    .child(foot('right').right(0));
}

// The row above Overview: Overview itself, then the space's tabs as the way back to them.
// `page`: which of Steeple's pages is shown, overview or inbox.
export function topBar(page = 'overview') {
  const t = theme(),
    w = window(),
    root = layout(),
    sidebar = find(root, 'sidebar');
  const tabs = spaces().find((s) => s.active)?.tabs ?? [],
    all = panes();
  const lights =
    w?.platform === 'macos' &&
    w.titlebar === 'none' &&
    !w.fullscreen &&
    root?.traffic_lights
      ? Math.max(
          0,
          (root.traffic_lights[0] + 64) / settings().zoom -
            (sidebar?.hidden ? 0 : (sidebar?.size?.px ?? 0))
        )
      : 0;
  const foot = (side) =>
    svg(`mods/sheet-tabs/foot-${side}.svg`)
      .size(9)
      .absolute()
      .bottom(0)
      .text_color(t.background);
  const tab = (tab) => {
    const lead =
      all.find((p) => p.tab === tab.id && p.program?.agent) ??
      all.find((p) => p.tab === tab.id);
    const name = tab.named
      ? tab.name
      : lead?.program?.agent && lead.title
        ? lead.title
        : (lead?.program?.name ?? 'Terminal');
    return h_flex()
      .id(`tab-${tab.id}`)
      .h(HEIGHT)
      .px(13)
      .gap(7)
      .rounded_t(9)
      .items_center()
      .min_w(0)
      .text_size(12.5)
      .text_color(t.muted)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_mouse_down('left', stop)
      .on_click(() => go('tab.select', { id: tab.id }))
      .child(
        div()
          .flex_none()
          .opacity(0.6)
          .child(programIcon(t, lead?.program, 14))
      )
      .child(div().min_w(0).max_w(170).truncate().child(name))
      .when(['working', 'blocked', 'done'].includes(tab.status), (el) =>
        el.child(mark(t, tab.status))
      );
  };
  const windows = w?.platform === 'windows',
    size = windows ? 28 : 22;
  const control = (id, icon, label, command) =>
    h_flex()
      .id(id)
      .size(size)
      .flex_none()
      .items_center()
      .justify_center()
      .rounded(windows ? 6 : 11)
      .when(!windows, (el) => el.bg(t.raised))
      .text_color(t.muted)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .accessibility_label(label)
      .tooltip(label)
      .on_mouse_down('left', stop)
      .on_click(() => run(command))
      .child(svg(`mods/tabs/win-${icon}.svg`).size(windows ? 16 : 14));
  const plain = (id, icon, label, action) =>
    h_flex()
      .id(id)
      .size(28)
      .flex_none()
      .items_center()
      .justify_center()
      .rounded(6)
      .text_color(t.muted)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .accessibility_label(label)
      .tooltip(label)
      .on_mouse_down('left', stop)
      .on_click(action)
      .child(glyph(icon, 15));
  return h_flex()
    .id('steeple-bar')
    .size_full()
    .min_w(0)
    .pl(Math.max(11, lights))
    .pr(12)
    .items_end()
    .when(Boolean(sidebar?.hidden), (el) =>
      el.child(
        h_flex()
          .h(HEIGHT)
          .items_center()
          .child(
            plain('show-sidebar', 'sidebar', 'Show sidebar', () => {
              run('layout.show', { id: 'sidebar' });
              run('layout.hide', { id: 'sheet-left-margin' });
            })
          )
      )
    )
    .children(shownPages(page).map((p) => pageTab(t, p, p.id === page, foot)))
    .child(h_flex().min_w(0).overflow_hidden().children(tabs.map(tab)))
    .child(
      h_flex()
        .h(HEIGHT)
        .flex_none()
        .items_center()
        .child(
          plain('new-tab', 'plus', 'New tab', () =>
            openOverlay({
              mod: 'new-menu',
              kind: 'popup',
              width: 250,
              height: 512
            })
          )
        )
    )
    .child(div().flex_1())
    .when(Boolean(w?.buttons), (el) =>
      el.child(
        h_flex()
          .h(HEIGHT)
          .ml(16)
          .gap(8)
          .flex_none()
          .items_center()
          .child(control('minimize', 'min', 'Minimize', 'window.minimize'))
          .child(
            control(
              'maximize',
              w.maximized ? 'restore' : 'max',
              w.maximized ? 'Restore' : 'Maximize',
              'window.maximize'
            )
          )
          .child(
            control('close-window', 'close', 'Close window', 'window.close')
          )
      )
    );
}
