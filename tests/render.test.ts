import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

// Built with stand-ins for Herdr: this finds code that throws while a view is built, not looks.
register('./stubs/hooks.mjs', import.meta.url);
const load = (path: string) => import(path);
const { inboxPage, overview } = await load('../mods/steeple/overview.js');
const { inboxKey } = await load('../mods/steeple/inbox.js');
const { statusRow } = await load('../mods/steeple/status.js');
const { answer, endedSession, sessionList, store, withSpans } = await load(
  '../mods/steeple/store.js'
);
const { sessionsPage } = await load('../mods/steeple/sessions.js');
const { markSeen, shownStatus, unmarkSeen } = await load(
  '../mods/steeple/stage.js'
);
const { setShared, state } = await load('herdr');
const {
  agentsByMachine,
  answerStart,
  choices,
  counts,
  keysFor,
  inbox,
  screenText,
  steadyText,
  subagentText
} = await load('../mods/steeple/data.js');

const MINUTE = 60_000,
  HOUR = 60 * MINUTE,
  DAY = 24 * HOUR,
  now = Date.now();

// A made-up account: three weeks, one reset early, the last one used up and on credits.
function provider(withCredits: boolean) {
  const readings = [];
  const weeks = [now - 20 * DAY, now - 13 * DAY, now - 5 * DAY, now - 2 * DAY];
  weeks.forEach((start, i) => {
    const reset = start + 7 * DAY,
      end = Math.min(weeks[i + 1] ?? now, now);
    for (let at = start + HOUR; at < end; at += 6 * HOUR)
      readings.push({
        at,
        minutes: 10080,
        used: Math.min(
          100,
          ((at - start) / (end - start)) * (i === 3 ? 140 : 60)
        ),
        reset
      });
  });
  readings.push({
    at: now - HOUR,
    minutes: 300,
    used: 40,
    reset: now + 2 * HOUR
  });
  const credits = withCredits
    ? Array.from({ length: 30 }, (_, i) => ({
        at: now - (30 - i) * 2 * HOUR,
        balance: 60_000 - i * 1500
      }))
    : [];
  return {
    on: new Set([null]),
    recording: new Set([null]),
    byMachine: new Map(),
    creditsByMachine: new Map(),
    readings,
    credits
  };
}

const agent = (address: string, status: string, space: string) => ({
  address,
  space,
  space_name: space,
  status,
  since: now - 10 * MINUTE,
  title: `${status} work`,
  program: { key: 'claude', name: 'Claude Code', icon: null, tint: false },
  seq: 1
});

const PERMISSION = [
  ' Bash command',
  '   pnpm test --filter auth',
  '',
  ' Do you want to proceed?',
  ' ❯ 1. Yes',
  "   2. Yes, and don't ask again for pnpm test commands in ~/app",
  '   3. No, and tell Claude what to do differently (esc)',
  ''
].join('\n');

test('Overview shows the hour and the correct value on each side of a reset', (t) => {
  const end = new Date(2026, 0, 15, 8, 11).getTime(),
    reset = end - 2 * MINUTE;
  t.mock.timers.enable({ apis: ['Date'], now: end });
  store.providers.set('codex', {
    ...provider(false),
    readings: [
      { at: end - 2 * HOUR, minutes: 10080, used: 40, reset },
      { at: reset, minutes: 10080, used: 0, reset: reset + 7 * DAY }
    ],
    credits: [
      { at: end - 2 * HOUR, balance: 1 },
      { at: end - MINUTE, balance: 0 }
    ]
  });
  t.after(() => {
    store.providers.clear();
    state.shared.clear();
    delete state.text;
    delete state.onMove;
  });
  setShared('steeple.range', '1h');
  setShared('steeple.view', 'grid');
  const view = { width: 1800, expanded: new Set() };
  const labels = (x?: number) => {
    if (x !== undefined)
      state.onMove(
        { local_position: { x }, bounds: { width: 600 } },
        { notify() {} }
      );
    state.text = [];
    overview(view);
    return state.text;
  };
  const current = labels();
  assert.ok(current.includes('07:11'));
  assert.ok(current.includes('0 left'));
  // The reset is at pixel 580. Both neighbours snap to that same time.
  assert.ok(labels(579).includes('60% left'));
  assert.ok(labels(581).includes('100% left'));
});

test('Overview and the status row build for every range and every view', async () => {
  store.providers.set('codex', provider(true));
  store.providers.set('claude', provider(false));
  state.machines = [
    { name: null, layout: 'ready' },
    { name: 'other', layout: 'ready' },
    { name: 'away', layout: 'error' }
  ];
  store.machines.clear();
  state.spaces = [
    { id: 'a', machine: null },
    { id: 'b', machine: 'other' }
  ];
  state.agents = [
    agent('t1', 'blocked', 'a'),
    agent('other/t2', 'done', 'b'),
    agent('t3', 'working', 'a'),
    agent('t4', 'idle', 'b'),
    { ...agent('t8', 'idle', 'a'), since: now - 3 * HOUR }
  ];
  state.terminals = [
    { address: 't5', parent: 't3', status: 'working', state: 'live' },
    { address: 't6', parent: 't5', status: 'idle', state: 'live' },
    {
      address: 't7',
      parent: 't3',
      status: 'blocked',
      state: 'live',
      name: 'w2'
    }
  ];
  state.screen = PERMISSION;
  const view: Record<string, unknown> = {
    width: 2300,
    focus: null,
    scroll: null,
    expanded: new Set(),
    // Folds open, so what is inside them is built too.
    'idle open': true,
    'finished open': true,
    'team t3': true
  };
  // The first build asks for the screens; the next one shows them.
  overview(view);
  await new Promise((done) => setTimeout(done, 10));
  store.activity = { start: now - 5 * HOUR, last: now };
  store.finished = [
    { at: now - HOUR, address: 't3', space: 'a', title: '', took: null }
  ];
  for (const id of [
    'session',
    '1h',
    '3h',
    '6h',
    '9h',
    '12h',
    '24h',
    '7d',
    '30d'
  ])
    for (const kind of ['grid', 'compact']) {
      setShared('steeple.range', id);
      setShared('steeple.view', kind);
      assert.doesNotThrow(() => overview(view), `${id} ${kind}`);
      assert.doesNotThrow(() => inboxPage(view), `inbox ${kind}`);
      assert.doesNotThrow(() => sessionsPage(view), `history ${kind}`);
      // Hovering a moment: the readings and the second line look it up.
      assert.doesNotThrow(() =>
        overview({
          ...view,
          hover: {
            id: 'codex-10080',
            x: 0.5,
            point: { x: 0.5, at: now, value: 10 }
          }
        })
      );
    }
  assert.doesNotThrow(() => statusRow({ width: 1600 }));
  // Asking before closing, and before allowing for good, builds too.
  assert.doesNotThrow(() => inboxPage({ ...view, confirm: 'close idle' }));
  assert.doesNotThrow(() => inboxPage({ ...view, confirm: 'close t8' }));
  // Pointing at an agent in the compact list shows its screen.
  setShared('steeple.view', 'compact');
  assert.doesNotThrow(() => overview({ ...view, pointed: 'other/t2' }));
  state.agents = state.agents.filter(
    (a: { status: string }) => a.status === 'idle'
  );
  assert.doesNotThrow(() => overview(view));
  store.providers.clear();
  state.agents = [];
  state.machines = [];
  state.terminals = [];
  state.agents = [];
});

test('an agent screen: the question at the bottom, or the last words before "worked for"', () => {
  const claude = [
    'Earlier text',
    '  The rounding now happens once per line.',
    '  Added 6 tests; the suite passes.',
    '✻ Worked for 1m 28s · done 5:07 PM',
    '────────────────────────',
    '❯ ',
    '────────────────────────',
    '  ⏵⏵ auto mode on (shift+tab to cycle)'
  ].join('\n');
  assert.deepEqual(screenText(claude, false), [
    'Earlier text',
    'The rounding now happens once per line.',
    'Added 6 tests; the suite passes.'
  ]);
  const asking = [
    '╭──────────────╮',
    '│ Bash command │',
    '│   rm -rf build │',
    '│ Do you want to proceed? │',
    '│ ❯ 1. Yes │',
    '╰──────────────╯'
  ].join('\n');
  assert.deepEqual(screenText(asking, true), [
    'Bash command',
    'rm -rf build',
    'Do you want to proceed?',
    '❯ 1. Yes'
  ]);
});

test('the end of an answer is found whatever the word before "for"', () => {
  const screen = [
    'The checkbox does nothing until it ships.',
    '✻ Sautéed for 3m 43s · done 7:05 PM',
    '5% until auto-compact'
  ].join('\n');
  assert.deepEqual(screenText(screen, false), [
    'The checkbox does nothing until it ships.'
  ]);
});

test('sub-agents count under the agent that started them, and one waiting needs you', () => {
  state.terminals = [
    { address: 't5', parent: 't3', status: 'working', state: 'live' },
    { address: 't6', parent: 't5', status: 'idle', state: 'live' },
    {
      address: 't7',
      parent: 't3',
      status: 'blocked',
      state: 'live',
      name: 'w2'
    },
    { address: 't8', parent: 't3', status: 'done', state: 'finished' }
  ];
  state.spaces = [{ id: 's', machine: null }];
  state.agents = [agent('t3', 'idle', 's'), agent('t4', 'idle', 's')];
  const byMachine = agentsByMachine();
  const groups = inbox(byMachine);
  // Idle itself, but its sub-agent works: the two of them are working.
  assert.equal(groups.working[0].address, 't3');
  // Sub-agents count like any other agent: t3, t4, t5, t6 and t7. t3 waits for t5, so it counts
  // as working, as the inbox lists it.
  assert.deepEqual(counts([...byMachine.values()].flat()), {
    blocked: 1,
    working: 2,
    done: 0,
    idle: 2
  });
  assert.equal(groups.working[0].subs.length, 3);
  assert.equal(subagentText(groups.working[0].subs), '3 sub-agents, 1 working');
  assert.equal(groups.idle.length, 1);
  assert.deepEqual(
    groups.blocked.map((x: { address: string; sub: boolean }) => [
      x.address,
      x.sub
    ]),
    [['t7', true]]
  );
  state.terminals = [];
  state.agents = [];
});

test('the first sentence of the last answer, past tool calls', () => {
  const screen = [
    '❯ fix the build',
    '● Bash(pnpm build)',
    '  ⎿ done',
    '● The build works again. It failed because a type was',
    '  missing.',
    '',
    '  Details follow.',
    '✻ Baked for 2m 3s · done 7:00 PM'
  ].join('\n');
  assert.equal(answerStart(screen), 'The build works again.');
  assert.equal(answerStart('no bullets here'), '');
});

test('a screen that only ticks counts as unchanged', () => {
  assert.equal(
    steadyText('reading files\n✻ Working… (3m 12s · 4.1k tokens)'),
    steadyText('reading files\n✻ Working… (3m 40s · 4.3k tokens)')
  );
  assert.notEqual(steadyText('reading files'), steadyText('writing x.rs'));
});

test('j and k walk the inbox, enter opens', () => {
  const opened: string[] = [];
  const view: Record<string, unknown> = {
    order: ['a', 'b'].map((address) => ({
      address,
      open: () => opened.push(address)
    }))
  };
  const cx = { notify: () => {} };
  inboxKey(view, { key: 'j' }, cx);
  inboxKey(view, { key: 'j' }, cx);
  inboxKey(view, { key: 'j' }, cx);
  assert.equal(view.selected, 'b');
  inboxKey(view, { key: 'k' }, cx);
  inboxKey(view, { key: 'enter' }, cx);
  assert.deepEqual(opened, ['a']);
});

test('a digit answers the selected agent, and only one with a question', () => {
  const picked: number[] = [];
  const view: Record<string, unknown> = {
    order: [
      { address: 'a', open: () => {}, answer: (n: number) => picked.push(n) },
      { address: 'b', open: () => {}, answer: null }
    ],
    selected: 'a'
  };
  const cx = { notify: () => {} };
  assert.ok(inboxKey(view, { key: '2' }, cx));
  assert.deepEqual(picked, [2]);
  view.selected = 'b';
  assert.equal(inboxKey(view, { key: '1' }, cx), false);
});

test('pinned pages stay as tabs in the row above them, and unpin again', async () => {
  const { topBar } = await load('../mods/steeple/bar.js');
  const { pinned, togglePin } = await load('../mods/steeple/stage.js');
  assert.deepEqual(pinned(), []);
  togglePin('inbox');
  togglePin('overview');
  assert.deepEqual(
    pinned().map((p: { id: string }) => p.id),
    ['overview', 'inbox']
  );
  for (const page of ['overview', 'inbox'])
    assert.doesNotThrow(() => topBar(page), page);
  togglePin('inbox');
  assert.deepEqual(
    pinned().map((p: { id: string }) => p.id),
    ['overview']
  );
  togglePin('overview');
});

test('a waiting menu is read as choices, a question or a permission alike', () => {
  const allow = choices(PERMISSION);
  assert.equal(allow.at, 0);
  assert.deepEqual(
    allow.options.map((o: { always: boolean }) => o.always),
    [false, true, false]
  );
  assert.equal(
    allow.options[2].label,
    'No, and tell Claude what to do differently'
  );
  assert.deepEqual(keysFor(allow, 3), ['down', 'down', 'enter']);
  assert.deepEqual(keysFor(allow, 1), ['enter']);

  const question = choices(
    [
      'Earlier: 1. a list the agent wrote',
      '2. its second item',
      '',
      ' Which way?',
      '',
      '   1. Keep it (Recommended)',
      '      Nothing changes.',
      ' ❯ 2. Drop it',
      '      It goes away.',
      '   3. Type something.',
      'Enter to select · ↑/↓ to navigate · Esc to cancel'
    ].join('\n')
  );
  assert.equal(question.at, 1);
  assert.equal(question.options.length, 3);
  assert.ok(question.options[0].recommended);
  assert.ok(question.options[2].typing);
  assert.deepEqual(keysFor(question, 1), ['up', 'enter']);

  // Picking several, or no cursor to count from: the terminal answers those.
  assert.equal(choices('❯ 1. [ ] One\n  2. [ ] Two'), null);
  assert.equal(choices('  1. One\n  2. Two'), null);
  assert.equal(choices('Nothing to choose here.'), null);
});

test('a padded menu stays responsive when Overview and Inbox redraw', async (t) => {
  const padding = ' '.repeat(8192);
  const a = agent('waiting', 'blocked', 's');
  state.agents = [a];
  state.screen = `Proceed?\n❯ 1. Yes${padding}(y) │\n  2. No (esc) │`;
  state.text = [];
  setShared('steeple.view', 'grid');
  t.after(() => {
    state.agents = [];
    state.screen = '';
    state.shared.clear();
    delete state.text;
  });
  const view = { width: 1200, expanded: new Set<string>() };
  inboxPage(view);
  await Promise.resolve();
  // Herdr interrupts prolonged synchronous render work. Use a much looser
  // budget here so this catches repeated quadratic scans even on a busy CI host.
  runInNewContext(
    'redraw()',
    {
      redraw() {
        assert.equal(choices(state.screen).key, 'Proceed?\nYes\nNo');
        for (let i = 0; i < 3; i++) {
          overview(view);
          inboxPage(view);
        }
      }
    },
    { timeout: 500 }
  );
  assert.ok(state.text.includes('Yes'));
  assert.ok(state.text.includes('No'));
});

test('Overview and History share a two-way currency selector', (t) => {
  const view = { width: 1200, expanded: new Set<string>() };
  state.clicks = new Map();
  t.after(() => {
    delete state.text;
    delete state.clicks;
    state.shared.clear();
  });
  for (const [draw, unit] of [
    [overview, 'EUR'],
    [sessionsPage, 'USD']
  ] as const) {
    state.clicks.clear();
    state.text = [];
    draw(view);
    assert.ok(state.text.includes('USD') && state.text.includes('EUR'));
    state.clicks.get('currency-' + unit)();
    assert.equal(state.shared.get('steeple.currency'), unit);
  }
});

test('an answer goes out only while the same menu is on screen', async () => {
  const menu = choices(PERMISSION);
  state.screen = PERMISSION;
  assert.equal(await answer({ address: 't1' }, menu, 1), 'Sent 1.');
  state.screen = PERMISSION.replace('pnpm test', 'rm -rf build');
  assert.match(await answer({ address: 't1' }, menu, 1), /changed/);
  state.screen = '';
});

test('finished agents marked seen read as idle until their next turn', () => {
  state.spaces = [{ id: 'a', machine: null }];
  state.agents = [agent('t1', 'done', 'a'), agent('t2', 'done', 'a')];
  state.terminals = [
    { address: 't1', status: 'done', state: 'live', turn: 4 },
    { address: 't2', status: 'done', state: 'live', turn: 9 }
  ];
  const shown = () =>
    agentsByMachine()
      .get(null)
      .map((a: { status: string }) => a.status)
      .sort();
  markSeen([state.agents[0]]);
  assert.deepEqual(shown(), ['done', 'idle']);
  // Its next turn ends: it shows again.
  state.terminals = [
    { address: 't1', status: 'done', state: 'live', turn: 5 },
    { address: 't2', status: 'done', state: 'live', turn: 9 }
  ];
  assert.equal(shownStatus(state.agents[0]), 'done');
  markSeen(state.agents);
  assert.deepEqual(shown(), ['idle', 'idle']);
  unmarkSeen(state.agents);
  assert.deepEqual(shown(), ['done', 'done']);
  state.agents = [];
  state.terminals = [];
  state.spaces = [];
});

test('a session keeps its stretches of work and its turns for the history', () => {
  const start = now - 10 * HOUR;
  const ended = endedSession(
    {
      start,
      last: start + 6 * HOUR,
      spans: [
        [start, start + 2 * HOUR],
        [start + 3 * HOUR, start + 6 * HOUR]
      ]
    },
    [{ at: start + HOUR }, { at: start + 4 * HOUR }, { at: start + 7 * HOUR }]
  );
  assert.equal(ended.turns, 2);
  assert.equal(ended.end, start + 6 * HOUR);
  store.sessions = [ended];
  store.activity = { start: now - HOUR, last: now - MINUTE };
  const list = sessionList(now);
  assert.equal(list.length, 2);
  assert.ok(list[0].now);
  assert.equal(list[1].start, start);
  assert.doesNotThrow(() => sessionsPage({ width: 900 }));
  store.sessions = [];
});

test('a session begun before its stretches were noted counts as worked until the first one', () => {
  const start = now - 5 * HOUR;
  const fixed = withSpans({
    start,
    last: now,
    spans: [
      [start, start],
      [now - HOUR, now - 40 * MINUTE],
      [now - 10 * MINUTE, now]
    ]
  });
  assert.deepEqual(fixed.spans, [
    [start, now - 40 * MINUTE],
    [now - 10 * MINUTE, now]
  ]);
  assert.deepEqual(withSpans({ start, last: now }).spans, [[start, now]]);
});
