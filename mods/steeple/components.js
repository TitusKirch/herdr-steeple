import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { settings } from 'herdr';
import { glyph, own } from './ui.js';

// Shared by the dashboards, dialogs and chrome. A control encloses a 24px
// target in a 2px inset and a 1px border, including single actions.
const TARGET = 24;
const INSET = 2;
const HEIGHT = TARGET + 2 * (INSET + 1);
const PADDING = 28;
const CARD_PADDING = 16;
export const cardContentWidth = (width) => width - 2 * (CARD_PADDING + 1);
const stop = (_event, cx) => cx.stop_propagation();

const control = (t) =>
  h_flex()
    .flex_none()
    .h(HEIGHT)
    .items_center()
    .rounded(8)
    .border(1)
    .border_color(t.border)
    .bg(t.surface)
    .text_size(12)
    .text_color(t.muted)
    .whitespace_nowrap();

// A button may sit inside a clickable row, heading or tab bar.
function clickable(el, id, action) {
  return el
    .id(id)
    .cursor_pointer()
    .on_mouse_down('left', stop)
    .on_click((event, cx) => {
      cx.stop_propagation();
      action(event, cx);
    });
}

export function segmented(t, id, items, chosen, pick) {
  return control(t)
    .id(id)
    .p(INSET)
    .gap(2)
    .children(
      items.map((item) => {
        const on = item.id === chosen;
        return h_flex()
          .id(`${id}-${item.id}`)
          .h(TARGET)
          .px(10)
          .gap(6)
          .items_center()
          .rounded(6)
          .cursor_pointer()
          .text_color(on ? t.foreground : t.muted)
          .when(on, (el) => el.bg(t.selected))
          .when(!on, (el) => el.hover((s) => s.text_color(t.foreground)))
          .on_mouse_down('left', stop)
          .on_click((_e, cx) => pick(item.id, cx))
          .when(Boolean(item.icon), (el) => el.child(own(item.icon, 14)))
          .child(item.name ?? item.id);
      })
    );
}

export function button(
  t,
  id,
  label,
  action,
  { icon, primary, color, busy } = {}
) {
  const el = control(t)
    .px(11)
    .gap(6)
    .accessibility_label(label)
    .when(Boolean(primary), (el) =>
      el
        .bg(t.solid)
        .border_color(t.solid)
        .text_color(t.solid_foreground)
        .font_medium()
    )
    .when(Boolean(color), (el) => el.text_color(color))
    .when(Boolean(icon), (el) => el.child(icon))
    .child(div().min_w(0).truncate().child(label));
  if (busy) return el.id(id).opacity(0.7);
  return clickable(el, id, action).when(!primary, (el) =>
    el.hover((s) => s.bg(t.hover).text_color(color ?? t.foreground))
  );
}

export function refreshButton(t, id, busy, action) {
  const icon = busy ? glyph('spinner', 14).spin(900) : own('refresh', 14);
  return button(t, id, 'Refresh', action, { icon, busy }).tooltip(
    busy ? 'Reading local logs…' : 'Read local logs again'
  );
}

export function iconButton(t, id, icon, label, action, color = null) {
  return clickable(h_flex(), id, action)
    .size(TARGET)
    .flex_none()
    .items_center()
    .justify_center()
    .rounded(6)
    .text_color(color ?? t.muted)
    .hover((s) => s.bg(t.hover).text_color(color ?? t.foreground))
    .tooltip(label)
    .accessibility_label(label)
    .child(icon);
}

export const panel = (t, content = v_flex()) =>
  content.rounded(11).border(1).border_color(t.border);

export const card = (t, id) =>
  panel(t).id(id).flex_none().min_w(0).px(CARD_PADDING).pt(12).pb(14);

export const caption = (t, text) =>
  div().text_size(12).text_color(t.muted).child(text);

export function pageHeader(t, title, subtitle = '') {
  return h_flex()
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
        .child(div().flex_none().text_size(20).font_semibold().child(title))
        .when(Boolean(subtitle), (el) =>
          el.child(caption(t, subtitle).text_size(12.5).min_w(0).truncate())
        )
    );
}

export const pageWidth = (view) =>
  (view.width ?? 1290) / settings().zoom - 2 * PADDING;

// A page of Steeple's: its head, then what scrolls under it. The keys walk its inbox.
export function page(view, t, head, children, onKey = null) {
  return (
    v_flex()
      .id('steeple-overview')
      .size_full()
      .track_focus(view.focus)
      .when(Boolean(onKey), (el) =>
        el.on_key_down((event, cx) => {
          if (onKey(view, event, cx)) cx.stop_propagation();
        })
      )
      // Clicking anywhere in it gives it the keys back.
      .on_mouse_down('left', () => view.focus?.focus())
      .text_size(13)
      .text_color(t.foreground)
      .on_size_change(({ width }, cx) => {
        if (width !== view.width) {
          view.width = width;
          cx.notify();
        }
      })
      .child(v_flex().px(PADDING).pt(16).pb(10).gap(6).flex_none().child(head))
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
          .children(children)
      )
  );
}

// A thin bar of parts, each { share: 0..100, color }; the rest is empty track.
export function shares(t, parts) {
  return h_flex()
    .mt(6)
    .h(3)
    .w_full()
    .rounded(2)
    .overflow_hidden()
    .bg(t.border)
    .children(
      parts
        .filter((part) => part.share > 0)
        .map((part) =>
          div()
            .h_full()
            .w(`${Math.min(100, part.share)}%`)
            .bg(part.color)
        )
    );
}
