<div align="center">

# ⛪ Steeple

**A [Herdr](https://herdr.dev) layout that shows every machine, every agent and how long your subscriptions will last**

</div>

![Steeple](preview.png)

```bash
git clone https://github.com/TitusKirch/herdr-steeple
cp -r herdr-steeple/layouts herdr-steeple/mods ~/.config/herdr-app/
herdr-app do layout.switch --name steeple
```

It stays Herdr: the same sidebar, tabs and terminals. Steeple adds three pages, Overview, Inbox and History, and a status row. `Ctrl+Shift+L` switches layouts, so your old one is always a key away.

## ✨ Features

- **🖥️ All machines at a glance**: CPU, RAM and disk for this computer and every machine connected in Herdr, in cards or a compact view.
- **📈 History**: the last hour works right away. 24 hours, 7 and 30 days come from [sysstat](https://github.com/sysstat/sysstat), which the **Keep history** button sets up in a terminal you can watch.
- **⏳ Limits with a forecast**: how your Claude and Codex limits grow, and whether they last until the reset.
- **📥 Inbox**: who needs you and what they ask, what finished and how it begins, who works and who seems stuck. Sub-agents count too. Answer a permission or a question with one click or a digit, nudge an agent that seems stuck, close the ones idle for an hour.
- **🕐 Session**: since when you work, what it used of each subscription and how much got done, with ranges from 1 hour to 30 days.
- **📜 History**: the sessions of the last 30 days, when you worked and what it used.
- **📌 Pinned pages**: keep Overview, Inbox or History as a tab in every space.
- **🎨 Your theme**: light, dark and custom colors just work.

## 🔎 Good to know

- CPU, RAM and disk need Linux on the machine. In WSL you see WSL's numbers.
- Codex limits show up by themselves. For Claude, click **Show limits** once: it adds a small script to Claude Code's status line and keeps the one you have.
- Nothing leaves your machines. Everything Steeple runs is in [`mods/steeple/scripts.js`](mods/steeple/scripts.js).

[RECIPE.md](RECIPE.md) describes how it looks, behaves and is built, in enough detail to build your own version.

## 🤝 Contributing

Issues and PRs are welcome, see [CONTRIBUTING.md](CONTRIBUTING.md).

## 🛣️ Versioning

[Semantic Versioning](https://semver.org/) via [release-please](https://github.com/googleapis/release-please), see the [releases](https://github.com/TitusKirch/herdr-steeple/releases). `main` holds the latest one. To update, pull and copy `layouts` and `mods` again.

## 📄 License

[MIT](LICENSE) © [Titus Kirch](https://github.com/TitusKirch/) / [IT-Dienstleistungen Titus Kirch](https://kirch.dev)

`mods/steeple-side` and `mods/steeple-tabs` are derived from Herdr's own sidebar and tab row and licensed under [Apache-2.0](mods/steeple-side/LICENSE).
