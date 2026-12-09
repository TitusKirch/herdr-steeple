import { agents, spaces } from 'herdr';
import { isShort, windowName } from './limits.js';
import { HIGH } from './ui.js';
import { DAY, roughly, weekday } from './time.js';

const ORDER = ['blocked', 'error', 'working', 'done', 'idle'];
const rank = (status) => {
  const i = ORDER.indexOf(status);
  return i < 0 ? ORDER.length : i;
};
const clean = (s) =>
  (s ?? '').replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, '').trim();

/** Agents per machine name (null: this computer), the ones that need someone first. */
export function agentsByMachine() {
  const machineOf = new Map(spaces().map((s) => [s.id, s.machine ?? null]));
  const out = new Map();
  for (const a of agents()) {
    const machine = machineOf.get(a.space) ?? null;
    const title = clean(a.title);
    const telling =
      title &&
      title !== a.program?.name &&
      title !== a.space_name &&
      !/^[~/]/.test(a.title ?? '');
    if (!out.has(machine)) out.set(machine, []);
    out
      .get(machine)
      .push({ ...a, says: telling ? title : (a.program?.name ?? '') });
  }
  for (const list of out.values())
    list.sort(
      (a, b) =>
        rank(a.status) - rank(b.status) || (b.since ?? 0) - (a.since ?? 0)
    );
  return out;
}

export function counts(list) {
  const n = (status) => list.filter((a) => a.status === status).length;
  return {
    blocked: n('blocked') + n('error'),
    working: n('working'),
    done: n('done'),
    idle: n('idle')
  };
}

/** Where a subscription is heading, in a few words: { text, warn }. */
export function pace(provider, now, exact = false) {
  const open = provider.windows.filter((w) => !w.over);
  if (!open.length) return null;
  const tag = (w) => (isShort(w) ? `${windowName(w.minutes)} ` : '');
  const full = open
    .filter((w) => w.used >= 100)
    .sort((a, b) => b.reset - a.reset)[0];
  if (full)
    return {
      text: isShort(full)
        ? `${windowName(full.minutes)} limit used up`
        : 'Used up',
      warn: true
    };
  const empty = open
    .filter((w) => w.empty)
    .sort((a, b) => a.empty - b.empty)[0];
  if (empty) {
    const when =
      exact || empty.empty - now < DAY
        ? roughly(empty.empty, now)
        : weekday(empty.empty);
    return {
      text: tag(empty) ? `${tag(empty)}runs out ${when}` : `Runs out ${when}`,
      warn: true
    };
  }
  const longest = open.at(-1);
  return longest.projected === null
    ? null
    : {
        text: `${Math.round(longest.projected)}% at reset`,
        warn: longest.projected >= 100 && longest.used >= HIGH
      };
}
