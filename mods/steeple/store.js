import {
  agents,
  checking,
  exec,
  focused,
  machines,
  panes,
  shared,
  terminals,
  window
} from 'herdr';
import { CLAUDE, CODEX, HISTORY, SAMPLE, TOKENS } from './scripts.js';
import {
  parseTokens,
  rangePeriod,
  sessionPeriod,
  tokenPeriod,
  tokenSummary
} from './tokens.js';
import { shownPage } from './stage.js';
import {
  addReading,
  cpuBetween,
  parseHistory,
  parseSample,
  RANGES,
  sessionRange,
  withLive
} from './metrics.js';
import { creditState, parseLimits, windows } from './limits.js';
import { choices, keysFor, screenPreview, steadyText } from './data.js';
import { DAY, HOUR, MINUTE } from './time.js';

// What was read so far. All copies of this mod share this module: the status row collects,
// Overview only reads. `version` goes up on every change, so copies know when to redraw.
export const store = {
  version: 0,
  machines: new Map(),
  providers: new Map(),
  // When the person's current session began and when they last did something.
  activity: { start: null, last: null },
  // Agents' turns that ended: { at, address, space, title, took }.
  finished: [],
  // Sessions that ended, newest last: { start, end, turns, spans: [[from, to]] }.
  sessions: []
};

// A pause this long ends a session: the next thing the person does starts a new one.
export const PAUSE = 4 * HOUR;
const FINISHED_KEPT = 2 * DAY;
const SESSIONS_KEPT = 30 * DAY;
// Steps this close together are one stretch of work; a longer gap shows as a break.
const BREAK = 20 * MINUTE;

/**
 * A session's stretches of work. One begun before Steeple noted them counts as worked through
 * until the first noted one: nothing says otherwise.
 */
export function withSpans(activity) {
  const { start, last } = activity;
  const spans = (activity.spans ??= [[start, last ?? start]]);
  if (spans.length > 1 && spans[0][0] === start && spans[0][1] === start)
    spans.splice(0, 2, [start, spans[1][1]]);
  return activity;
}

/** A session as the history keeps it, once it ended with its last step. */
export function endedSession({ start, last, spans }, finished) {
  return {
    start,
    end: last,
    turns: finished.filter((x) => x.at >= start && x.at <= last).length,
    spans: spans?.length ? spans : [[start, last]]
  };
}

/** The sessions for the history, newest first, the one going on now included (`now: true`). */
export function sessionList(now) {
  const { start, last, spans } = store.activity;
  const current = start
    ? [
        {
          ...endedSession({ start, last: now, spans }, store.finished),
          end: now,
          spans: (spans?.length ? spans : [[start, last ?? now]]).map(
            ([a, b], i, all) => [
              a,
              i === all.length - 1 && now - b <= BREAK ? now : b
            ]
          ),
          now: true
        }
      ]
    : [];
  return [...current, ...[...store.sessions].reverse()];
}

/** When the current session began: the person's first step after their last long pause. */
export const sessionStart = () => store.activity.start;

const SAMPLE_EVERY = 15_000,
  HIDDEN_EVERY = 60_000,
  HISTORY_EVERY = 10 * MINUTE,
  LIMITS_EVERY = MINUTE,
  SOON = 10_000;
// The longest range: 30 days, and a day more for the window that ran into it.
const READING_KEPT = 31 * DAY;
export const machineName = (name) => name ?? 'This computer';

function entry(name) {
  if (!store.machines.has(name))
    store.machines.set(name, {
      hour: [],
      history: null,
      seen: null,
      now: null,
      before: null,
      unsupported: false
    });
  return store.machines.get(name);
}

export const PROVIDERS = [
  { id: 'claude', name: 'Claude', icon: 'icons/claude.svg', app: 'claude' },
  { id: 'codex', name: 'Codex', icon: 'icons/codex.svg', app: 'codex' }
];

// The graphs' rows for more than an hour. Null: nothing records there.
function longRows(e) {
  if (!e.history || (!e.history.rows.length && !e.history.recording))
    return null;
  if (e.long?.hour !== e.hour || e.long.history !== e.history)
    e.long = {
      hour: e.hour,
      history: e.history,
      rows: withLive(e.history.rows, e.hour)
    };
  return e.long.rows;
}

/** Every machine Herdr knows, this computer first, with what Steeple read there. */
export function machineList() {
  return machines().map((m) => ({
    name: m.name,
    label: machineName(m.name),
    loading: m.layout === 'loading',
    online: m.name === null || m.layout === 'ready',
    ...entry(m.name),
    long: longRows(entry(m.name))
  }));
}

function currentUsage(found, now) {
  const minute = Math.floor(now / MINUTE);
  if (
    found.drawn?.minute !== minute ||
    found.drawn.readings !== found.readings ||
    found.drawn.balances !== found.credits
  ) {
    found.drawn = {
      minute,
      readings: found.readings,
      balances: found.credits,
      windows: windows(found.readings, now),
      credits: creditState(found.credits, now)
    };
  }
  return found.drawn;
}

/** Subscriptions in use on any machine, each with its current windows, shortest first. */
export function providerList(now) {
  const running = new Map(agents().map((a) => [a.program?.key, a.program]));
  return PROVIDERS.flatMap((p) => {
    const found = store.providers.get(p.id);
    if (!found?.on.size) return [];
    const program = [...running].find(([key]) => key?.startsWith(p.app))?.[1];
    const usage = currentUsage(found, now);
    return [
      {
        ...p,
        program,
        recording: found.recording,
        on: [...found.on],
        windows: usage.windows,
        readings: found.readings,
        credits: usage.credits
      }
    ];
  });
}

const mark = (set, name, on) => (on ? set.add(name) : set.delete(name));
const changed = () => {
  store.version += 1;
};

// Each request gets a fresh snapshot. Never add a rescan to the last one.
// The status row owns the work even if the Overview tab closes mid-scan.
export function requestTokens(id, now = Date.now()) {
  store.tokenQuery = id ? tokenPeriod(id, now) : null;
  changed();
}

// The collector and Overview must agree even before a range has been picked.
export function overviewRange(list, providers, now) {
  const history = list.some((m) => m.long?.length);
  const ranged = history || providers.some((p) => p.windows.length);
  const ranges = sessionStart()
    ? [sessionRange(sessionStart(), now), ...RANGES]
    : RANGES;
  const chosen = ranged && shared('steeple.range');
  const range =
    ranges.find((r) => r.id === chosen) ??
    ranges.find((r) => r.id === (history ? '7d' : '1h'));
  return { ranges, ranged, range };
}

export function requestHistory(now = Date.now()) {
  const list = sessionList(now);
  store.historyQuery = list.length ? sessionPeriod(list, now) : null;
  changed();
}

function tokenRequests(page, now) {
  // The palette can open Overview in a regular mod tab outside the dashboard stack.
  if (!page && panes().some((p) => p.focused && p.mod === 'steeple'))
    page = 'overview';
  if (page === 'sessions') {
    const query = store.historyQuery;
    if (
      !query ||
      now - query.at >= HISTORY_EVERY ||
      !query.rows.has(sessionStart())
    )
      requestHistory(now);
    return [store.historyQuery];
  }
  if (page === 'overview') {
    const providers = providerList(now);
    const { range } = overviewRange(machineList(), providers, now);
    const query = store.rangeQuery;
    if (
      providers.length &&
      (!query ||
        query.id !== 'range-' + range.id ||
        (range.id === 'session' && query.starts[0] !== sessionStart()) ||
        now - query.at >= HISTORY_EVERY)
    ) {
      store.rangeQuery = rangePeriod(range, sessionStart(), now);
      changed();
    }
    const days = store.tokenQuery;
    if (
      days &&
      (new Date(days.at).toDateString() !== new Date(now).toDateString() ||
        (days.id === 'today' && now - days.at >= HISTORY_EVERY))
    )
      requestTokens(days.id, now);
    return [providers.length ? store.rangeQuery : null, store.tokenQuery];
  }
  return [];
}

// A pointer moving over the graph should never merge a month of reports.
export function tokenSnapshot(view, key, list, query) {
  if (!query) return null;
  const online = JSON.stringify(list.map((m) => [m.name, m.online]));
  const cached = view[key];
  if (
    cached?.query !== query ||
    cached.version !== store.version ||
    cached.online !== online
  )
    view[key] = {
      query,
      version: store.version,
      online,
      summary: tokenSummary(list, query)
    };
  return view[key].summary;
}

// What agents show, read with hc: { key, preview } by address. The key changes with the agent's
// state, so a new question or answer is read again.
const screens = new Map();
const READ_SCREEN = 'PATH="$HOME/.local/bin:$PATH" hc read --lines "$2" "$1"';

/** Parse once when hc returns. Redrawing never has to scan the terminal text. */
export function screen(a, lines = 0) {
  const key = `${a.status} ${a.since} ${a.turn ?? ''} ${lines}`;
  const had = screens.get(a.address);
  if (had?.key === key) return had.preview;
  const entry = { key, preview: null };
  screens.set(a.address, entry);
  const received = (text) => {
    if (screens.get(a.address) !== entry) return;
    entry.preview = screenPreview(text, lines > 0);
    changed();
  };
  exec('sh', ['-c', READ_SCREEN, 'sh', a.address, String(lines)], {
    timeout: 8000
  })
    .then((r) => received(r.code === 0 ? r.stdout : ''))
    .catch(() => received(''));
  return null;
}

const SEND_KEYS =
  'PATH="$HOME/.local/bin:$PATH" a="$1"; shift; hc keys "$a" "$@"';

/**
 * Picks option `n` of the menu a waiting agent showed. Reads its screen again first and sends
 * nothing if the menu changed since: the answer would land on another question. Resolves to what
 * happened, in words.
 */
export async function answer(a, menu, n) {
  const read = await exec('sh', ['-c', READ_SCREEN, 'sh', a.address, '0'], {
    timeout: 8000
  });
  const now = read.code === 0 ? choices(read.stdout) : null;
  if (!now || now.key !== menu.key)
    return 'The question changed, nothing sent. Open it to answer.';
  const sent = await exec(
    'sh',
    ['-c', SEND_KEYS, 'sh', a.address, ...keysFor(now, n)],
    {
      timeout: 8000
    }
  );
  if (sent.code !== 0) return 'Could not send the answer. Open it to answer.';
  screens.delete(a.address);
  changed();
  return `Sent ${n}.`;
}

const NUDGE = {
  interrupt: 'PATH="$HOME/.local/bin:$PATH" hc interrupt "$1"',
  ask: 'PATH="$HOME/.local/bin:$PATH" hc send "$1" "$2"'
};
const ASK = 'Where do you stand? If something holds you up, say what.';

/** Stops a working agent's turn (`interrupt`) or asks where it stands (`ask`). True when sent. */
export async function nudge(a, kind) {
  const result = await exec('sh', ['-c', NUDGE[kind], 'sh', a.address, ASK], {
    timeout: 70_000
  });
  return result.code === 0;
}

// Working agents' screens, looked at now and then, to see when they last showed something new.
const steady = new Map();
const LOOK_EVERY = 3 * MINUTE;

/** How long a working agent's screen has shown the same, in ms: null until known. */
export function quietFor(a, now) {
  let had = steady.get(a.address);
  if (had?.since !== a.since) {
    had = { since: a.since, text: null, changed: now, readAt: 0, busy: false };
    steady.set(a.address, had);
  }
  const rec = had;
  if (!rec.busy && now - rec.readAt >= LOOK_EVERY) {
    rec.busy = true;
    rec.readAt = now;
    exec('sh', ['-c', READ_SCREEN, 'sh', a.address, '0'], { timeout: 8000 })
      .then((r) => {
        rec.busy = false;
        if (r.code !== 0) return;
        const text = steadyText(r.stdout);
        if (text !== rec.text) {
          rec.text = text;
          rec.changed = Date.now();
          changed();
        }
      })
      .catch(() => {
        rec.busy = false;
      });
  }
  return rec.text === null ? null : now - rec.changed;
}

const sh = (script, name, args = [], timeout = 20_000) =>
  exec('sh', ['-c', script, 'sh', ...args], { on: name, timeout });

// Like sh, but a run that failed or was cut off throws, so what was known stays as it was instead
// of reading as "not on this machine".
async function shOk(script, name, args, timeout) {
  const result = await sh(script, name, args, timeout);
  if (result.code !== 0) throw new Error(`exit ${result.code}`);
  return result;
}

/** After something is set up: looks for it right away and every few seconds for a while. */
export const refresh = () => {
  store.refresh = Date.now();
};
const settingUp = () => Date.now() - (store.refresh ?? 0) < 10 * MINUTE;

export class Collector {
  constructor(cx) {
    this.busy = new Set();
    this.due = new Map();
    this.codexScanned = new Map();
    this.seen = new Map();
    if (checking()) return;
    this.restore();
    this.tick(cx);
    cx.timer.every(5000, (cx) => this.tick(cx));
  }

  restore() {
    try {
      const { activity, finished, sessions } = JSON.parse(
        localStorage.getItem('session') ?? '{}'
      );
      if (activity?.start) store.activity = withSpans(activity);
      if (Array.isArray(finished)) store.finished = finished;
      if (Array.isArray(sessions)) store.sessions = sessions;
    } catch {}
    // Nothing known yet: the session starts now.
    if (!store.activity.start)
      store.activity = { start: Date.now(), last: Date.now() };
    try {
      // The subscriptions as last seen, so they show right away after a restart; the next reading
      // replaces them. Codex then reads only what came since.
      const kept = JSON.parse(localStorage.getItem('providers') ?? '[]');
      for (const [
        id,
        { on, recording, byMachine, creditsByMachine, codexScanned }
      ] of kept) {
        const p = this.provider(id);
        p.on = new Set(on);
        p.recording = new Set(recording);
        p.byMachine = new Map(byMachine);
        p.creditsByMachine = new Map(creditsByMachine);
        // The old "scanned" marker predates zero balances. Read those files once
        // more and merge the missing readings with what was already saved.
        for (const [name, at] of codexScanned ?? [])
          this.codexScanned.set(name, at);
        this.merge(p);
      }
    } catch {}
    try {
      const saved = JSON.parse(localStorage.getItem('hour') ?? '[]');
      for (const [name, { seen, hour }] of saved) {
        const e = entry(name);
        e.seen ??= seen;
        if (!e.hour.length)
          e.hour = hour.filter((row) => row[0] > Date.now() - HOUR);
      }
    } catch {}
  }

  save() {
    const known = new Set(machines().map((m) => m.name));
    localStorage.setItem(
      'session',
      JSON.stringify({
        activity: store.activity,
        finished: store.finished,
        sessions: store.sessions
      })
    );
    localStorage.setItem(
      'providers',
      JSON.stringify(
        [...store.providers].map(([id, p]) => [
          id,
          {
            on: [...p.on].filter((name) => known.has(name)),
            recording: [...p.recording],
            byMachine: [...p.byMachine],
            creditsByMachine: [...p.creditsByMachine],
            codexScanned: id === 'codex' ? [...this.codexScanned] : []
          }
        ])
      )
    );
    localStorage.setItem(
      'hour',
      JSON.stringify(
        [...store.machines]
          .filter(([name]) => known.has(name))
          .map(([name, { seen, hour }]) => [
            name,
            {
              seen,
              hour: hour.map((row) => row.map((v) => Math.round(v * 10) / 10))
            }
          ])
      )
    );
  }

  /**
   * What the person does, as Herdr sees it: another terminal in focus, a message to an agent (its
   * turn count grows), a finished agent looked at. Agents working on alone are not the person.
   * Also notes every agent's turn that ends, for what a session got done.
   */
  watch() {
    const now = Date.now(),
      f = focused(),
      turns = new Map(terminals().map((x) => [x.address, x.turn]));
    let active = false;
    const where = f ? `${f.space} ${f.pane ?? ''} ${f.terminal ?? ''}` : '';
    if (this.focus !== undefined && where !== this.focus) active = true;
    this.focus = where;
    for (const a of agents()) {
      const before = this.seen.get(a.address),
        turn = turns.get(a.address) ?? 0;
      if (before) {
        if (turn > before.turn) active = true;
        if (before.status === 'done' && a.status === 'idle') active = true;
        if (
          before.status === 'working' &&
          (a.status === 'done' || a.status === 'idle')
        ) {
          store.finished.push({
            at: now,
            address: a.address,
            space: a.space_name,
            title: a.title,
            took: before.started === null ? null : now - before.started
          });
          store.finished = store.finished.filter(
            (x) => x.at > now - FINISHED_KEPT
          );
          changed();
        }
      }
      this.seen.set(a.address, {
        turn,
        status: a.status,
        started:
          a.status !== 'working'
            ? null
            : before?.status === 'working'
              ? before.started
              : before
                ? now
                : (a.since ?? null)
      });
    }
    if (!active) return;
    const { start, last } = store.activity;
    if (!last || now - last >= PAUSE) {
      if (start && last) {
        store.sessions.push(endedSession(store.activity, store.finished));
        store.sessions = store.sessions.filter(
          (x) => x.end > now - SESSIONS_KEPT
        );
      }
      store.activity = { start: now, last: now, spans: [[now, now]] };
      changed();
      return;
    }
    store.activity.last = now;
    // The stretches worked in, for the history: a step after a break starts a new one.
    const spans = withSpans(store.activity).spans;
    const open = spans.at(-1);
    if (now - open[1] <= BREAK) open[1] = now;
    else spans.push([now, now]);
  }

  // Starts `work` unless it still runs or ran less than `every` ago.
  job(cx, key, every, work) {
    const now = Date.now();
    if (this.busy.has(key) || now < (this.due.get(key) ?? 0)) return;
    this.busy.add(key);
    this.due.set(key, now + every - 500);
    cx.spawn(async (cx) => {
      try {
        await work();
      } catch {
      } // Unreachable just now; the next round tries again.
      finally {
        this.busy.delete(key);
      }
      cx.notify();
    });
  }

  tick(cx) {
    this.watch();
    const requests =
      window()?.visible === false ? [] : tokenRequests(shownPage(), Date.now());
    if (store.refresh && store.refresh !== this.refreshed) {
      this.refreshed = store.refresh;
      for (const key of this.due.keys())
        if (!key.startsWith('sample')) this.due.delete(key);
    }
    const list = machines();
    // Unreachable machines are still listed. Wait for the list to settle before
    // forgetting removed machines, including their cached subscription readings.
    if (list.length && list.every((m) => m.layout !== 'loading')) {
      const known = new Set(list.map((m) => m.name));
      for (const name of store.machines.keys()) {
        if (known.has(name)) continue;
        store.machines.delete(name);
        changed();
      }
      for (const name of this.codexScanned.keys())
        if (!known.has(name)) this.codexScanned.delete(name);
      for (const p of store.providers.values()) {
        let removed = false;
        for (const name of p.byMachine.keys()) {
          if (known.has(name)) continue;
          p.byMachine.delete(name);
          p.creditsByMachine.delete(name);
          p.on.delete(name);
          p.recording.delete(name);
          removed = true;
        }
        if (removed) this.merge(p);
      }
    }
    const pace = window()?.visible === false ? HIDDEN_EVERY : SAMPLE_EVERY;
    for (const { name, layout } of list) {
      if (name !== null && layout !== 'ready') {
        entry(name).before = null;
        continue;
      }
      this.job(cx, `sample ${name}`, pace, () => this.sample(name));
      if (entry(name).now)
        this.job(
          cx,
          `history ${name}`,
          entry(name).history?.rows.length
            ? HISTORY_EVERY
            : settingUp()
              ? SOON
              : MINUTE,
          () => this.history(name)
        );
      // Reading subscriptions needs a shell, but not Linux /proc counters.
      if (entry(name).noShell) continue;
      const e = entry(name);
      const request = requests.find(
        (q) =>
          q &&
          e.tokenReports?.get(q.id)?.request !== q &&
          e.tokenErrors?.get(q.id) !== q
      );
      if (request)
        this.job(cx, `tokens ${name}`, 0, () => this.tokens(name, request));
      this.job(cx, `claude ${name}`, settingUp() ? SOON : LIMITS_EVERY, () =>
        this.claude(name)
      );
      this.job(cx, `codex ${name}`, LIMITS_EVERY, () => this.codex(name));
    }
    this.job(cx, 'save', MINUTE, async () => this.save());
  }

  async sample(name) {
    let result;
    try {
      result = await sh(SAMPLE, name);
    } catch (error) {
      // No sh on this computer (Windows without WSL). Elsewhere it is more likely the line.
      if (name === null && !entry(name).seen) {
        entry(name).noShell = true;
        entry(name).unsupported = true;
        changed();
      }
      throw error;
    }
    const e = entry(name),
      at = Date.now(),
      reading = result.code === 0 ? parseSample(result.stdout) : null;
    e.seen = at;
    e.noShell = false;
    e.unsupported = !reading;
    if (reading) {
      const cpu = cpuBetween(e.before, reading);
      const first = !e.before;
      e.before = reading;
      if (cpu !== null) e.hour = addReading(e.hour, at, cpu, reading.ram);
      e.now = {
        cpu: cpu ?? e.now?.cpu ?? null,
        ram: reading.ram,
        disk: reading.disk,
        free: reading.free
      };
      // CPU use needs two readings: take the second one right away.
      if (first) this.due.set(`sample ${name}`, 0);
    }
    changed();
  }

  async history(name) {
    const result = await sh(HISTORY, name, [], 60_000);
    entry(name).history = parseHistory(
      result.stdout,
      entry(name).before?.memory
    );
    changed();
  }

  async tokens(name, request) {
    const e = entry(name);
    try {
      const result = await shOk(TOKENS, name, request.args, 120_000);
      const report = parseTokens(result.stdout, request);
      if (store.machines.get(name) !== e) return;
      e.tokenReports ??= new Map();
      e.tokenReports.set(request.id, { ...report, request });
      e.tokenErrors?.delete(request.id);
    } catch {
      e.tokenErrors ??= new Map();
      e.tokenErrors.set(request.id, request);
    } finally {
      changed();
    }
  }

  async claude(name) {
    const { present, recording, readings } = parseLimits(
      (await shOk(CLAUDE, name)).stdout
    );
    if (!machines().some((m) => m.name === name)) return;
    const p = this.provider('claude');
    mark(p.on, name, present);
    mark(p.recording, name, recording);
    p.byMachine.set(name, readings);
    this.merge(p);
  }

  async codex(name) {
    const scanned = this.codexScanned.get(name),
      started = Date.now();
    const minutes = scanned
      ? Math.ceil((started - scanned) / MINUTE) + 2
      : READING_KEPT / MINUTE;
    const { present, readings, credits } = parseLimits(
      (await shOk(CODEX, name, [String(minutes)], 120_000)).stdout
    );
    if (!machines().some((m) => m.name === name)) return;
    this.codexScanned.set(name, started);
    const p = this.provider('codex');
    mark(p.on, name, present);
    // Overlapping scans must resolve simultaneous reports like a single full scan.
    const since = started - READING_KEPT;
    const limits = new Map(),
      balances = new Map();
    for (const r of [...(p.byMachine.get(name) ?? []), ...readings]) {
      if (r.at <= since) continue;
      const key = `${r.at} ${r.minutes} ${r.reset}`;
      if (!limits.has(key) || r.used > limits.get(key).used) limits.set(key, r);
    }
    for (const r of [...(p.creditsByMachine.get(name) ?? []), ...credits]) {
      if (r.at <= since) continue;
      if (!balances.has(r.at) || r.balance < balances.get(r.at).balance)
        balances.set(r.at, r);
    }
    p.byMachine.set(name, [...limits.values()]);
    p.creditsByMachine.set(name, [...balances.values()]);
    this.merge(p);
  }

  provider(id) {
    if (!store.providers.has(id))
      store.providers.set(id, {
        on: new Set(),
        recording: new Set(),
        byMachine: new Map(),
        creditsByMachine: new Map(),
        readings: [],
        credits: []
      });
    return store.providers.get(id);
  }

  merge(p) {
    p.readings = [...p.byMachine.values()].flat();
    p.credits = [...p.creditsByMachine.values()].flat();
    changed();
  }
}
