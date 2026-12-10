import { layout, run, setShared, shared } from 'herdr';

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
  { id: 'inbox', name: 'Inbox', icon: 'inbox' }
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
