import { layout, run, setShared, shared, terminals } from 'herdr';

export const find = (node, id) => {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
};

// Steeple's own pages in the stage, in place of the terminals. `icon`: in mods/steeple-side.
export const PAGES = [
  { id: 'overview', name: 'Overview', icon: 'home' },
  { id: 'inbox', name: 'Inbox', icon: 'inbox' },
  { id: 'sessions', name: 'History', icon: 'history' }
];
export const shownPage = () => {
  const active = find(layout(), 'stage')?.active;
  return PAGES.some((p) => p.id === active) ? active : null;
};
export const overviewShown = () => shownPage() !== null;
export const showPage = (id) =>
  run('layout.select', { stack: 'stage', child: id });
export const showOverview = () => showPage('overview');
export const showInbox = () => showPage('inbox');
export const showWork = () => showPage('work');

// Pages pinned to the front of the tab row, in every space.
export const pinned = () => {
  const ids = shared('steeple.pinned');
  return PAGES.filter((p) => Array.isArray(ids) && ids.includes(p.id));
};
export const togglePin = (id) => {
  const ids = pinned().map((p) => p.id);
  setShared(
    'steeple.pinned',
    ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]
  );
};

// Selecting the space or agent that is already active changes nothing Overview could
// notice, so every click that leads to a terminal brings the terminals back itself.
export function go(command, args) {
  if (overviewShown()) showWork();
  run(command, args);
}

// Finished agents marked seen in Steeple: Herdr has no command for it, only looking at one does.
// By address, the state each was in when marked. A new turn ends in a new state: it shows again.
// The turn count comes from terminals(): agents() has none.
let turnsKept = { list: null, map: new Map() };
const turnOf = (address) => {
  const list = terminals();
  if (turnsKept.list !== list)
    turnsKept = { list, map: new Map(list.map((x) => [x.address, x.turn])) };
  return turnsKept.map.get(address) ?? null;
};
const seenAs = (a) => String(turnOf(a.address));
export const seenDone = (a) =>
  a.status === 'done' && shared('steeple.seen')?.[a.address] === seenAs(a);
/** An agent's status as Steeple shows it: done but marked seen reads as idle. */
export const shownStatus = (a) => (seenDone(a) ? 'idle' : a.status);
/** Marks these finished agents seen. Marks of agents no longer done are dropped. */
export function markSeen(list) {
  const done = new Set(
    terminals()
      .filter((x) => x.status === 'done')
      .map((x) => x.address)
  );
  const next = Object.fromEntries(
    Object.entries(shared('steeple.seen') ?? {}).filter(([address]) =>
      done.has(address)
    )
  );
  for (const a of list) if (a.status === 'done') next[a.address] = seenAs(a);
  setShared('steeple.seen', next);
}
/** Takes the marks back: these agents read as done again. */
export function unmarkSeen(list) {
  const next = { ...shared('steeple.seen') };
  for (const a of list) delete next[a.address];
  setShared('steeple.seen', next);
}
