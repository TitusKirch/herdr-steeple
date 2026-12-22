import { agents, spaces, terminals } from 'herdr';
import { isShort, windowName } from './limits.js';
import { HIGH } from './ui.js';
import { DAY, roughly, weekday } from './time.js';
import { shownStatus } from './stage.js';

const ORDER = ['blocked', 'error', 'working', 'done', 'idle'];
const rank = (status) => {
  const i = ORDER.indexOf(status);
  return i < 0 ? ORDER.length : i;
};
const clean = (s) =>
  (s ?? '').replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, '').trim();

// Sub-agents: terminals an agent started, with no pane of their own, by their parent's address.
function subagents() {
  const under = new Map();
  for (const x of terminals()) {
    if (!x.parent || x.state === 'finished' || !ORDER.includes(x.status))
      continue;
    if (!under.has(x.parent)) under.set(x.parent, []);
    under.get(x.parent).push(x);
  }
  const below = (address, seen) =>
    (under.get(address) ?? []).flatMap((x) =>
      seen.has(x.address)
        ? []
        : (seen.add(x.address), [x, ...below(x.address, seen)])
    );
  return (address) => below(address, new Set());
}

/**
 * How an agent and everything it started stand together: its own state if it waits for the person,
 * working while any of them works, else its own. A sub-agent waiting is listed on its own.
 */
export function teamStatus(a) {
  if (a.status === 'blocked' || a.status === 'error') return a.status;
  if (a.status === 'working' || a.subs?.some((x) => x.status === 'working'))
    return 'working';
  return a.status;
}

/** Agents per machine name (null: this computer), the ones that need someone first. Each carries
 *  `subs`, every sub-agent below it. */
export function agentsByMachine() {
  const machineOf = new Map(spaces().map((s) => [s.id, s.machine ?? null])),
    branchOf = new Map(spaces().map((s) => [s.id, s.branch ?? null]));
  const below = subagents();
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
    // Finished ones marked seen in Steeple read as idle. A finished sub-agent does too, as in
    // Herdr's sidebar: what it did reaches the person through its agent.
    out.get(machine).push({
      ...a,
      status: shownStatus(a),
      says: telling ? title : (a.program?.name ?? ''),
      branch: branchOf.get(a.space) ?? null,
      subs: below(a.address).map((x) => ({
        ...x,
        status: x.status === 'done' ? 'idle' : x.status
      }))
    });
  }
  for (const list of out.values())
    list.sort(
      (a, b) =>
        rank(teamStatus(a)) - rank(teamStatus(b)) ||
        (b.since ?? 0) - (a.since ?? 0)
    );
  return out;
}

/**
 * What needs the person, across all machines: agents waiting for them (longest first), finished
 * ones they haven't looked at (newest first) and those working (longest running first).
 */
export function inbox(byMachine) {
  const all = [...byMachine].flatMap(([machine, list]) =>
    list.map((a) => ({ ...a, machine, subs: a.subs ?? [] }))
  );
  // A sub-agent waiting for permission needs the person as much as its parent would.
  const waitingSubs = all.flatMap((a) =>
    a.subs
      .filter((x) => x.status === 'blocked' || x.status === 'error')
      .map((x) => ({
        address: x.address,
        status: x.status,
        since: x.since ?? null,
        turn: x.turn,
        program: x.program ?? a.program,
        space_name: a.space_name,
        says: `sub-agent ${x.name ?? x.address}`,
        machine: a.machine,
        sub: true,
        subs: []
      }))
  );
  const pick = (test, order) => all.filter(test).sort(order);
  const since = (a) => a.since ?? 0;
  return {
    blocked: [
      ...pick(
        (a) => teamStatus(a) === 'blocked' || teamStatus(a) === 'error',
        (a, b) => since(a) - since(b)
      ),
      ...waitingSubs
    ],
    done: pick(
      (a) => teamStatus(a) === 'done',
      (a, b) => since(b) - since(a)
    ),
    working: pick(
      (a) => teamStatus(a) === 'working',
      (a, b) => since(a) - since(b)
    ),
    idle: pick(
      (a) => teamStatus(a) === 'idle',
      (a, b) => since(b) - since(a)
    )
  };
}

/** "4 sub-agents, 3 working": what an agent started and is still running. Empty without any. */
export function subagentText(subs) {
  if (!subs?.length) return '';
  const busy = subs.filter((x) => x.status === 'working').length;
  const n = `${subs.length} sub-agent${subs.length === 1 ? '' : 's'}`;
  return busy && busy < subs.length ? `${n}, ${busy} working` : n;
}

// The app's frame around what an agent says: borders, the prompt, hints and status lines.
const CHROME =
  /^[\s─━═│┃╭╮╰╯┌┐└┘├┤▔▁]*$|auto mode|shift\+tab|esc to |for shortcuts|\/restart|Update installed|^\s*[❯›>]\s*$|new task\? |until auto-compact|^\s*[-–—_=*]{3,}\s*$|^\s*⏵|^\s*∷|· \/[~\w]|for agents/;
// Terminal columns often contain long runs of padding before another word.
// Searching for a trailing run from every space makes those rows quadratic.
function unframe(line) {
  line = line.trim();
  const edge = /[\s│┃]/;
  let start = 0,
    end = line.length;
  while (start < end && edge.test(line[start])) start++;
  while (end > start && edge.test(line[end - 1])) end--;
  return line.slice(start, end);
}
const strip = (line) => unframe(line).replace(/^[●⏺]\s+/, '');

const BULLET = /^[\s│┃]*[●⏺•]\s+/,
  TOOL = /^[\s│┃]*[●⏺•]\s+[A-Z][\w-]*\(/,
  WORKED = /^[\s│┃]*[✻✽✶✳*]\s+\S+ for \d/,
  SPINNER = /^[\s│┃]*[✻✽✶✳*·✢✦◐◓◑◒⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]\s/;

/**
 * The first sentence of an agent's last answer: where it says what it did. Empty when the screen
 * doesn't show where that answer began.
 */
export function answerStart(text) {
  const lines = text.split('\n');
  let end = lines.findLastIndex((line) => WORKED.test(line));
  if (end < 0) end = lines.length;
  const start = lines.findLastIndex(
    (line, i) => i < end && BULLET.test(line) && !TOOL.test(line)
  );
  if (start < 0) return '';
  const said = [];
  for (let i = start; i < end; i++) {
    if (i > start && (BULLET.test(lines[i]) || !lines[i].trim())) break;
    said.push(strip(lines[i]));
  }
  const all = said.join(' ').replace(/\s+/g, ' ').trim();
  const first = all.match(/^.{12,}?[.!?:](?=\s|$)/)?.[0] ?? all;
  return first.length > 180 ? `${first.slice(0, 177)}…` : first;
}

/** A screen with what changes on its own taken out (spinners, timers, counters), to tell whether
 *  the agent printed anything new. */
export function steadyText(text) {
  return text
    .split('\n')
    .filter((line) => !CHROME.test(line) && !SPINNER.test(line))
    .join('\n')
    .replace(/\d+/g, '#');
}

/**
 * The part of an agent's screen worth showing. Waiting: the bottom of it, where the question or
 * the permission is. Finished: the last lines it wrote before its "worked for" line.
 */
export function screenText(text, waiting) {
  const lines = text
    .split('\n')
    .filter((line) => !CHROME.test(line))
    .map(strip)
    .filter(Boolean);
  if (waiting) return lines.slice(-8);
  const end = lines.findLastIndex((line) => /^[✻✽✶✳*]\s+\S+ for \d/.test(line));
  const said = (end >= 0 ? lines.slice(0, end) : lines).filter(
    (line) => !/^[❯›]/.test(line)
  );
  return said.slice(-3);
}

const OPTION = /^([❯›>])?\s*(\d)\.\s+(.+)$/;
// Options that only lead to typing: the terminal is the place for those.
const TYPING = /type something|chat about this|other\b.*\btype/i;

/**
 * The menu a waiting agent shows, a permission or a question with choices, so it can be answered
 * from the inbox: { options: [{ n, label, always, recommended }], at, key }. `at`: the option the
 * cursor is on, `key`: the menu as a whole, to see it is still the same before answering. Null
 * when there is none, or one that picks several (check boxes): those are answered in the terminal.
 */
export function choices(text) {
  const lines = text.split('\n');
  let found = null,
    first = 0;
  // The last run of options numbered 1, 2, 3 …, lines between them allowed (their descriptions).
  for (let i = 0; i < lines.length; i++) {
    const m = OPTION.exec(unframe(lines[i]));
    if (!m) continue;
    const n = Number(m[2]);
    if (n === 1) {
      found = [];
      first = i;
    } else if (!found || found.at(-1).n !== n - 1) {
      found = null;
      continue;
    }
    found.push({
      n,
      label: m[3],
      cursor: Boolean(m[1])
    });
  }
  if (!found || found.length < 2) return null;
  if (found.some((o) => /^(\[[ x✔✓]?\]|[☐☑◯◉●○])\s/.test(o.label))) return null;
  const at = found.findIndex((o) => o.cursor);
  if (at < 0) return null;
  const options = found.map(({ n, label }) => ({
    n,
    label: label.replace(/\s\((esc|[a-z])\)$/i, '').trimEnd(),
    always: /don't ask again|always|for this session|for the rest of/i.test(
      label
    ),
    recommended: /\(recommended\)/i.test(label),
    typing: TYPING.test(label)
  }));
  // The question above the options belongs to the key: two permissions often offer the same.
  const asked = lines
    .slice(Math.max(0, first - 8), first)
    .map((line) => line.trim())
    .filter(Boolean);
  return {
    options,
    at,
    key: [...asked, ...options.map((o) => o.label)].join('\n')
  };
}

// Only the parsed screen is needed again when the view is drawn.
export function screenPreview(text, finished) {
  return finished
    ? { answer: answerStart(text) }
    : { lines: screenText(text, true), menu: choices(text) };
}

/** The keys that move a menu's cursor from `at` to option `n` and pick it. */
export const keysFor = (menu, n) => {
  const by = n - 1 - menu.at;
  return [...Array(Math.abs(by)).fill(by > 0 ? 'down' : 'up'), 'enter'];
};

/**
 * How many agents are in each state, sub-agents counted like any other. An agent counts as its team
 * does: one that waits for its working sub-agents is working, as the inbox lists it.
 */
export function counts(list) {
  const all = list.flatMap((a) => [
    { status: teamStatus(a) },
    ...(a.subs ?? [])
  ]);
  const n = (status) => all.filter((a) => a.status === status).length;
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
  if (full) {
    const credits = provider.credits;
    if (credits?.balance > 0)
      return {
        text:
          credits.gone && credits.gone < full.reset
            ? `Credits on pace to run out ${exact || credits.gone - now < DAY ? roughly(credits.gone, now) : weekday(credits.gone)}`
            : 'Used up, on credits',
        resets: full.reset,
        warn: true
      };
    return {
      text: isShort(full)
        ? `${windowName(full.minutes)} limit used up`
        : 'Used up',
      resets: full.reset,
      warn: true
    };
  }
  const empty = open
    .filter((w) => w.empty)
    .sort((a, b) => a.empty - b.empty)[0];
  if (empty) {
    const when =
      exact || empty.empty - now < DAY
        ? roughly(empty.empty, now)
        : weekday(empty.empty);
    return {
      text: tag(empty)
        ? `${tag(empty)}on pace to run out ${when}`
        : `On pace to run out ${when}`,
      resets: empty.reset,
      warn: true
    };
  }
  const longest = open.at(-1);
  return longest.projected === null
    ? null
    : {
        text: `About ${Math.max(0, Math.round(100 - longest.projected))}% left at reset`,
        warn: longest.projected >= 100 && longest.used >= HIGH
      };
}
