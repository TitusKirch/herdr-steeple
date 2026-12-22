import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  amount,
  creditState,
  history,
  sessionUsage,
  usedIn,
  parseLimits,
  windows,
  zoom
} from '../mods/steeple/limits.js';
import {
  RANGES,
  addReading,
  bucket,
  bytes,
  cpuBetween,
  parseHistory,
  parseSample,
  withLive
} from '../mods/steeple/metrics.js';
import * as scripts from '../mods/steeple/scripts.js';
import { until } from '../mods/steeple/time.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const now = Date.UTC(2026, 0, 15, 12);
const range = (id: string) => RANGES.find((r) => r.id === id)!;

function inHome(run: (home: string) => void) {
  const home = mkdtempSync(join(tmpdir(), 'steeple-'));
  try {
    run(home);
  } finally {
    rmSync(home, { recursive: true });
  }
}
const sh = (home: string, script: string, args: string[] = [], input = '') =>
  execFileSync('sh', ['-c', script, 'sh', ...args], {
    input,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: home }
  });

test('a sample gives CPU between two readings, RAM and disk', () => {
  const text = (busy: number, idle: number) =>
    `cpu  ${busy} 0 0 ${idle} 0 0 0 0 0 0\nmem 1000 250\ndisk 300 100\n`;
  const before = parseSample(text(100, 900));
  const after = parseSample(text(130, 970));
  assert.equal(Math.round(cpuBetween(before, after)!), 30);
  assert.equal(after!.ram, 75);
  assert.equal(after!.disk, 75);
  assert.equal(cpuBetween(null, after), null);
  assert.equal(cpuBetween(after, before), null, 'counters restart on a reboot');
  assert.equal(parseSample('unsupported\n'), null);
});

test('the last hour keeps one averaged point per minute', () => {
  let hour: number[][] = [];
  for (let s = 0; s < 2 * 60 * 60; s += 15)
    hour = addReading(hour, now + s * 1000, s % 30 ? 20 : 40, 50);
  assert.ok(hour.length <= 62);
  assert.equal(Math.round(hour[5][1]), 30);
});

test('a graph bridges a late reading but not a real gap', () => {
  const rows = [58, 57, 55, 40, 39].map((ago) => [now - ago * MINUTE, 10, 10]);
  const values = bucket(rows, 1, range('1h'), now).map(
    (p: { value: number | null }) => p.value
  );
  assert.equal(values.filter((v: number | null) => v !== null).length, 6);
});

test('history without a recorder is empty', () => {
  assert.deepEqual(parseHistory('missing\n', 1000), {
    recording: false,
    rows: []
  });
  const { recording, rows } = parseHistory(
    'installed\nrecording\n1000 12.5 250\n1600 - 500\n',
    1000
  );
  assert.equal(recording, true);
  assert.deepEqual(rows, [
    [1_000_000, 12.5, 75],
    [1_600_000, null, 50]
  ]);
});

test('a window that fills too fast runs out before its reset', () => {
  const reset = now + 4 * DAY;
  const at = (ago: number, used: number) => ({
    at: now - ago,
    minutes: 10080,
    used,
    reset
  });
  const [week] = windows([at(3 * DAY, 1), at(DAY, 30), at(HOUR, 60)], now);
  assert.equal(week.used, 60);
  assert.equal(Math.round(week.projected!), 140);
  assert.equal(week.empty, now - 3 * DAY + (3 * DAY * 100) / 60);

  const [calm] = windows([at(3 * DAY, 1), at(HOUR, 20)], now);
  assert.equal(calm.empty, null);
});

test('old numbers from a parallel session never lower the curve', () => {
  const reset = now + 2 * HOUR;
  const readings = [50, 20, 55].map((used, i) => ({
    at: now - (3 - i) * MINUTE,
    minutes: 300,
    used,
    reset
  }));
  const [w] = windows(readings, now);
  const used = w.points.map((p: { used: number }) => p.used);
  assert.deepEqual(
    used,
    used.toSorted((a: number, b: number) => a - b)
  );
});

test('a second copy of the same low reading cannot confirm an early reset', () => {
  const reset = now + 3 * DAY;
  const at = (ago: number, used: number) => ({
    at: now - ago * MINUTE,
    minutes: 10080,
    used,
    reset
  });
  const rows = [at(90, 72), at(15, 0), at(10, 40)];
  for (const data of [rows, [...rows, rows[1]], [rows[1], ...rows]]) {
    const [week] = windows(data, now);
    assert.equal(week.used, 72);
    assert.equal(zoom(week, HOUR, now)!.added, 0);
    assert.equal(history(data, 10080, now - HOUR, now).length, 1);
  }
});

test('a recording that began late leaves the time before open', () => {
  const [w] = windows(
    [{ at: now, minutes: 10080, used: 84, reset: now + 2 * DAY }],
    now
  );
  assert.equal(w.late, true);
  assert.deepEqual(w.points, [{ at: now, used: 84 }]);
});

test('a clock ahead on one machine cannot start the next week or spend credits yet', () => {
  const later = now + 20 * MINUTE;
  const rows = [
    { at: now - HOUR, minutes: 10080, used: 72, reset: now + 3 * DAY },
    { at: later, minutes: 10080, used: 0, reset: later + 7 * DAY }
  ];
  const balances = [
    { at: now - HOUR, balance: 5 },
    { at: later, balance: 0 }
  ];
  assert.equal(windows(rows, now)[0].used, 72);
  assert.equal(creditState(balances, now)!.balance, 5);
  assert.equal(creditState([balances[1]], now), null);
  assert.equal(windows(rows, later)[0].used, 0);
  assert.equal(creditState(balances, later)!.balance, 0);
});

test('simultaneous reports use the same remaining balance in either connection order', () => {
  const before = { at: now - HOUR, balance: 25 };
  for (const amounts of [
    [2, 0],
    [0, 2]
  ]) {
    const readings = [
      before,
      ...amounts.map((balance) => ({ at: now, balance }))
    ];
    const state = creditState(readings, now)!;
    assert.equal(state.balance, 0);
    assert.equal(state.usedSince(before.at), 25);
    assert.equal(state.readings.length, 2);
  }
});

test('a closer look shows what was used in that time', () => {
  const at = (ago: number, used: number) => ({
    at: now - ago,
    minutes: 10080,
    used,
    reset: now + 4 * DAY
  });
  const readings = [at(3 * DAY, 1), at(DAY, 30), at(30 * MINUTE, 36)];
  const [w] = windows(readings, now);
  const near = zoom(w, HOUR, now)!;
  assert.equal(near.base, 30);
  assert.equal(near.added, 6);
  assert.deepEqual(near.points[0], { at: now - HOUR, used: 30 });
  assert.deepEqual(near.points.at(-1), { at: now, used: 36 });
  assert.equal(zoom(w, 7 * DAY, now), null);

  const [late] = windows([at(10 * MINUTE, 84)], now);
  assert.equal(zoom(late, HOUR, now)!.known, now - 10 * MINUTE);
  assert.equal(zoom(late, HOUR, now)!.added, 0);
});

test('the last hour keeps the previous week and counts usage on both sides of a reset', () => {
  const reset = now - 2 * MINUTE;
  const reading = (at: number, used: number, end: number) => ({
    at,
    minutes: 10080,
    used,
    reset: end
  });
  const [week] = windows(
    [
      reading(now - 2 * HOUR, 90, reset),
      reading(now - 20 * MINUTE, 100, reset),
      reading(reset, 0, reset + 7 * DAY),
      reading(now - MINUTE, 2, reset + 7 * DAY)
    ],
    now
  );
  const near = zoom(week, HOUR, now)!;
  assert.equal(near.from, now - HOUR);
  assert.deepEqual(near.points[0], { at: now - HOUR, used: 90 });
  assert.deepEqual(
    near.points.filter((p: { at: number }) => p.at === reset),
    [
      { at: reset, used: 100 },
      { at: reset, used: 0 }
    ]
  );
  assert.deepEqual(near.points.at(-1), { at: now, used: 2 });
  assert.equal(near.added, 12);
  assert.equal(week.used, 2);
});

test('a new week can start before its first reading and before the old reset was due', () => {
  const start = now - 3 * MINUTE;
  const readings = [
    { at: now - 2 * DAY, minutes: 10080, used: 40, reset: now + DAY },
    { at: now - MINUTE, minutes: 10080, used: 0, reset: start + 7 * DAY }
  ];
  const [week] = windows(readings, now);
  const near = zoom(week, HOUR, now)!;
  assert.deepEqual(near.points, [
    { at: now - HOUR, used: 40 },
    { at: start, used: 40 },
    { at: start, used: 0 },
    { at: now, used: 0 }
  ]);
  assert.equal(near.added, 0);
});

test('a late report from an old window cannot add usage after a reset', () => {
  const start = now - 20 * MINUTE;
  for (const reset of [start, now + DAY]) {
    const readings = [
      { at: now - 2 * HOUR, minutes: 10080, used: 45, reset },
      { at: start, minutes: 10080, used: 0, reset: start + 7 * DAY },
      { at: now - 10 * MINUTE, minutes: 10080, used: 100, reset }
    ];
    const [week] = windows(readings, now);
    const near = zoom(week, HOUR, now)!;
    assert.equal(near.added, 0);
    assert.equal(near.exhausted, 0);
    assert.equal(usedIn(readings, 10080, now - HOUR, now), 0);
  }
});

test('a late first reading leaves the missing history blank and starts the usage note there', () => {
  const [week] = windows(
    [30, 35].map((used, i) => ({
      at: now - (10 - i) * MINUTE,
      minutes: 10080,
      used,
      reset: now - 20 * MINUTE + 7 * DAY
    })),
    now
  );
  const near = zoom(week, HOUR, now)!;
  assert.equal(near.from, now - HOUR);
  assert.deepEqual(near.points[0], { at: now - 10 * MINUTE, used: 30 });
  assert.equal(near.added, 5);
});

test('a window past its reset starts again at zero, an old one is gone', () => {
  const reading = (reset: number) => [
    { at: reset - HOUR, minutes: 300, used: 80, reset }
  ];
  const [over] = windows(reading(now - HOUR), now);
  assert.equal(over.over, true);
  assert.equal(over.used, 0);
  const near = zoom(over, 3 * HOUR, now)!;
  assert.deepEqual(near.points.slice(-3), [
    { at: now - HOUR, used: 80 },
    { at: now - HOUR, used: 0 },
    { at: now, used: 0 }
  ]);
  assert.equal(zoom(over, HOUR, now), null);
  assert.deepEqual(windows(reading(now - 3 * DAY), now), []);
});

test('Codex sessions are read without any window being assumed', () =>
  inHome((home) => {
    assert.equal(sh(home, scripts.CODEX, ['60']), '');
    const dir = join(home, '.codex/sessions/2026');
    mkdirSync(dir, { recursive: true });
    const line = (time: string, used: number, secondary: unknown = null) =>
      JSON.stringify({
        timestamp: `2026-01-15T${time}:00.000Z`,
        type: 'event_msg',
        payload: {
          type: 'token_count',
          rate_limits: {
            limit_id: 'codex',
            limit_name: null,
            primary: {
              used_percent: used,
              window_minutes: 10080,
              resets_at: 1769000000
            },
            secondary
          }
        }
      });
    writeFileSync(
      join(dir, 'a.jsonl'),
      [line('10:00', 4), line('11:00', 9), '{"type":"other"}'].join('\n')
    );
    writeFileSync(
      join(dir, 'b.jsonl'),
      [
        line('10:30', 4),
        line('11:30', 10, {
          used_percent: 2,
          window_minutes: 300,
          resets_at: 1768480000
        })
      ].join('\n')
    );
    const { present, readings } = parseLimits(sh(home, scripts.CODEX, ['60']));
    assert.equal(present, true);
    assert.deepEqual(
      readings.map((r: { minutes: number; used: number }) => [
        r.minutes,
        r.used
      ]),
      [
        [10080, 4],
        [10080, 9],
        [10080, 10],
        [300, 2]
      ]
    );
  }));

test('the Claude recorder notes limits and keeps the old status line', () =>
  inHome((home) => {
    const settings = join(home, '.claude/settings.json');
    mkdirSync(join(home, '.claude'));
    writeFileSync(settings, '{"model":"opus"}');
    sh(home, scripts.SETUP_CLAUDE, [
      scripts.CLAUDE_STATUSLINE,
      '{"new":true}\n',
      'echo mine',
      'new'
    ]);
    assert.equal(readFileSync(settings, 'utf8'), '{"new":true}\n');
    assert.equal(
      readFileSync(`${settings}.before-steeple`, 'utf8'),
      '{"model":"opus"}'
    );

    const line = (rate_limits?: unknown) =>
      sh(
        home,
        'sh ~/.local/share/steeple/claude-statusline.sh',
        [],
        JSON.stringify(
          { context_window: { used_percentage: 99 }, rate_limits },
          null,
          2
        )
      );
    const reset = Math.floor(Date.now() / 1000) + 9000;
    const week = { used_percentage: 41.2, resets_at: reset + 99000 };
    assert.equal(line(), 'mine\n');
    for (const used of [0, 23.5, 23.5, 24])
      line({
        five_hour: { used_percentage: used, resets_at: reset },
        seven_day: week
      });
    line({ seven_day: { ...week, used_percentage: 42 } });

    const { recording, readings } = parseLimits(sh(home, scripts.CLAUDE));
    assert.equal(recording, true);
    assert.deepEqual(
      readings.map((r: { minutes: number; used: number }) => [
        r.minutes,
        r.used
      ]),
      [
        [300, 0],
        [10080, 41.2],
        [300, 23.5],
        [300, 24],
        [10080, 42]
      ]
    );
  }));

test('sizes read like people say them', () => {
  assert.equal(bytes(761 * 1024 ** 3), '761 GB');
  assert.equal(bytes(1.5 * 1024 ** 4), '1.5 TB');
});

test('both mods switch views the same way', () => {
  const stage = (mod: string) =>
    readFileSync(new URL(`../mods/${mod}/stage.js`, import.meta.url), 'utf8');
  assert.equal(stage('steeple'), stage('steeple-side'));
  assert.equal(stage('steeple'), stage('steeple-tabs'));
});

test('own readings fill in where the recorder has none yet', () => {
  const hour = Array.from({ length: 60 }, (_, i) => [
    now - (60 - i) * MINUTE,
    20,
    50,
    1
  ]);
  const fresh = withLive([], hour);
  assert.ok(fresh.length >= 6 && fresh.length <= 7);
  assert.deepEqual(fresh[0].slice(1), [20, 50]);

  const history = [now - 2 * HOUR, now - 5 * MINUTE].map((at) => [at, 80, 80]);
  const both = withLive(history, hour);
  assert.deepEqual(both.slice(0, 2), history);
  assert.equal(both.length, 3);
});

test('Codex credits are read, lowest of ten minutes kept, and their pace worked out', () =>
  inHome((home) => {
    const dir = join(home, '.codex/sessions/2026');
    mkdirSync(dir, { recursive: true });
    const line = (time: string, balance: string) =>
      `{"timestamp":"2026-01-15T${time}.000Z","type":"event_msg","payload":{"type":"token_count","rate_limits":{"limit_id":"codex","limit_name":null,"primary":{"used_percent":100.0,"window_minutes":10080,"resets_at":1769000000},"secondary":null,"credits":{"has_credits":true,"unlimited":false,"balance":"${balance}"},"plan_type":"pro"}}}`;
    writeFileSync(
      join(dir, 'a.jsonl'),
      [
        line('10:00:00', '1000.5'),
        line('10:04:00', '990'),
        line('10:05:00', '995'),
        line('12:00:00', '800')
      ].join('\n')
    );
    const { readings, credits } = parseLimits(
      sh(home, scripts.CODEX, ['600000'])
    );
    assert.equal(readings.length, 1);
    assert.deepEqual(
      credits.map((c: { balance: number }) => c.balance),
      [990, 800]
    );
    const now = Date.parse('2026-01-15T12:00:00Z');
    const state = creditState(credits, now)!;
    assert.equal(state.balance, 800);
    // 190 from 10:04, the lowest of its ten minutes, to 12:00: 2,359 a day, gone in about 8 hours.
    assert.equal(Math.round(state.perDay), 2359);
    assert.equal(Math.round((state.gone! - now) / HOUR), 8);
    assert.equal(state.spentSince(now - 3 * HOUR), true);
    assert.equal(state.spentSince(now), false);
    assert.equal(creditState([], now), null);
  }));

test('a zero balance replaces the last credit even when Codex reports no credits', () =>
  inHome((home) => {
    const dir = join(home, '.codex/sessions');
    mkdirSync(dir, { recursive: true });
    const line = (at: number, balance: string) =>
      JSON.stringify({
        timestamp: new Date(at).toISOString(),
        payload: {
          rate_limits: {
            limit_id: 'codex',
            primary: null,
            secondary: null,
            credits: { has_credits: balance !== '0', unlimited: false, balance }
          }
        }
      });
    writeFileSync(
      join(dir, 'a.jsonl'),
      [line(now - HOUR, '1'), line(now, '0')].join('\n')
    );
    const { credits } = parseLimits(sh(home, scripts.CODEX, ['60']));
    const state = creditState(credits, now)!;
    assert.equal(state.balance, 0);
    assert.equal(state.usedSince(now - HOUR), 1);
  }));

test('amounts stay short', () => {
  assert.deepEqual([9954.17, 17943, 61371.8, 120000].map(amount), [
    '9,954',
    '17.9k',
    '61.4k',
    '120k'
  ]);
});

test('the past of a window: each run, cut short where an early reset began the next', () => {
  const week = 7 * DAY,
    reading = (at: number, used: number, reset: number) => ({
      at,
      minutes: 10080,
      used,
      reset
    });
  const a = now - 20 * DAY,
    b = now - 3 * DAY;
  const runs = history(
    [
      reading(a + HOUR, 10, a + week),
      reading(a + 2 * DAY, 100, a + week),
      // Reset early, two days into the next week of the first.
      reading(b, 0, b + week),
      reading(b + DAY, 30, b + week),
      reading(now - 40 * DAY, 50, now - 33 * DAY)
    ],
    10080,
    now - 30 * DAY,
    now
  );
  assert.deepEqual(
    runs.map((r) => [r.start, r.end]),
    [
      [a, a + week],
      [b, b + week]
    ]
  );
  const early = history(
    [reading(a, 0, a + week), reading(a + DAY, 5, a + DAY + week)],
    10080,
    now - 30 * DAY,
    now
  );
  assert.equal(early[0].end, a + DAY);
  assert.equal(early[1].start, a + DAY);
});

test('a limit reset early, with the same reset time, starts again from there', () => {
  const reset = now + 2 * DAY;
  const at = (ago: number, used: number) => ({
    at: now - ago,
    minutes: 10080,
    used,
    reset
  });
  const [week] = windows(
    [
      at(4 * DAY, 40),
      at(3 * HOUR, 99),
      at(2 * HOUR, 0),
      // An idle session redrawing what it saw before the reset.
      at(110 * MINUTE, 99),
      at(100 * MINUTE, 1),
      at(HOUR, 3),
      // An older number from a parallel session.
      at(50 * MINUTE, 2)
    ],
    now
  );
  assert.equal(week.used, 3);
  assert.equal(week.empty, null);
  // A lone low number, not yet confirmed, is no reset.
  const [still] = windows([at(DAY, 80), at(HOUR, 1)], now);
  assert.equal(still.used, 80);
});

test('what a session used, across an early reset', () => {
  const at = (ago: number, used: number, reset: number) => ({
    at: now - ago,
    minutes: 10080,
    used,
    reset
  });
  const reset = now + 2 * DAY;
  const readings = [
    at(10 * HOUR, 40, reset),
    at(6 * HOUR, 50, reset),
    at(4 * HOUR, 70, reset),
    at(3 * HOUR, 0, reset),
    at(2 * HOUR, 1, reset),
    at(HOUR, 12, reset)
  ];
  // From 50 to 70 before the reset, then 0 to 12 after it.
  assert.equal(usedIn(readings, 10080, now - 5 * HOUR, now), 32);
});

test('shared history keeps session boundaries across resets and credit top-ups', () => {
  const ago = (hours: number) => now - hours * HOUR;
  const reports = [
    [6, 40, 100],
    [5, 50, 90],
    [4, 70, 85],
    [3, 0, 85],
    [2, 1, 84],
    [1, 12, 95],
    [0, 14, 89],
    [-1, 30, 75]
  ].reverse();
  const readings = reports.map(([hours, used]) => ({
    at: ago(hours),
    minutes: 10080,
    reset: now + 2 * DAY,
    used
  }));
  const credits = reports.map(([hours, , balance]) => ({
    at: ago(hours),
    balance
  }));
  const providers = [
    {
      windows: windows(readings, now),
      credits: creditState(credits, now)
    }
  ];
  const amounts = (start: number, end: number) => {
    const [{ used, spent }] = sessionUsage(providers, ago(start), ago(end));
    return [used, spent];
  };
  assert.deepEqual(amounts(5, 4), [20, 5]);
  assert.deepEqual(amounts(5, 2), [21, 6]);
  assert.deepEqual(amounts(2, 1), [11, 0]);
  assert.deepEqual(amounts(1, 0), [2, 6]);
  assert.deepEqual(amounts(4, 4), [0, 0]);
});

test('a reset time names its day once it is not today', () => {
  const now = new Date(2026, 11, 17, 22, 0).getTime();
  const at = (d: number, h: number) => new Date(2026, 11, d, h, 0).getTime();
  assert.equal(until(at(17, 23), now), '23:00');
  assert.equal(until(at(18, 9), now), 'tomorrow 09:00');
  assert.equal(until(at(22, 0), now), 'Tue 00:00');
  assert.equal(until(at(30, 9), now), '30 Dec 09:00');
});
