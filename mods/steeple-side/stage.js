import { layout, run } from 'herdr';

export const find = (node, id) => {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
};

export const overviewShown = () =>
  find(layout(), 'stage')?.active === 'overview';
export const showOverview = () =>
  run('layout.select', { stack: 'stage', child: 'overview' });
export const showWork = () =>
  run('layout.select', { stack: 'stage', child: 'work' });

// Selecting the space or agent that is already active changes nothing Overview could
// notice, so every click that leads to a terminal brings the terminals back itself.
export function go(command, args) {
  if (overviewShown()) showWork();
  run(command, args);
}
