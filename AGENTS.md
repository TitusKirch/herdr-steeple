# Steeple

A layout for the Herdr desktop app: `layouts/steeple.json` plus two mods. `RECIPE.md` is the brief for look and behavior; change it together with the code.

## Commands

`pnpm check` is the gate (lint, format, types, policy parity, tests); CI runs the same script. The tests cover the parsers and the shell scripts. Drawing needs a running Herdr: copy `layouts/` and `mods/` to `~/.config/herdr-app`, then `herdr-app check <mod folder>`, `herdr-app status` and `herdr-app shot`.

## Rules

- Herdr's mod API is documented in `~/.config/herdr-app/AGENTS.md` and `herdr.d.ts`. There is no DOM, no Node and no `setTimeout`.
- `metrics.js`, `limits.js`, `time.js` and `scripts.js` import nothing from Herdr, so Node can test them. Keep it that way.
- Herdr interrupts long computations. Average and filter in `scripts.js` on the machine, and cache what `render` needs.
- `scripts.js` has to run in plain `sh` with any `awk`. Everything there only reads, except the two setup scripts behind a dialog.
- `mods/steeple-side` and `mods/steeple-tabs` are derived from Herdr's `sheet-side` and `sheet-tabs` and stay as close to them as possible: no formatting, no refactoring. Their READMEs list every change.
- `stage.js` exists in all three mods, because one mod can't import another. Keep the copies identical.
- No machine names, project names or accounts in code, tests or screenshots. `preview.png` shows made-up data.
- Conventional Commits. PRs go to `dev`. A promotion PR brings `dev` to `main`, where release-please releases. Merge it with a merge commit, never a squash, or release-please finds no `feat:` or `fix:`.
- Everything in `layouts/` and `mods/` is the product: a change people notice is a `feat` or `fix`, never a `refactor`.
- Never edit `CHANGELOG.md`, the version in `package.json` or `.release-please-manifest.json` by hand.
- `release-as` in `release-please-config.json` makes the first release 0.1.0 instead of 1.0.0. Remove it once v0.1.0 is tagged, or every release gets that version.
- `.claude/settings.json` and `.codex/rules/default.rules` carry the same block list and change together; `pnpm check:policy` proves it.
