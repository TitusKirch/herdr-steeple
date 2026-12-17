// Points Herdr's module names at the stand-ins.
const STUBS = ['gpui-kit', 'gpui-base', 'herdr'];
export async function resolve(specifier, context, next) {
  if (STUBS.includes(specifier))
    return {
      url: new URL('./ui.mjs', import.meta.url).href,
      shortCircuit: true
    };
  return next(specifier, context);
}
