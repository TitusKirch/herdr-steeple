import type { Configuration } from 'lint-staged';

const config: Configuration = {
  '*.md': (filenames) => {
    const files = filenames.filter(
      (f) => !/(?:^|\/)(README|AGENTS)\.md$/.test(f)
    );
    return files.length > 0 ? `pnpm exec oxfmt ${files.join(' ')}` : [];
  },
  '*.{json,jsonc,yml,yaml}': (filenames) => {
    const files = filenames.filter((f) => !f.includes('pnpm-lock.yaml'));
    return files.length > 0 ? `pnpm exec oxfmt ${files.join(' ')}` : [];
  },
  '*.{js,ts,mjs,cjs}': (filenames) => {
    const files = filenames.filter(
      (f) =>
        !f.includes('/mods/steeple-side/') && !f.includes('/mods/steeple-tabs/')
    );
    return files.length > 0
      ? [
          `pnpm exec oxlint --fix --deny-warnings ${files.join(' ')}`,
          `pnpm exec oxfmt ${files.join(' ')}`
        ]
      : [];
  }
};

export default config;
