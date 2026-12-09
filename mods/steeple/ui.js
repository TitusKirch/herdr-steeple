import { div, image, svg, PathBuilder } from 'gpui-kit';
import { h_flex } from 'gpui-base';

export const HIGH = 80;
export const tone = (t, value) => (value >= HIGH ? t.working : t.foreground);
export const percent = (value) =>
  value === null || value === undefined ? '–' : `${Math.round(value)}%`;

export const glyph = (name, size) =>
  svg(name.includes('/') ? name : `mods/workspace-chrome/${name}.svg`)
    .size(size)
    .flex_none();
export const own = (name, size) =>
  svg(`mods/steeple/${name}.svg`).size(size).flex_none();

export function programIcon(t, program, size) {
  if (!program?.icon) return div().size(size).flex_none();
  return program.tint
    ? svg(program.icon).size(size).flex_none().text_color(t.foreground)
    : image(program.icon).size(size).flex_none();
}

/** An agent's status, drawn as Herdr's own sidebar draws it. */
export function mark(t, status) {
  if (status === 'blocked')
    return h_flex()
      .h(16)
      .w(14)
      .flex_none()
      .items_center()
      .justify_center()
      .rounded(4)
      .bg(`${t.blocked}26`)
      .text_color(t.blocked)
      .text_size(10.5)
      .font_semibold()
      .child('!');
  const slot = h_flex().w(14).flex_none().items_center().justify_center();
  if (status === 'working')
    return slot.child(glyph('spinner', 12).text_color(t.working).spin(900));
  const dot = div().size(7).rounded_full();
  if (status === 'idle')
    return slot.child(dot.border(1.5).border_color(t.idle ?? t.dim));
  return status === 'done' ? slot.child(dot.bg(t.done)) : slot;
}

export function bar(t, value) {
  return div()
    .relative()
    .w_full()
    .h(4)
    .flex_none()
    .rounded(2)
    .bg(t.raised)
    .overflow_hidden()
    .child(
      div()
        .absolute()
        .top(0)
        .left(0)
        .h_full()
        .rounded(2)
        .bg(value >= HIGH ? t.working : t.accent)
        .w(`${Math.max(1, value)}%`)
    );
}

const paint = (path, color) =>
  globalThis.window
    .paint_path(path.build(), color)
    .absolute()
    .top(0)
    .left(0)
    .size_full();
const at = (x) => `${Math.round(x * 10000) / 100}%`;

// Unbroken stretches: a point without a value ends one.
function runs(points) {
  const out = [[]];
  for (const p of points) {
    if (p.value === null) {
      if (out.at(-1).length) out.push([]);
    } else out.at(-1).push(p);
  }
  // A single point stands for the time since the one before it: a short flat line.
  const step = points.length > 1 ? points[1].x - points[0].x : 0;
  return out
    .filter((run) => run.length > 0)
    .map((run) =>
      run.length > 1 ? run : [{ ...run[0], x: run[0].x - step }, run[0]]
    );
}

/**
 * A small graph of { x: 0..1, value: 0..100 | null } points, as wide as its place.
 * `ahead`: { from, to, color }, a dashed line to where things are heading; `before`: the same for
 * the time nothing was recorded yet. `top`: marks 100%.
 * `hover`: the point under the pointer, `on_hover(point | null, cx)` reports it.
 */
export function graph(
  t,
  {
    id,
    points,
    height,
    color,
    fill = false,
    top = false,
    ahead = null,
    before = null,
    hover = null,
    on_hover
  }
) {
  const y = (value) => 1 + (height - 2) * (1 - value / 100);
  const line = (builder, run) =>
    run.reduce(
      (b, p, i) =>
        i ? b.line_to(at(p.x), y(p.value)) : b.move_to(at(p.x), y(p.value)),
      builder
    );
  const known = points.filter((p) => p.value !== null);
  const layers = [
    div().absolute().left(0).right(0).bottom(0).h(1).bg(t.border)
  ];
  if (top)
    layers.push(
      paint(
        PathBuilder.stroke(1)
          .dash_array([2, 4])
          .move_to('0%', 1)
          .line_to('100%', 1),
        t.input
      )
    );
  for (const run of runs(points)) {
    if (fill)
      layers.push(
        paint(
          line(PathBuilder.fill(), run)
            .line_to(at(run.at(-1).x), height)
            .line_to(at(run[0].x), height)
            .close(),
          `${color}1f`
        )
      );
    layers.push(paint(line(PathBuilder.stroke(1.5), run), color));
  }
  for (const guess of [before, ahead].filter(Boolean))
    layers.push(
      paint(
        PathBuilder.stroke(1.5)
          .dash_array([3, 4])
          .move_to(at(guess.from.x), y(guess.from.value))
          .line_to(at(guess.to.x), y(guess.to.value)),
        guess.color
      )
    );
  if (hover)
    layers.push(
      div().absolute().top(0).bottom(0).left(at(hover.x)).w(1).bg(t.dim),
      div()
        .absolute()
        .left(at(hover.x))
        .top(y(hover.value) - 3)
        .ml(-3)
        .size(7)
        .rounded_full()
        .bg(color)
    );
  return div()
    .id(id)
    .relative()
    .w_full()
    .h(height)
    .flex_none()
    .when(Boolean(on_hover) && known.length > 0, (el) =>
      el
        .on_mouse_move((e, cx) => {
          const x = e.local_position.x / e.bounds.width;
          on_hover(
            known.reduce((best, p) =>
              Math.abs(p.x - x) < Math.abs(best.x - x) ? p : best
            ),
            cx
          );
        })
        .on_hover((over, cx) => {
          if (!over) on_hover(null, cx);
        })
    )
    .children(layers);
}

export function segmented(t, id, items, chosen, pick) {
  return h_flex()
    .p(2)
    .gap(2)
    .rounded(8)
    .bg(t.surface)
    .flex_none()
    .children(
      items.map((item) => {
        const on = item.id === chosen;
        return h_flex()
          .id(`${id}-${item.id}`)
          .h(24)
          .px(10)
          .gap(6)
          .items_center()
          .rounded(6)
          .text_size(12)
          .cursor_pointer()
          .text_color(on ? t.foreground : t.muted)
          .when(on, (el) => el.bg(t.selected))
          .when(!on, (el) => el.hover((s) => s.text_color(t.foreground)))
          .on_mouse_down('left', (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => pick(item.id, cx))
          .when(Boolean(item.icon), (el) => el.child(own(item.icon, 14)))
          .child(item.name ?? item.id);
      })
    );
}

export function button(t, id, label, action, primary = false) {
  return h_flex()
    .id(id)
    .h(30)
    .px(14)
    .items_center()
    .rounded(7)
    .text_size(13)
    .flex_none()
    .cursor_pointer()
    .when(primary, (el) =>
      el.bg(t.solid).text_color(t.solid_foreground).font_medium()
    )
    .when(!primary, (el) =>
      el
        .bg(t.raised)
        .text_color(t.foreground)
        .hover((s) => s.bg(t.hover))
    )
    .on_click(action)
    .child(label);
}

export function smallButton(t, id, label, action) {
  return h_flex()
    .id(id)
    .h(24)
    .px(10)
    .items_center()
    .rounded(6)
    .text_size(12)
    .flex_none()
    .cursor_pointer()
    .bg(t.raised)
    .text_color(t.foreground)
    .hover((s) => s.bg(t.hover))
    .on_click(action)
    .child(label);
}
