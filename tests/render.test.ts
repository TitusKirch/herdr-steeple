import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';

// Built with stand-ins for Herdr: this finds code that throws while a view is built, not looks.
register('./stubs/hooks.mjs', import.meta.url);
const load = (path: string) => import(path);
const { inboxPage, overview } = await load('../mods/steeple/overview.js');
const { inboxKey } = await load('../mods/steeple/inbox.js');
const { statusRow } = await load('../mods/steeple/status.js');
const { store } = await load('../mods/steeple/store.js');
const { setShared, state } = await load('herdr');
const {
  agentsByMachine,
  answerStart,
  counts,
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
    agent('t4', 'idle', 'b')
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
  state.screen =
    'Bash command\n  rm -rf build\n\nDo you want to proceed?\n❯ 1. Yes  2. No\n────\n';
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
  // Sub-agents count like any other agent: t3, t4, t5, t6 and t7.
  assert.deepEqual(counts([...byMachine.values()].flat()), {
    blocked: 1,
    working: 1,
    done: 0,
    idle: 3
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
