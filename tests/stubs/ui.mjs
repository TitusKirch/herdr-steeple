// Stand-ins for Herdr's modules, so a view can be built outside Herdr. Every element method
// returns the element; `when` runs its branch, so the code behind it runs too.
const element = () => {
  const el = new Proxy(() => el, {
    get: (_, name) =>
      name === 'when'
        ? (yes, then) => (yes ? then(el) : el)
        : name === 'then'
          ? undefined
          : () => el
  });
  return el;
};
export const div = element,
  h_flex = element,
  v_flex = element,
  image = element,
  svg = element;
export const PathBuilder = new Proxy({}, { get: () => element });
// Herdr's global window paints paths.
globalThis.window ??= element();
export class View {}
export class ScrollHandle {}

const shown = new Map();
export const state = { shared: shown, agents: [], spaces: [] };
export const theme = () => new Proxy({}, { get: () => '#808080' });
export const settings = () => ({ zoom: 1 });
export const shared = (key) => shown.get(key);
export const setShared = (key, value) => shown.set(key, value);
export const agents = () => state.agents,
  spaces = () => state.spaces,
  terminals = () => state.terminals ?? [],
  panes = () => [],
  focused = () => null,
  machines = () => state.machines ?? [],
  updates = () => ({ app: {}, mode: 'auto' }),
  props = () => ({}),
  window = () => ({ visible: true }),
  layout = () => ({}),
  checking = () => false;
export const openOverlay = () => {},
  closeOverlay = () => {},
  run = () => {},
  exec = async () => ({ stdout: state.screen ?? '', stderr: '', code: 0 });
