# Contributing to Steeple

This project follows the [Contributor Covenant Code of Conduct](CODE_OF_CONDUCT.md). By participating, you agree to uphold it.

## Reporting issues

- **Questions, ideas, possible bugs**: the [Discord forum](https://discord.kirch.dev/).
- **Confirmed bugs**: a [Bug report](https://github.com/TitusKirch/herdr-steeple/issues/new?template=bug_report.yml), with a minimal reproduction.
- **Features**: a [Feature request](https://github.com/TitusKirch/herdr-steeple/issues/new?template=feature_request.yml).
- **Security vulnerabilities**: **never** a public issue — follow [SECURITY.md](SECURITY.md).

## Development setup

Requires Node **24+** and pnpm **12**. After cloning, `pnpm install` wires the husky hooks. `pnpm check` is the gate CI runs — keep it green before you push; `pnpm check:fix` fixes lint and format.

To try a change, copy `layouts/` and `mods/` into `~/.config/herdr-app`. Herdr reloads a saved mod by itself. `herdr-app check ~/.config/herdr-app/mods/steeple` loads it once and reports what's wrong, `herdr-app status` shows errors.

## Branching & PRs

1. Branch off `dev` and open the PR against `dev`. `main` holds the latest release.
2. Conventional Commits, enforced by commitlint. Mark a breaking change with `!` or a `BREAKING CHANGE:` footer.
3. One concern per PR.
4. Changing what people see or what runs on their machines? Update `RECIPE.md`.

Husky lints and formats staged files on commit; if a hook fails, fix it and commit again — **no `--no-verify`** unless explicitly asked.

## AI agents

Agent guidance lives in [`AGENTS.md`](AGENTS.md). Claude Code (v2.1.277+) loads it only while no `CLAUDE.md` or `CLAUDE.local.md` sits in or above the working directory — don't add a `CLAUDE.md`.

## License

By contributing, you agree that your contributions will be licensed under the [MIT License](LICENSE).
