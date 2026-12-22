# Steeple

Herdr's own look, plus a page that shows every machine, every agent and how long your subscriptions will last, and an inbox of what needs you.

![Steeple](preview.png)

This file is the brief: enough to build Steeple from an empty folder. The files next to it are one build of it. If they don't work on your Herdr, or you want it different, build it again from here.

## What you see

Three views and a status row. No title bar.

1. **The sidebar**, 268px, is Herdr's: search, Spaces by machine, Agents by status. Under the search, a **Dashboard** group holds **Overview**, **Inbox** and **History**, the Inbox with how many wait and how many finished unseen (narrow: a red or blue dot on its icon). Pointing at either shows a pin: a pinned page stays as a tab at the front of every space's tab row. The footer is gone, the status row has its buttons.
2. **Work** is Herdr's: tabs, terminals with their headers, Files and Changes on the right.
3. **Overview** takes the place of the tabs and terminals. A title (20px), one button group for the range (Session, 1h, 3h, 6h, 9h, 12h, 24h, 7d, 30d) and one for Grid or Compact.
   - **Session card**, first and always the same height: since when the session runs, what each subscription used in it, how many turns finished, how many agents there are now. A session ends after 4 hours away.
   - **Grid**: one card per machine with CPU and RAM as small graphs (40px), disk as a bar with the free space, then its agents. Below, one card per subscription with a graph per limit window. Two columns, three from three machines on. Cards are 11px round with a 1px border and 12px apart.
   - **Compact**: the same in smaller cards with tighter rows.
   - In Grid and Compact, each provider shows **AI tokens** and the estimated value after its longest limit, with a 16px gap. Use a second line when the graph is narrow. Show the count once even if the provider also has a 5h limit. Point at the count for the exact value and coverage. Click for combined calendar totals, with **Details** by machine, model and day. Keep that card closed by default.
   - **Inbox**, below: Needs you (with the question on screen and its options as buttons), Done not seen yet (with the first sentence of the answer, and **Mark all seen**), Working (the stuck ones first), then Idle and Done this session, folded. Sub-agents fold out under the agent that started them; a waiting one counts under Needs you. j and k move, 1–9 answer the selected question, Enter opens. A working agent with no new output for 20 minutes gets two icons in its row: ask where it stands (`hc send`) and interrupt its turn (`hc interrupt`). Idle agents get a close icon, and agents idle for an hour or more can be closed together; both ask once more.
4. **Inbox** is the same inbox on a page of its own. **History** lists sessions from the last 30 days with their times, duration, stretches worked on a 6-to-6 day, finished turns and what each subscription lost. End each row with the token total and its estimated value. Click a session to see its models. Finish with an **All sessions** card showing the total and the split by provider. Put the model table beside it when the content area is at least 1010px wide and below it otherwise.
5. **The status row**, 32px, across the whole window: how many agents need you, work or are done; CPU, RAM and disk per machine; each subscription's windows and its next reset; settings.

All colors come from the theme. Usage graphs use `accent`. From 80% on, usage numbers and graphs turn to `working`.

## Shared components

- Use `components.js` for the page frame and heading, bordered panels, cards, buttons, segmented controls, icon actions and share bars. Text buttons and switches share a 30px frame with an 8px corner radius. **Refresh** shows the same icon and label in History and the calendar. While reading, replace the icon with a spinner and disable the action. Keep the last matching figures visible.
- Use `token-ui.js` for the currency switch, amount columns, price notes and model table. History, expanded sessions and calendar details use the same right-aligned columns. Sort models by token count. Show the provider icon, model name, percentage of all tokens, count and estimate. Include unpriced tokens in the percentages. Mark unknown models with their provider and show a dash for the missing price.
- Use the same theme color for each provider in the total and model bars. When the table has less than 580px, keep the percentages and hide the bars. Below 440px, move the amounts onto a second line.

## How it behaves

- Read and parse each agent screen once per change of state or turn. Cache the preview and choices for Overview and Inbox. Long runs of terminal padding should take linear time to strip. A click on a choice reads the screen again and sends the answer with `hc keys` only if the question and options still match. This also reaches sub-agents and other machines. Permanent approvals require confirmation. Typing and multiple selection stay in the terminal.
- Herdr can't mark a finished agent seen, only looking at it can. **Mark all seen** keeps the marks in Steeple (`steeple.seen`), and every count Steeple draws reads them; Herdr's own sounds and tab dots stay. An agent shows again when it finishes its next turn. A finished sub-agent counts as idle everywhere, as in Herdr's sidebar: its agent brings the news.

- A click on Overview or Inbox shows it. A click on any space, agent or tab, even the active one, goes back to the terminals. So does a shortcut that selects another terminal. Keys typed in Overview reach no terminal.
- CPU, RAM and disk are read every 15 seconds, every 60 while the window is hidden. The last hour is kept across restarts.
- Longer ranges come from [sysstat](https://github.com/sysstat/sysstat) on each machine. The range switch shows once one machine has it or there are limits to show. Others say "Last hour only" with a **Keep history** button. Its dialog asks for 7 or 30 days and opens a terminal that installs and starts sysstat, so you see each command and type your own password.
- A recorder that started inside the range shows its graph from there on, with "since Sun". sysstat writes only every 10 minutes, so Steeple adds its own readings before the first and after the last one: a new graph shows at once and keeps moving. A machine that is away shows when it was last seen.
- A limit graph shows how much is left, from 100% down to 0%. The 7d view of a weekly limit shows the current week up to its reset. A dashed line carries the average pace forward and turns to `working` if the limit will run out early.
- Shorter ranges show the full selected time up to now, even across a reset. The line jumps back to 100% at the reset. The note sums what was used on both sides, as in "−6% in 24h". Time before the first known value stays blank. The 30d view shows each week in that time.
- Codex credits share the time axis as a second, dashed line. A reported balance of zero ends the previous balance. The line stays visible if there were credits in the selected time.
- Only windows an account has are shown. The 5 hour graph goes away when no subscription has one; otherwise the ones without say "No 5h limit".
- Pointing at a graph shows the value and the time there.
- With many machines, the status row shows only their names and the values from 80% on.

## Using more than one device

- Each Herdr desktop installation has its own layout, mods, selected range, view, pins and **Mark all seen** marks. The status row saves the sessions it observes and a cache of readings locally. Two desktops can see the same terminals and still record different sessions.
- Once a minute each desktop asks its connected machines for subscription readings. Codex reads recently changed session files and catches up after a disconnection. Claude needs its recorder on each machine that should contribute readings. A shell can provide subscription readings even where Linux CPU counters are unavailable.
- A temporarily unreachable machine keeps its last readings. Removing the machine from Herdr removes its readings from the combined view. When more readings arrive, History updates even for sessions that have ended.
- Resolve resets once per long limit window and share the ordered readings across Overview, the graph and every History row. Look up session boundaries by binary search for both usage and credits. A reading at the start sets the baseline. Include readings through the end. Replace the cached history when the window changes, including after a machine reconnects.
- One account per provider. Merge snapshots by time across machines. At the same instant, use the highest usage for the same limit and the lowest credit balance. A duplicate cannot confirm a reset. Ignore reports from the future until their timestamp passes, and discard readings that belong to an expired window after its reset.
- To compare two desktops, use the same Steeple version, connected machines, account and fixed range. The Session range depends on local activity. Check the latest reading on each machine and allow a collection cycle after reconnecting.

## AI token counting

- Inline totals follow the chosen rolling range up to the scan time. Session uses the exact session start. At 7d the token count covers seven full days, while the limit graph shows the provider's current reset window. The calendar card has independent controls. Today, Yesterday, 7d and 30d follow midnight on the viewing desktop, including changes to daylight saving time. Both multi-day periods include today.
- History sends all session boundaries in one scan per machine. Include the last millisecond of each session and skip the gaps. A session total counts all local log events across the connected machines within its time interval, including concurrent agents. Work outside observed sessions still appears in the calendar totals.
- The status row scans the visible Overview range or History about every ten minutes on each connected machine with a shell. The open calendar also refreshes Today. Selecting a different range, choosing a calendar period or clicking **Refresh** requests a fresh scan. A successful result replaces the previous snapshot. A failed or offline machine can contribute its last snapshot for matching boundaries until the desktop restarts. Mark partial coverage and exclude removed machines.
- Show **USD** and **EUR** side by side in a segmented control like Grid and Compact. Highlight the selected currency, defaulting to USD. Both views use the desktop's shared `steeple.currency` preference. For a narrow Overview, put the switch inside the calendar card. Use the fixed [ECB reference rate](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html) dated 17 December 2026, 1.0711 USD per EUR. Show the date and rate in the tooltip. Convert unrounded sums locally and round once at display time.
- Read compact UTC JSONL from Codex `sessions` and `archived_sessions` under `CODEX_HOME` and Claude Code `projects` under `CLAUDE_CONFIG_DIR`, using their normal defaults. Skip compressed archives. Count Codex's last usage once per change of the cumulative total. Cached input and reasoning are already included in input and output. Count each Claude message and request pair once across repeated content blocks. Add fresh input, cache creation, cache reads and output. Only grouped counts per known model, tier and day return from the machine. Prompts and session IDs stay there.
- Sum recorded tokens across machines and providers. The data cannot identify a subscription or payment mode reliably. A copied transcript on another machine may count twice. Deleted logs and work without a local record can leave gaps. Account percentages remain independent of token totals.
- Use the standard text price table in `tokens.js`, dated 2026-12-18, for a USD equivalent. Sources are [OpenAI](https://developers.openai.com/api/docs/pricing) and [Anthropic](https://platform.claude.com/docs/en/about-claude/pricing). Apply long-context tiers per request where supported. Assume 30-minute Codex cache writes and 5-minute Claude writes unless an hour is recorded. Exclude speed premiums, tool fees, discounts and historical price changes. Unknown models contribute tokens and no dollar estimate. Show how many tokens lack prices.

## Built from

- **The layout** (`layouts/steeple.json`): Herdr's `main` layout inside a root `column`, with the work area, Overview and the Inbox as the children of a `stack` called `stage`. `layout.select` switches it.
- **`mods/steeple/`** uses `props().part` to choose between `status`, `overview`, `inbox`, `sessions`, `bar` (the tab row above the pages) and the dialogs `history` and `claude`. Only copies of the same mod share a module and its readings. The `status` copy collects.
- **`mods/steeple-side/`**: Herdr's `sheet-side` with the Overview and Inbox rows. Its README says what changed and why.
- **`mods/steeple-tabs/`**: Herdr's `sheet-tabs` with the pinned pages in front. Its README says what changed.
- **Used as shipped**: `sheet-pane`, `files`, `changes`, `new-menu` and the icons in `workspace-chrome`.
- **Machines**: `exec("sh", …, { on: machine })` reads `/proc/stat`, `/proc/meminfo` and `df`. History comes from `sadf`, already averaged on the machine.
- **Codex limits** come from timestamped `rate_limits` lines in `~/.codex/sessions`. A new installation can reconstruct the available history from those files.
- **Claude limits**: Claude Code tells them only to its status line. **Show limits** on the card adds a small script as `statusLine` in `~/.claude/settings.json`, which notes them in `~/.local/state/steeple/claude-limits` and then runs the status line you had. The old settings stay next to it as `settings.json.before-steeple`. The limits count for the whole account, so one machine is enough to see them, but they update only when Claude Code runs on a machine with the script. The dialog adds it on all machines at once; if some lack it, the card says "from 1 of 2 machines".

## Watch out

- CPU, RAM and disk need Linux. In WSL they are those of WSL, not of Windows. Other machines still show their agents.
- Herdr stops a mod that computes for long. Average and filter on the machine, not while drawing.
- Claude's graph starts when the script is added. If the first reading is already above 3% used, the time before it stays blank.
- Antigravity and other subscriptions are not read yet.
- The forecast is the average pace of the window so far, nothing smarter.
- To remove the Claude script, put the old `statusLine` back and delete `~/.local/share/steeple` and `~/.local/state/steeple`.
- Built and tested with Herdr 0.1.21.

## Done when

- Overview opens, and a click on the space that is already active leaves it.
- Every machine Herdr knows has a card, and the numbers match `top` and `df` there.
- With no 5 hour limit anywhere, no card has such a graph.
- A pinned page stays as a tab after a restart, and a right-click on it unpins it.
- The same limit readings produce the same graph and totals when collected in a single scan, in batches or from multiple machines. `tests/devices.test.ts` replays these cases with a fixed clock and invented data.
- `herdr-app check` passes for `mods/steeple`, `mods/steeple-side` and `mods/steeple-tabs`, and `herdr-app status` shows no errors after switching through all ranges.
