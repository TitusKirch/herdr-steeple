import assert from 'node:assert/strict';
import { register } from 'node:module';
import { beforeEach, test } from 'node:test';
import { CODEX, SAMPLE, TOKENS } from '../mods/steeple/scripts.js';
import { zoom } from '../mods/steeple/limits.js';

register('./stubs/hooks.mjs', import.meta.url);
const load = (path: string) => import(path);
const { Collector, providerList, requestHistory, requestTokens, store } =
  await load('../mods/steeple/store.js');
const { overview } = await load('../mods/steeple/overview.js');
const { sessionsPage } = await load('../mods/steeple/sessions.js');
const { statusRow } = await load('../mods/steeple/status.js');
const { setShared, state } = await load('herdr');

const HOUR = 3_600_000,
  now = Date.UTC(2026, 0, 15, 12);
const local = { name: null, layout: 'ready' };
const other = { name: 'other', layout: 'ready' };
const cx = { spawn() {}, timer: { every() {} } };
const sample = (hours: number, used: number) =>
  `${new Date(now - hours * HOUR).toISOString()} 10080 ${used} ${(now + 48 * HOUR) / 1000}`;
const balance = (hours: number, left: number) =>
  `${new Date(now - hours * HOUR).toISOString()} credits ${left}`;

beforeEach((t) => {
  assert.ok('mock' in t);
  t.mock.timers.enable({ apis: ['Date'], now });
  store.providers.clear();
  store.machines.clear();
  delete store.tokenQuery;
  delete store.rangeQuery;
  delete store.historyQuery;
  delete state.layout;
  store.sessions = [];
  store.activity = { start: now, last: now };
  state.machines = [local, other];
  state.shared.clear();
  state.screen = '';
  delete state.output;
});

test('Overview and History share the currency and keep the range and session totals distinct', async () => {
  state.machines = [local];
  const pending: Promise<void>[] = [];
  const checks = {
    ...cx,
    spawn(job: (ctx: { notify(): void }) => Promise<void>) {
      pending.push(job({ notify() {} }));
    }
  };
  let scans = 0;
  state.output = (_: string, args: string[]) => {
    if (args[1] === CODEX) return ['present', sample(1, 62)].join('\n');
    if (args[1] !== TOKENS) return '';
    scans++;
    return [
      'codex',
      '0 codex gpt-5.4 0 1000000 0 0 0 0',
      ...(state.layout.active === 'sessions'
        ? ['2 codex gpt-5.4 0 2000000 0 0 0 0']
        : []),
      'done'
    ].join('\n');
  };
  state.layout = { id: 'stage', active: 'overview' };
  setShared('steeple.range', '24h');
  const collector = new Collector(checks);
  await Promise.all(pending);
  collector.tick(checks);
  await Promise.all(pending);
  assert.equal(scans, 1);
  for (const kind of ['grid', 'compact']) {
    setShared('steeple.view', kind);
    state.text = [];
    overview({ width: 1550, expanded: new Set() });
    assert.ok(state.text.includes('38% left'));
    assert.ok(state.text.includes('1M tokens used in 24h (≈$2.50)'));
    assert.ok(!state.text.includes('AI tokens'));
  }
  setShared('steeple.range', '7d');
  state.text = [];
  overview({ width: 1550, expanded: new Set() });
  assert.ok(!state.text.includes('1M tokens used in 7d (≈$2.50)'));
  state.layout.active = 'sessions';
  store.sessions = [
    { start: now - 8 * HOUR, end: now - 6 * HOUR, spans: [], turns: 1 }
  ];
  collector.tick(checks);
  await Promise.all(pending);
  setShared('steeple.currency', 'EUR');
  for (const width of [440, 880, 1550]) {
    state.text = [];
    sessionsPage({ width, tokenSession: now });
    for (const label of [
      '1,000,000',
      '2,000,000',
      '3,000,000',
      'All sessions',
      '€7.00'
    ])
      assert.ok(state.text.includes(label), label);
    assert.equal(state.text.filter((s: string) => s === 'gpt-5.4').length, 2);
  }
  collector.tick(checks);
  await Promise.all(pending);
  assert.equal(scans, 2);
});

test('History and calendar share model shares, price notes and Refresh behavior', async (t) => {
  state.machines = [local];
  state.clicks = new Map();
  t.after(() => {
    delete state.clicks;
  });
  const collector = new Collector(cx);
  state.screen = [
    'codex',
    'claude',
    '0 claude claude-opus-5-5 0 299999 0 0 0 0',
    '0 codex unknown 0 1 0 0 0 0',
    '0 codex gpt-5.4 0 700000 0 0 0 0',
    'done'
  ].join('\n');
  requestHistory(now);
  requestTokens('7d');
  for (const history of [true, false]) {
    const query = () => (history ? store.historyQuery : store.tokenQuery);
    const refresh = history ? 'refresh-history' : 'token-refresh';
    const render = (width: number) => {
      state.text = [];
      state.clicks.clear();
      if (history) sessionsPage({ width });
      else overview({ width, expanded: new Set(), tokenDetails: true });
      assert.ok(state.text.includes('Refresh'));
      return state.text;
    };
    const initial = query();
    render(1280);
    assert.ok(!state.clicks.has(refresh));
    await collector.tokens(null, initial);
    for (const width of [440, 640, 920, 1080, 2300]) {
      const text = render(width);
      for (const label of [
        '1,000,000',
        '$2.95*',
        'Share',
        '70.0%',
        '30.0%',
        '<0.1%',
        'Codex · unknown model',
        '* Estimate excludes 1 unpriced token'
      ])
        assert.ok(text.includes(label), label);
      assert.ok(text.indexOf('gpt-5.4') < text.indexOf('claude-opus-5-5'));
      assert.ok(
        text.indexOf('claude-opus-5-5') < text.indexOf('Codex · unknown model')
      );
    }
    state.clicks.get(refresh)({}, { stop_propagation() {}, notify() {} });
    assert.notEqual(query(), initial);
    assert.equal(query().id, initial.id);
    assert.ok(render(1280).includes('$2.95*'));
    assert.ok(!state.clicks.has(refresh));
  }
});

test('Overview combines token snapshots once per machine and flags partial results', async () => {
  const collector = new Collector(cx);
  const render = (width = 560) => {
    state.text = [];
    overview({ width, expanded: new Set(), tokenDetails: true });
    return state.text;
  };
  requestTokens('7d');
  state.screen = 'codex\n0 codex gpt-6.3-astra 0 1000000 0 0 0 0\ndone';
  await collector.tokens(null, store.tokenQuery);
  await collector.tokens(null, store.tokenQuery);
  assert.ok(render().includes('Reading local logs… · 1 of 2 machines'));
  state.screen = 'claude\n1 claude claude-opus-5-5 0 500000 0 0 0 0\ndone';
  await collector.tokens(other.name, store.tokenQuery);
  for (const kind of ['grid', 'compact']) {
    setShared('steeple.view', kind);
    for (const width of [440, 960, 1920]) {
      const text = render(width);
      for (const expected of [
        'AI tokens',
        '1,500,000',
        '$10.00',
        '500,000',
        '$2.00',
        'Day'
      ])
        assert.ok(text.includes(expected), expected);
    }
  }
  requestTokens('7d');
  state.screen = 'claude\n';
  await collector.tokens(other.name, store.tokenQuery);
  assert.ok(render().includes('other · Read failed'));
  assert.ok(render().includes('$10.00'));
  state.machines = [local, { ...other, layout: 'unavailable' }];
  assert.ok(render().includes('other · Offline'));
  state.machines = [local];
  collector.tick(cx);
  assert.ok(!render().includes('$10.00'));
  requestTokens('today');
  assert.ok(!render().includes('1,000,000'));
});

test('Grid, Compact and the status row agree on the balance across screen widths', async () => {
  const collector = new Collector(cx);
  state.screen = ['present', sample(5, 10)].join('\n');
  await collector.codex(null);
  state.screen = ['present', sample(2, 20)].join('\n');
  await collector.codex(other.name);
  setShared('steeple.range', '24h');
  for (const width of [560, 960, 1920]) {
    for (const kind of ['grid', 'compact']) {
      state.text = [];
      setShared('steeple.view', kind);
      overview({ width, expanded: new Set() });
      assert.ok(state.text.includes('80% left'), `${kind} ${width}`);
    }
    state.text = [];
    statusRow({ width });
    assert.ok(state.text.includes('80% left'), `status ${width}`);
  }
});

test('one scan, repeated scans and two devices agree for every arrival order', async () => {
  const batches = [
    [sample(5, 10), balance(5, 20)],
    [sample(2, 15), balance(2, 5)],
    [sample(2, 20), balance(2, 0)]
  ];
  for (const order of ['012', '021', '102', '120', '201', '210']) {
    for (const mode of ['together', 'one at a time', 'two devices']) {
      store.providers.clear();
      const collector = new Collector(cx);
      const rows = [...order].map((i) => batches[Number(i)]);
      const groups = mode === 'together' ? [rows.flat()] : rows;
      for (const [i, group] of groups.entries()) {
        state.screen = ['present', ...group].join('\n');
        await collector.codex(
          mode === 'two devices' && i === 1 ? other.name : null
        );
      }
      const [p] = providerList(now);
      const [week] = p.windows;
      assert.deepEqual(
        [week.used, zoom(week, 4 * HOUR, now)!.added, p.credits.balance],
        [20, 10, 0],
        `${mode} ${order}`
      );
    }
  }
});

test('History shares limit and credit readings across a month of session rows', () => {
  const day = 24 * HOUR,
    week = 7 * day;
  const size = 12_000;
  let limits = 0,
    credits = 0;
  const readings = Array.from({ length: size }, (_, i) => {
    const at = now - ((size - i) * 30 * day) / size;
    const reset = now + day - Math.floor((now + day - at) / week) * week;
    return {
      at,
      reset,
      used: Math.floor(100 * (1 - (reset - at) / week)),
      get minutes() {
        limits++;
        return 10080;
      }
    };
  });
  const balances = readings.map(({ at }) => ({
    balance: 10,
    get at() {
      credits++;
      return at;
    }
  }));
  store.providers.set('codex', {
    on: new Set([null]),
    recording: new Set(),
    readings,
    credits: balances
  });
  store.activity = { start: now - 8 * HOUR, last: now };
  store.sessions = Array.from({ length: 29 }, (_, i) => {
    const end = now - (29 - i) * day;
    return { start: end - 8 * HOUR, end, turns: 1, spans: [] };
  });
  // Count visits after the status row has prepared the current windows. Timing
  // varies between Node and Herdr, but a full scan for each row breaks both.
  providerList(now);
  limits = credits = 0;
  const draw = () => {
    state.text = [];
    sessionsPage({ width: 1640 });
    assert.equal(
      state.text.filter((s: string) => /^\+[45]%$/.test(s)).length,
      30
    );
  };
  draw();
  assert.ok(limits <= size * 2, `${limits} limit checks`);
  assert.ok(credits < size, `${credits} credit lookups`);
  limits = credits = 0;
  draw();
  assert.equal(limits, 0);
  assert.ok(credits < size);
});

test('History updates an ended session when another machine supplies missing readings', async () => {
  const collector = new Collector(cx);
  store.sessions = [
    {
      start: now - 4 * HOUR,
      end: now - HOUR,
      turns: 2,
      spans: []
    }
  ];
  const labels = () => {
    state.text = [];
    sessionsPage({ width: 1200 });
    return state.text;
  };
  state.screen = ['present', sample(5, 10), sample(3, 12)].join('\n');
  await collector.codex(null);
  assert.ok(labels().includes('+2%'));
  state.screen = ['present', sample(2, 18)].join('\n');
  await collector.codex(other.name);
  assert.ok(labels().includes('+8%'));
  state.screen = ['present', balance(5, 20), balance(2, 15)].join('\n');
  await collector.codex(other.name);
  assert.ok(labels().includes('5 credits'));
});

test('an offline machine keeps its history but a removed one stops contributing', async () => {
  const collector = new Collector(cx);
  state.screen = ['present', sample(5, 10), balance(5, 12)].join('\n');
  await collector.codex(null);
  state.screen = ['present', sample(3, 42), balance(3, 0)].join('\n');
  await collector.codex(other.name);
  const values = () => {
    collector.tick(cx);
    const [p] = providerList(now);
    return [p.on.length, p.windows[0].used, p.credits.balance];
  };
  state.machines = [local, { ...other, layout: 'unavailable' }];
  assert.deepEqual(values(), [2, 42, 0]);
  state.machines = [local];
  assert.deepEqual(values(), [1, 10, 12]);
  // The result of a command that was still running cannot bring it back.
  await collector.codex(other.name);
  assert.equal(providerList(now)[0].on.length, 1);
  assert.deepEqual(values(), [1, 10, 12]);
});

test('a machine with sh but no Linux CPU counters still refreshes its limits', async (t) => {
  const pending: Promise<void>[] = [];
  const running = {
    ...cx,
    spawn(job: (ctx: { notify(): void }) => Promise<void>) {
      pending.push(job({ notify() {} }));
    }
  };
  let used = 12;
  state.machines = [local];
  state.output = (_: string, args: string[]) => {
    if (args[1] === SAMPLE) return 'unsupported';
    if (args[1] === CODEX)
      return ['present', sample(used === 12 ? 2 : 1, used)].join('\n');
    return '';
  };
  const collector = new Collector(running);
  await Promise.all(pending);
  assert.equal(providerList(Date.now())[0].windows[0].used, 12);
  used = 23;
  t.mock.timers.tick(60_000);
  collector.tick(running);
  await Promise.all(pending);
  assert.equal(providerList(Date.now())[0].windows[0].used, 23);
});
