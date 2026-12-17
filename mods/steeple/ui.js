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

// At most the first, lowest, highest and last point of every slice of the width: thousands of
// readings over 30 days draw the same line with a few hundred, and drawing is what costs.
function thin(run, slices = 120) {
  if (run.length <= slices) return run;
  const out = [];
  let slice = null,
    group = [];
  const flush = () => {
    if (!group.length) return;
    const low = group.reduce((a, p) => (p.value < a.value ? p : a)),
      high = group.reduce((a, p) => (p.value > a.value ? p : a));
    const kept = [group[0], low, high, group.at(-1)].filter(
      (p, i, all) => all.indexOf(p) === i
    );
    out.push(...kept.sort((a, b) => group.indexOf(a) - group.indexOf(b)));
    group = [];
  };
  for (const p of run) {
    const s = Math.floor(p.x * slices);
    if (s !== slice) {
      flush();
      slice = s;
    }
    group.push(p);
  }
  flush();
  return out;
}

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
      run.length > 1 ? thin(run) : [{ ...run[0], x: run[0].x - step }, run[0]]
    );
}

/**
 * A small graph of { x: 0..1, value: 0..100 | null } points, as wide as its place.
 * `ahead`: { from, to, color }, a dashed line to where things are heading; `before`: the same for
 * the time nothing was recorded yet. `top`: marks 100%, `grid`: also 50%. `fill`: true, or the fill's
 * opacity as two hex digits. `now`: where a thin line marks the present. `start`: a point to mark
 * with a dot, such as the first reading.
 * `under`: { points, color, ahead }, a second line in the same graph, in long dashes.
 * `hover`: the point under the pointer, `on_hover(point | null, cx)` reports it; `hover_under`:
 * the second line's point there.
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
    grid = false,
    now = null,
    start = null,
    under = null,
    hover = null,
    hover_under = null,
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
  const known = [...points, ...(under?.points ?? [])].filter(
    (p) => p.value !== null
  );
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
  if (grid)
    for (const value of [50])
      layers.push(
        paint(
          PathBuilder.stroke(1)
            .dash_array([1, 5])
            .move_to('0%', y(value))
            .line_to('100%', y(value)),
          t.border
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
          `${color}${fill === true ? '1f' : fill}`
        )
      );
    layers.push(paint(line(PathBuilder.stroke(1.5), run), color));
  }
  if (under)
    for (const run of runs(under.points))
      layers.push(
        paint(
          line(PathBuilder.stroke(1.5).dash_array([6, 3]), run),
          under.color
        )
      );
  for (const guess of [before, ahead, under?.ahead].filter(Boolean))
    layers.push(
      paint(
        PathBuilder.stroke(1.5)
          .dash_array([3, 4])
          .move_to(at(guess.from.x), y(guess.from.value))
          .line_to(at(guess.to.x), y(guess.to.value)),
        guess.color
      )
    );
  const dot = (point, c) =>
    div()
      .absolute()
      .left(at(point.x))
      .top(y(point.value) - 3)
      .ml(-3)
      .size(7)
      .rounded_full()
      .bg(c);
  if (now !== null)
    layers.push(div().absolute().top(0).bottom(0).left(at(now)).w(1).bg(t.dim));
  if (start)
    layers.push(
      dot(start, color)
        .size(5)
        .ml(-2)
        .top(y(start.value) - 2)
    );
  const pointer = hover ?? hover_under;
  if (pointer)
    layers.push(
      div().absolute().top(0).bottom(0).left(at(pointer.x)).w(1).bg(t.dim)
    );
  if (hover) layers.push(dot(hover, color));
  if (hover_under)
    layers.push(dot({ ...hover_under, x: pointer.x }, under.color));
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
          // Before anything was recorded there is nothing to show.
          if (x < Math.min(...known.map((p) => p.x)) - 0.005)
            return on_hover(null, cx);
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
    .border(1)
    .border_color(t.border)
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
