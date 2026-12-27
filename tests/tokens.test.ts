import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { TOKENS } from '../mods/steeple/scripts.js';
import {
  estimate,
  parseTokens,
  rangePeriod,
  sessionPeriod,
  tokenPeriod,
  tokenSummary
} from '../mods/steeple/tokens.js';

const now = new Date(2026, 2, 30, 12).getTime();
const midnight = new Date(2026, 2, 30).getTime();
const iso = (at: number) => new Date(at).toISOString();
const event = (at: number, total: number) => ({
  timestamp: iso(at),
  type: 'event_msg',
  payload: {
    type: 'token_count',
    info: {
      total_token_usage: { total_tokens: total },
      last_token_usage: {
        input_tokens: 10000,
        cached_input_tokens: 8000,
        cache_write_input_tokens: 500,
        output_tokens: 1000,
        reasoning_output_tokens: 600,
        total_tokens: 11000
      }
    }
  }
});
const assistant = (at: number, id: string) => ({
  type: 'assistant',
  timestamp: iso(at),
  requestId: 'private',
  message: {
    id,
    model: 'claude-opus-5-5',
    content: 'private',
    usage: {
      input_tokens: 1000,
      output_tokens: 500,
      cache_read_input_tokens: 10000,
      cache_creation_input_tokens: 5000,
      cache_creation: {
        ephemeral_1h_input_tokens: 3000,
        ephemeral_5m_input_tokens: 2000
      }
    }
  }
});

function scan(
  id: string | ReturnType<typeof tokenPeriod>,
  files: Record<string, unknown[]>
) {
  const home = mkdtempSync(join(tmpdir(), 'steeple-tokens-'));
  const query = typeof id === 'string' ? tokenPeriod(id, now) : id;
  try {
    for (const [dir, values] of Object.entries(files)) {
      mkdirSync(join(home, dir), { recursive: true });
      writeFileSync(
        join(home, dir, 'test data.jsonl'),
        values
          .map((value) =>
            typeof value === 'string' ? value : JSON.stringify(value)
          )
          .join('\n') + '\n'
      );
    }
    const output = execFileSync('sh', ['-c', TOKENS, 'sh', ...query.args], {
      encoding: 'utf8',
      env: { HOME: home, PATH: process.env.PATH }
    });
    assert.doesNotMatch(output, /private/);
    return parseTokens(output, query);
  } finally {
    rmSync(home, { recursive: true });
  }
}

test('Overview uses rolling hours and the exact start of a session', () => {
  const hour = 3600000,
    start = now - 90000;
  const files = {
    '.codex/sessions': [
      event(now - hour - 1, 1000),
      event(now - hour, 2000),
      event(start - 1, 3000),
      event(start, 4000),
      event(now + 1, 5000)
    ]
  };
  const rolling = rangePeriod({ id: '1h', span: hour }, start, now);
  const session = rangePeriod({ id: 'session', span: hour }, start, now);
  assert.equal(scan(rolling, files).days[0]!.codex.tokens, 33000);
  assert.equal(scan(session, files).days[0]!.codex.tokens, 11000);
});

test('two sessions on the same day include both endpoints and skip the gap', () => {
  const hour = 3600000;
  const current = now - hour,
    earlier = now - 8 * hour;
  const query = sessionPeriod(
    [
      { start: current, end: now },
      { start: earlier, end: earlier + hour }
    ],
    now
  );
  const saved = scan(query, {
    '.codex/sessions': [
      { type: 'turn_context', payload: { model: 'gpt-6.3-astra' } },
      event(earlier, 1000),
      event(earlier + hour, 2000),
      event(earlier + hour + 1, 3000),
      event(current - 1, 4000),
      { type: 'turn_context', payload: { model: 'gpt-5.4' } },
      event(current, 5000),
      event(now, 6000)
    ],
    '.claude/projects': [assistant(now, 'a')]
  });
  const device = {
    online: true,
    tokenReports: new Map([[query.id, { ...saved, request: query }]])
  };
  const summary = tokenSummary([device, device], query);
  assert.equal(summary.days[query.rows.get(earlier)]!.all.tokens, 44000);
  assert.equal(summary.days[query.rows.get(current)]!.all.tokens, 77000);
  assert.equal(summary.total.all.tokens, 121000);
  assert.equal(summary.total.models.size, 3);
  assert.equal(summary.total.models.get('codex/gpt-5.4').tokens, 44000);
  assert.equal(
    summary.total.models.get('claude/claude-opus-5-5').tokens,
    33000
  );
  const moved = sessionPeriod(
    [
      { start: current, end: now },
      { start: earlier, end: earlier + hour + 1 }
    ],
    now
  );
  assert.equal(tokenSummary([device], moved).included, 0);
});

test('EUR uses USD per euro and keeps incomplete prices visible', () => {
  const part = { tokens: 100, usd: 10.711, unpriced: 0 };
  assert.equal(estimate(part), '$10.71');
  assert.equal(estimate(part, 'EUR'), '€10.00');
  assert.equal(estimate({ ...part, unpriced: 10 }, 'EUR'), '€10.00*');
  assert.equal(estimate({ ...part, unpriced: 100 }, 'EUR'), '–');
});

test('Codex counts each response once, including cache and reasoning subsets', () => {
  const rows = [
    { type: 'session_meta', payload: { id: 'private' } },
    { type: 'turn_context', payload: { model: 'gpt-6.3-astra' } },
    event(midnight - 20, 11000),
    event(midnight, 11000),
    event(midnight + 1, 22000),
    event(midnight + 2, 33000),
    event(now + 1, 44000),
    '{"type":"event_msg","payload":{"type":"token_count"'
  ];
  const result = scan('7d', {
    '.codex/sessions': rows,
    '.codex/archived_sessions': rows
  });
  const { codex } = result.days[0]!;
  assert.equal(codex.tokens, 22000);
  assert.equal(
    codex.usd,
    (2 * (1500 * 8 + 8000 * 0.4 + 500 * 10 + 1000 * 40)) / 1e6
  );
  assert.equal(result.days[1]!.codex.tokens, 11000);
});

test('Claude repeated blocks across midnight count once and 1h writes have their own price', () => {
  const records = {
    '.claude/projects/subagents': [
      assistant(midnight - 1, 'a'),
      assistant(midnight, 'a'),
      assistant(midnight + 1, 'b'),
      assistant(midnight + 2, 'b')
    ]
  };
  for (const id of ['today', 'yesterday']) {
    const { claude } = scan(id, records).days[0]!;
    assert.equal(claude.tokens, 16500);
    assert.equal(
      claude.usd,
      (1000 * 4 + 500 * 20 + 10000 * 0.2 + 3000 * 8 + 2000 * 5) / 1e6
    );
  }
});

test('binary fragments, unknown prices and interrupted scans do not fabricate dollar values', () => {
  const result = scan('today', {
    '.codex/sessions': [
      { type: 'turn_context', payload: { model: 'private' } },
      event(now, 11000)
    ],
    '.claude/projects': ['\0', assistant(now, 'a')]
  });
  assert.equal(result.days[0]!.claude.tokens, 16500);
  const c = result.days[0]!.codex;
  assert.equal(c.unpriced, 11000);
  assert.equal(estimate(c), '–');
  const query = tokenPeriod('today', now);
  assert.throws(() => parseTokens('codex\n', query));
  assert.throws(() =>
    parseTokens('codex\n0 codex unknown 0 -1 0 0 0 0\ndone', query)
  );
});

test('price tiers are determined per request before summing', () => {
  const long = event(now, 301000);
  long.payload.info.last_token_usage.input_tokens = 300000;
  const { codex } = scan('today', {
    '.codex/sessions': [
      { type: 'turn_context', payload: { model: 'gpt-6.2-sol' } },
      long
    ]
  }).days[0]!;
  assert.equal(
    codex.usd,
    (291500 * 4 + 8000 * 0.2 + 500 * 5 + 1000 * 15) / 1e6
  );
});

test('summaries separate subscriptions, include matching cached snapshots and exclude other days', () => {
  const query = tokenPeriod('today', now);
  const machine = (data: string, request = query, online = true) => ({
    online,
    tokenReports: new Map([
      ['today', { request, ...parseTokens(data + '\ndone', request) }]
    ])
  });
  const a = machine('codex\n0 codex unknown 0 1000 0 0 0 0');
  const b = machine(
    'claude\n0 claude claude-opus-5-5 0 1000000 0 0 0 0',
    query,
    false
  );
  const c = machine(
    'codex\n0 codex unknown 0 1000 0 0 0 0',
    tokenPeriod('today', midnight - 1),
    false
  );
  const summary = tokenSummary([a, b, c], query);
  assert.equal(summary.total.all.tokens, 1001000);
  assert.equal(summary.total.codex.tokens, 1000);
  assert.equal(summary.total.claude.tokens, 1000000);
  assert.equal(estimate(summary.total.all), '$4.00*');
  assert.equal(summary.included, 2);
  assert.equal(summary.cached, 1);
});

test('day boundaries follow the desktop calendar across DST', () => {
  const before = process.env.TZ;
  try {
    process.env.TZ = 'Europe/Berlin';
    const { starts } = tokenPeriod('7d', new Date(2026, 2, 30, 12).getTime());
    assert.equal(starts[0]! - starts[1]!, 23 * 3600000);
    const autumn = tokenPeriod('7d', new Date(2026, 9, 26, 12).getTime());
    assert.equal(autumn.starts[0]! - autumn.starts[1]!, 25 * 3600000);
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
});
