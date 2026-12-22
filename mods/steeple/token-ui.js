import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { setShared, shared } from 'herdr';
import { euro, estimate, tokenCount } from './tokens.js';
import { programIcon } from './ui.js';
import {
  caption,
  card,
  cardContentWidth,
  segmented,
  shares
} from './components.js';
import { PROVIDERS } from './store.js';

export const currency = () =>
  shared('steeple.currency') === 'EUR' ? 'EUR' : 'USD';
export const conversion = `ECB ${euro.date} · €1 = $${euro.usd} · fixed rate`;

export function currencyToggle(t) {
  return segmented(
    t,
    'currency',
    [{ id: 'USD' }, { id: 'EUR' }],
    currency(),
    (id) => setShared('steeple.currency', id)
  ).tooltip(conversion);
}

export function coverage(summary) {
  const { included, devices, pending, cached } = summary;
  return [
    pending ? 'Reading local logs…' : '',
    `${included} of ${devices.length} machines`,
    cached ? `${cached} cached` : ''
  ]
    .filter(Boolean)
    .join(' · ');
}

// The same numeric columns end every session, model, day and machine row.
function columns(tokens, price) {
  return h_flex()
    .flex_none()
    .items_center()
    .gap(12)
    .whitespace_nowrap()
    .child(div().w(112).text_right().child(tokens))
    .child(div().w(92).text_right().child(price));
}

export const tokenHead = (unit) => columns('Tokens', 'Est. ' + unit);
export function tokenAmounts(t, part, unit) {
  const count = part ? tokenCount(part.tokens) : '–';
  const price = part ? estimate(part, unit) : '–';
  return columns(
    div().font_medium().child(count),
    div().text_color(t.muted).child(price)
  );
}

export function priceNotes(t, all, unit) {
  const notes = [];
  if (all.unpriced)
    notes.push(
      caption(
        t,
        `* Estimate excludes ${tokenCount(all.unpriced)} unpriced token${all.unpriced === 1 ? '' : 's'}`
      )
    );
  if (unit === 'EUR') notes.push(caption(t, conversion));
  return notes;
}

function sourceLabel(t, id, model) {
  const provider = PROVIDERS.find((p) => p.id === id);
  const name = id === 'claude' ? 'Claude Code' : provider.name;
  const label =
    model === 'unknown' ? name + ' · unknown model' : (model ?? name);
  return h_flex()
    .min_w(0)
    .gap(7)
    .items_center()
    .child(programIcon(t, provider, 14))
    .child(div().min_w(0).truncate().child(label));
}

const sourceColor = (t, id) =>
  id === 'claude' ? (t.ansi3 ?? t.working) : t.accent;
const tokenBar = (t, parts) => shares(t, parts).mt(0).h(5).rounded(3);
const fraction = (n, total) => (total ? (100 * n) / total : 0);
const shareText = (value) =>
  value > 0 && value < 0.1 ? '<0.1%' : value.toFixed(1) + '%';

// Show the share of all recorded tokens, including tokens without a price.
// Small windows keep the actual numbers and drop the bar before dropping the share.
export function modelTable(t, total, unit, width) {
  const parts = [...total.models.values()].sort((a, b) => b.tokens - a.tokens);
  const bars = width >= 580,
    stacked = width < 440;
  const line = (part) => {
    const share = part ? fraction(part.tokens, total.all.tokens) : 0;
    const label = !part
      ? div().child('Model')
      : sourceLabel(t, part.source, part.model);
    const name = label
      .when(bars, (el) => el.w(186).flex_none())
      .when(!bars, (el) => el.flex_1().min_w(0));
    const details = h_flex()
      .flex_1()
      .min_w(0)
      .items_center()
      .gap(10)
      .child(name)
      .when(bars, (el) =>
        el.child(
          div()
            .flex_1()
            .min_w(0)
            .when(Boolean(part), (slot) =>
              slot.child(
                tokenBar(t, [{ share, color: sourceColor(t, part.source) }])
              )
            )
        )
      )
      .child(
        div()
          .w(58)
          .flex_none()
          .text_right()
          .text_color(t.muted)
          .child(part ? shareText(share) : 'Share')
      );
    const numbers = part ? tokenAmounts(t, part, unit) : tokenHead(unit);
    if (stacked)
      return v_flex()
        .gap(2)
        .py(4)
        .child(details.flex_none())
        .child(h_flex().justify_end().child(numbers));
    return h_flex().h(28).gap(12).items_center().child(details).child(numbers);
  };
  return v_flex()
    .min_w(0)
    .flex_none()
    .text_size(12)
    .child(line(null).text_color(t.muted).border_b(1).border_color(t.border))
    .children(parts.map(line));
}

function sessionTotals(t, summary, unit, width) {
  const { total, sources } = summary;
  const providers = PROVIDERS.filter((p) => sources.has(p.id));
  const metric = (label, value) =>
    v_flex()
      .gap(2)
      .child(caption(t, label))
      .child(
        div()
          .font_semibold()
          .text_size(width < 370 ? 16 : 20)
          .child(value)
      );
  const { all } = total;
  return v_flex()
    .min_w(0)
    .gap(10)
    .child(div().font_semibold().text_size(14).child('All sessions'))
    .child(
      h_flex()
        .gap(16)
        .justify_between()
        .items_center()
        .flex_wrap()
        .child(metric('Tokens', tokenCount(all.tokens)))
        .child(metric('Est. ' + unit, estimate(all, unit)).items_end())
    )
    .child(
      tokenBar(
        t,
        providers.map(({ id }) => ({
          share: fraction(total[id].tokens, all.tokens),
          color: sourceColor(t, id)
        }))
      )
    )
    .child(
      v_flex()
        .gap(6)
        .text_size(12)
        .children(
          providers.map(({ id }) =>
            h_flex()
              .items_center()
              .gap(8)
              .justify_between()
              .flex_wrap()
              .child(sourceLabel(t, id))
              .child(tokenAmounts(t, total[id], unit))
          )
        )
    )
    .when(Boolean(all.unpriced || unit === 'EUR'), (el) =>
      el.child(
        v_flex()
          .pt(9)
          .gap(4)
          .border_t(1)
          .border_color(t.border)
          .children(priceNotes(t, all, unit))
      )
    );
}

export function historyTotals(t, summary, unit, width) {
  const wide = width >= 1010;
  const left = wide ? Math.min(510, Math.round(width * 0.39)) : width;
  const tableWidth = wide ? width - left - 12 : width;
  const totals = card(t, 'history-totals')
    .w(left)
    .child(sessionTotals(t, summary, unit, cardContentWidth(left)));
  if (!summary.total.models.size) return totals.mt(16);
  const table = card(t, 'history-models')
    .w(tableWidth)
    .pt(7)
    .pb(8)
    .child(modelTable(t, summary.total, unit, cardContentWidth(tableWidth)));
  return (wide ? h_flex().items_start() : v_flex())
    .flex_none()
    .mt(16)
    .gap(12)
    .child(totals)
    .child(table);
}
