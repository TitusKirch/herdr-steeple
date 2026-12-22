import { MINUTE } from './time.js';

// Standard text USD per million tokens, checked 2026-12-18. Input, cache read,
// output, short write, long write. Unknown models still count towards usage.
// https://developers.openai.com/api/docs/pricing
// https://platform.claude.com/docs/en/about-claude/pricing
const rates = {
  'gpt-6.3-astra': [8, 0.4, 40, 10],
  'gpt-6.2-astra': [8, 0.4, 40, 10],
  'gpt-6.2-sol': [2, 0.1, 10, 2.5],
  'gpt-6.1-sol': [2, 0.1, 10, 2.5],
  'gpt-6.1-terra': [1, 0.05, 5, 1.25],
  'gpt-6-luna': [0.1, 0.01, 0.5, 0.125],
  'gpt-5.6-terra': [2, 0.2, 12],
  'gpt-5.5': [5, 0.5, 30],
  'gpt-5.4': [2.5, 0.25, 15],
  'gpt-5.3-codex': [1.75, 0.175, 14],
  'claude-fable-5-2': [8, 0.2, 40, 10, 16],
  'claude-opus-5-5': [4, 0.2, 20, 5, 8],
  'claude-sonnet-5-5': [2, 0.1, 10, 2.5, 4],
  'claude-haiku-5-5': [0.1, 0.01, 0.5, 0.125, 0.2],
  'claude-opus-5': [5, 0.5, 25, 6.25, 10],
  'claude-opus-4-8': [5, 0.5, 25, 6.25, 10],
  'claude-opus-4-7': [5, 0.5, 25, 6.25, 10],
  'claude-opus-4-6': [5, 0.5, 25, 6.25, 10],
  'claude-opus-4-5': [5, 0.5, 25, 6.25, 10],
  'claude-sonnet-4-6': [3, 0.3, 15, 3.75, 6],
  'claude-sonnet-4-5': [3, 0.3, 15, 3.75, 6],
  'claude-haiku-4-5': [1, 0.1, 5, 1.25, 2]
};

export const periods = [
  { id: 'today', name: 'Today', days: 1 },
  { id: 'yesterday', name: 'Yesterday', days: 1 },
  { id: '7d', days: 7 },
  { id: '30d', days: 30 }
];

// Send the viewer's midnights to every machine. Calendar days can be 23 or
// 25 hours, and a remote server may be on a different day altogether.
export function tokenPeriod(id, now) {
  const { days } = periods.find((p) => p.id === id);
  const today = new Date(now);
  const midnight = (back) =>
    new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate() - back
    ).getTime();
  const yesterday = id === 'yesterday';
  const starts = Array.from({ length: days }, (_, i) =>
    midnight(i + Number(yesterday))
  );
  const end = yesterday ? midnight(0) : now + 1;
  return scan(id, starts, end, now);
}

function scan(id, starts, end, now) {
  return {
    id,
    at: now,
    starts,
    args: [
      String(Math.ceil((now - starts.at(-1)) / MINUTE) + 2),
      [end, ...starts].map((at) => new Date(at).toISOString()).join(','),
      Object.keys(rates).join(',')
    ]
  };
}

// Unlike the calendar in Details, the main range ends at the instant of the
// scan. Session starts at the first action, before graph rounding is applied.
export function rangePeriod(range, start, now) {
  const from = range.id === 'session' ? start : now - range.span;
  return scan(`range-${range.id}`, [from], now + 1, now);
}

// One scan for all rows, newest first. The buckets between sessions are gaps.
// Include the final millisecond of each session, just like its finished turns.
export function sessionPeriod(list, now) {
  const starts = [];
  const rows = new Map();
  for (const { start, end } of list) {
    if (end < now) starts.push(end + 1);
    rows.set(start, starts.length);
    starts.push(start);
  }
  const query = scan('sessions', starts, now + 1, now);
  query.args.push(
    starts.map((at, i) => (rows.get(at) === i ? '1' : '0')).join('')
  );
  return { ...query, rows };
}

const emptyTokens = () => ({ tokens: 0, usd: 0, unpriced: 0 });

function addTokens(sum, part) {
  sum.tokens += part.tokens;
  sum.usd += part.usd;
  sum.unpriced += part.unpriced;
}

function addModel(row, source, model, part) {
  const key = `${source}/${model}`;
  if (!row.models.has(key))
    row.models.set(key, { source, model, ...emptyTokens() });
  addTokens(row.models.get(key), part);
}

// Each machine returns one row per interval, provider, known model and price tier.
// The totals are already disjoint, including cached input and reasoning output.
export function parseTokens(text, period) {
  const lines = text.trim().split('\n');
  if (lines.pop() !== 'done') throw new Error('Incomplete token scan');
  const days = period.starts.map(totals);
  const sources = new Set();
  for (const line of lines) {
    if (line === 'codex' || line === 'claude') {
      sources.add(line);
      continue;
    }
    const [day, source, model, ...fields] = line.split(' ');
    const values = fields.map(Number);
    if (
      !sources.has(source) ||
      !/^\d+$/.test(day) ||
      !days[day] ||
      (model !== 'unknown' && !Object.hasOwn(rates, model)) ||
      values.length !== 6 ||
      !values.every((v) => Number.isSafeInteger(v) && v >= 0)
    )
      throw new Error('Invalid token summary');
    const [long, input, cached, output, write, hour] = values;
    const tokens = input + cached + output + write + hour;
    const part = { tokens, usd: 0, unpriced: 0 };
    const rate = rates[model];
    if (!rate) {
      part.unpriced = tokens;
    } else {
      const [fresh, read, out, shortWrite = fresh, longWrite = fresh] = rate;
      const inputPrice =
        input * fresh + cached * read + write * shortWrite + hour * longWrite;
      const longInput = long ? (source === 'codex' ? 2 : 5) : 1;
      const longOutput = long ? (source === 'codex' ? 1.5 : 5) : 1;
      part.usd = (inputPrice * longInput + output * out * longOutput) / 1e6;
    }
    addTokens(days[day][source], part);
    addTokens(days[day].all, part);
    addModel(days[day], source, model, part);
  }
  return { sources, days };
}

const totals = () => ({
  models: new Map(),
  codex: emptyTokens(),
  claude: emptyTokens(),
  all: emptyTokens()
});

function include(row, part) {
  for (const id of ['codex', 'claude']) {
    addTokens(row[id], part[id]);
    addTokens(row.all, part[id]);
  }
  for (const model of part.models.values())
    addModel(row, model.source, model.model, model);
}

export function tokenSummary(machines, query) {
  const total = totals();
  const sources = new Set();
  const days = query.starts.map((at) => ({ at, ...totals() }));
  let pending = 0,
    cached = 0,
    included = 0;
  const devices = machines.map((machine) => {
    const { label, online, noShell, tokenErrors, tokenReports } = machine;
    const saved = tokenReports?.get(query.id);
    const valid =
      saved &&
      saved.request.starts.length === query.starts.length &&
      saved.request.starts.every((start, i) => start === query.starts[i]);
    const current = saved?.request === query;
    const status = !online
      ? 'Offline'
      : noShell
        ? 'No shell'
        : tokenErrors?.get(query.id) === query
          ? 'Read failed'
          : !current
            ? 'Reading…'
            : '';
    if (status === 'Reading…') pending++;
    if (!valid || !saved.sources.size)
      return { label, status: status || 'No logs' };
    for (const id of saved.sources) sources.add(id);
    if (status) cached++;
    included++;
    const device = totals();
    saved.days.forEach((part, i) => {
      if (query.rows && query.rows.get(query.starts[i]) !== i) return;
      include(days[i], part);
      include(device, part);
      include(total, part);
    });
    return { label, status, at: saved.request.at, ...device };
  });
  return { total, sources, devices, days, cached, included, pending };
}

export const tokenCount = (n) =>
  String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
// Offline comparison only. ECB quotes USD per EUR, so divide the USD estimate.
// https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html
export const euro = { date: '2026-12-17', usd: 1.0711 };
export function estimate({ tokens, usd, unpriced }, currency = 'USD') {
  if (!tokens || unpriced === tokens) return '–';
  const [symbol, amount] =
    currency === 'EUR' ? ['€', usd / euro.usd] : ['$', usd];
  return (
    (amount < 0.005 ? `<${symbol}0.01` : symbol + amount.toFixed(2)) +
    (unpriced ? '*' : '')
  );
}

export function shortTokens(n) {
  for (const [unit, scale] of [
    ['B', 1e9],
    ['M', 1e6],
    ['k', 1e3]
  ]) {
    if (n >= scale) return Number((n / scale).toFixed(2)) + unit;
  }
  return String(n);
}
