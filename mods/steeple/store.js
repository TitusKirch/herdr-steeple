import { agents, checking, exec, machines, window } from 'herdr';
import { CLAUDE, CODEX, HISTORY, SAMPLE } from './scripts.js';
import {
  addReading,
  cpuBetween,
  parseHistory,
  parseSample,
  withLive
} from './metrics.js';
import { parseLimits, windows } from './limits.js';
import { DAY, HOUR, MINUTE } from './time.js';

// What was read so far. All copies of this mod share this module: the status row collects,
// Overview only reads. `version` goes up on every change, so copies know when to redraw.
export const store = { version: 0, machines: new Map(), providers: new Map() };

const SAMPLE_EVERY = 15_000,
  HIDDEN_EVERY = 60_000,
  HISTORY_EVERY = 10 * MINUTE,
  LIMITS_EVERY = MINUTE,
  SOON = 10_000;
const READING_KEPT = 9 * DAY;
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

const PROVIDERS = [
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

function currentWindows(found, now) {
  const minute = Math.floor(now / MINUTE);
  if (
    found.drawn?.minute !== minute ||
    found.drawn.readings !== found.readings
  ) {
    found.drawn = {
      minute,
      readings: found.readings,
      windows: windows(found.readings, now)
    };
  }
  return found.drawn.windows;
}

/** Subscriptions in use on any machine, each with its current windows, shortest first. */
export function providerList(now) {
  const running = new Map(agents().map((a) => [a.program?.key, a.program]));
  return PROVIDERS.flatMap((p) => {
    const found = store.providers.get(p.id);
    if (!found?.on.size) return [];
    const program = [...running].find(([key]) => key?.startsWith(p.app))?.[1];
    return [
      {
        ...p,
        program,
        recording: found.recording,
        on: [...found.on],
        windows: currentWindows(found, now)
      }
    ];
  });
}

const mark = (set, name, on) => (on ? set.add(name) : set.delete(name));
const changed = () => {
  store.version += 1;
};
const sh = (script, name, args = [], timeout = 20_000) =>
  exec('sh', ['-c', script, 'sh', ...args], { on: name, timeout });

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
    if (checking()) return;
    this.restore();
    this.tick(cx);
    cx.timer.every(5000, (cx) => this.tick(cx));
  }

  restore() {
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
    if (store.refresh && store.refresh !== this.refreshed) {
      this.refreshed = store.refresh;
      for (const key of this.due.keys())
        if (!key.startsWith('sample')) this.due.delete(key);
    }
    const list = machines();
    const known = new Set(list.map((m) => m.name));
    for (const name of store.machines.keys())
      if (!known.has(name) && list.every((m) => m.layout !== 'loading')) {
        store.machines.delete(name);
        changed();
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
      if (entry(name).unsupported) continue;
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
        entry(name).unsupported = true;
        changed();
      }
      throw error;
    }
    const e = entry(name),
      at = Date.now(),
      reading = result.code === 0 ? parseSample(result.stdout) : null;
    e.seen = at;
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

  async claude(name) {
    const { present, recording, readings } = parseLimits(
      (await sh(CLAUDE, name)).stdout
    );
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
    const { present, readings } = parseLimits(
      (await sh(CODEX, name, [String(minutes)], 120_000)).stdout
    );
    this.codexScanned.set(name, started);
    const p = this.provider('codex');
    mark(p.on, name, present);
    const before = scanned ? (p.byMachine.get(name) ?? []) : [];
    const seen = new Set(before.map((r) => `${r.at} ${r.minutes}`));
    p.byMachine.set(
      name,
      [
        ...before,
        ...readings.filter((r) => !seen.has(`${r.at} ${r.minutes}`))
      ].filter((r) => r.at > started - READING_KEPT)
    );
    this.merge(p);
  }

  provider(id) {
    if (!store.providers.has(id))
      store.providers.set(id, {
        on: new Set(),
        recording: new Set(),
        byMachine: new Map(),
        readings: []
      });
    return store.providers.get(id);
  }

  merge(p) {
    p.readings = [...p.byMachine.values()].flat();
    changed();
  }
}
