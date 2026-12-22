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
- **AI tokens** appear beside each subscription's remaining limit. Choose a range, click the count for calendar totals or expand a History session to see its models. The USD/EUR switch applies to both pages.
- **📥 Inbox**: who needs you and what they ask, what finished and how it begins, who works and who seems stuck. Sub-agents count too. Answer a permission or a question with one click or a digit, nudge an agent that seems stuck, close the ones idle for an hour.
- **🕐 Session**: since when you work, what it used of each subscription and how much got done, with ranges from 1 hour to 30 days.
- **📜 History**: the sessions of the last 30 days, when you worked and what it used.
- **📌 Pinned pages**: keep Overview, Inbox or History as a tab in every space.
- **🎨 Your theme**: light, dark and custom colors just work.

## 🔎 Good to know

- CPU, RAM and disk need Linux on the machine. In WSL you see WSL's numbers.
- Codex limits show up by themselves. For Claude, click **Show limits** once: it adds a small script to Claude Code's status line and keeps the one you have.
- Nothing leaves your machines. Everything Steeple runs is in [`mods/steeple/scripts.js`](mods/steeple/scripts.js).

## Counting AI tokens

The layout includes the reader. It uses the same shell tools as the limit graphs and needs no server, key, status line or extra package. Each machine reads its own uncompressed session logs. Only grouped counts and known model names travel back to Herdr. A Windows desktop can use a connected WSL or Linux machine. A native Windows profile without a compatible shell needs a separate reader.

The inline count follows the Overview range. **7d** counts the last seven days even when the weekly balance resets partway through. Click the count for calendar days on the viewing desktop. **Details** shows machines, models and dates. History counts events between each session's start and end. Click a session for its models. **All sessions** adds the rows you see, excluding work between sessions.

In History, **All sessions** breaks the total down by provider. The model table ranks models by token count and shows their share of all recorded tokens, including those without prices. Expand a session or open the calendar details for the same breakdown over that interval.

Visible ranges, History and **Today** refresh about every ten minutes. Click **Refresh** in History or the calendar to read the logs again. While the icon spins, the button is disabled and the last matching totals stay visible. Missing or cached machines can make the total partial. Copies of the same logs on different machines count twice.

USD is a comparison at standard text rates from [OpenAI](https://developers.openai.com/api/docs/pricing) and [Anthropic](https://platform.claude.com/docs/en/about-claude/pricing). Cache reads count as tokens at their own rate. An asterisk marks incomplete pricing. Subscription fees, credits, limits and billed amounts are separate. Logs may include other billing modes and omit browser or cloud activity. [Counting and price assumptions](RECIPE.md#ai-token-counting)

Click **USD** or **EUR** to switch currencies. EUR uses a fixed [ECB reference rate](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html) of $1.0711 per euro from 17 December 2026 for every row. The conversion works offline.

## Using Steeple on two computers

Install Steeple on each desktop where you want the dashboard. [Herdr](https://herdr.dev/) connects to the machines running your agents over SSH. Each desktop collects its own readings, roughly once a minute for subscriptions. The range, pins, seen marks and session history stay local.

To compare limits, connect both desktops to the same machines, select the same range such as **24h**, and wait for fresh readings. Steeple assumes **one account per provider**. If the machines use different accounts, their readings will be mixed. [More about the data and offline behavior](RECIPE.md#using-more-than-one-device).

[RECIPE.md](RECIPE.md) describes how it looks, behaves and is built, in enough detail to build your own version.

## 🤝 Contributing

Issues and PRs are welcome, see [CONTRIBUTING.md](CONTRIBUTING.md).

## 🛣️ Versioning

[Semantic Versioning](https://semver.org/) via [bumpthis](https://github.com/kirchDev/bumpthis), see the [releases](https://github.com/TitusKirch/herdr-steeple/releases). `main` holds the latest one. To update, pull and copy `layouts` and `mods` again.

## 📄 License

[MIT](LICENSE) © [Titus Kirch](https://github.com/TitusKirch/) / [IT-Dienstleistungen Titus Kirch](https://kirch.dev)

`mods/steeple-side` and `mods/steeple-tabs` are derived from Herdr's own sidebar and tab row and licensed under [Apache-2.0](mods/steeple-side/LICENSE).
