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
   - **Inbox**, below: Needs you (with the question on screen and its options as buttons), Done not seen yet (with the first sentence of the answer, and **Mark all seen**), Working (the stuck ones first), then Idle and Done this session, folded. Sub-agents fold out under the agent that started them; a waiting one counts under Needs you. j and k move, 1–9 answer the selected question, Enter opens. A working agent with no new output for 20 minutes gets two icons in its row: ask where it stands (`hc send`) and interrupt its turn (`hc interrupt`). Idle agents get a close icon, and agents idle for an hour or more can be closed together; both ask once more.
4. **Inbox** is the same inbox on a page of its own. **History** lists the sessions of the last 30 days: when, how long, the stretches worked on a 6-to-6 day, finished turns and what each subscription lost.
5. **The status row**, 32px, across the whole window: how many agents need you, work or are done; CPU, RAM and disk per machine; each subscription's windows and its next reset; settings.

All colors come from the theme. Graphs use `accent`. From 80% on, numbers and graphs turn to `working`.

## How it behaves

- An option clicked in the inbox goes to the agent with `hc keys`, which also reaches sub-agents and other machines. Before that its screen is read again: if the question changed, nothing is sent. An option that allows something for good asks once more; options that lead to typing, and menus that pick several, stay in the terminal.
- Herdr can't mark a finished agent seen, only looking at it can. **Mark all seen** keeps the marks in Steeple (`steeple.seen`), and every count Steeple draws reads them; Herdr's own sounds and tab dots stay. An agent shows again when it finishes its next turn. A finished sub-agent counts as idle everywhere, as in Herdr's sidebar: its agent brings the news.

- A click on Overview or Inbox shows it. A click on any space, agent or tab, even the active one, goes back to the terminals. So does a shortcut that selects another terminal. Keys typed in Overview reach no terminal.
- CPU, RAM and disk are read every 15 seconds, every 60 while the window is hidden. The last hour is kept across restarts.
- Longer ranges come from [sysstat](https://github.com/sysstat/sysstat) on each machine. The range switch shows once one machine has it or there are limits to show. Others say "Last hour only" with a **Keep history** button. Its dialog asks for 7 or 30 days and opens a terminal that installs and starts sysstat, so you see each command and type your own password.
- A recorder that started inside the range shows its graph from there on, with "since Sun". sysstat writes only every 10 minutes, so Steeple adds its own readings before the first and after the last one: a new graph shows at once and keeps moving. A machine that is away shows when it was last seen.
- A limit graph runs from the start of its window to the reset. The dashed line carries the average pace on. If it hits 100% before the reset, it turns to `working` and the card says "Runs out Saturday".
- The range is for limits too. If it is shorter than the window, the graph zooms in: it shows what was used in that time, starting at 0, and says "+6% in 24h". 7d and 30d show the whole window with the forecast.
- Only windows an account has are shown. The 5 hour graph goes away when no subscription has one; otherwise the ones without say "No 5h limit".
- Pointing at a graph shows the value and the time there.
- With many machines, the status row shows only their names and the values from 80% on.

## Built from

- **The layout** (`layouts/steeple.json`): Herdr's `main` layout inside a root `column`, with the work area, Overview and the Inbox as the children of a `stack` called `stage`. `layout.select` switches it.
- **`mods/steeple/`**: one mod for everything new, chosen by `props().part`: `status`, `overview`, `inbox`, `bar` (the tab row above both pages), and the dialogs `history` and `claude`. One mod, because only copies of the same mod share a module, and with it the readings. The `status` copy collects.
- **`mods/steeple-side/`**: Herdr's `sheet-side` with the Overview and Inbox rows. Its README says what changed and why.
- **`mods/steeple-tabs/`**: Herdr's `sheet-tabs` with the pinned pages in front. Its README says what changed.
- **Used as shipped**: `sheet-pane`, `files`, `changes`, `new-menu` and the icons in `workspace-chrome`.
- **Machines**: `exec("sh", …, { on: machine })` reads `/proc/stat`, `/proc/meminfo` and `df`. History comes from `sadf`, already averaged on the machine.
- **Codex limits**: the `rate_limits` lines Codex writes to `~/.codex/sessions`. They have timestamps, so the graph is complete from the start.
- **Claude limits**: Claude Code tells them only to its status line. **Show limits** on the card adds a small script as `statusLine` in `~/.claude/settings.json`, which notes them in `~/.local/state/steeple/claude-limits` and then runs the status line you had. The old settings stay next to it as `settings.json.before-steeple`. The limits count for the whole account, so one machine is enough to see them, but they update only when Claude Code runs on a machine with the script. The dialog adds it on all machines at once; if some lack it, the card says "from 1 of 2 machines".

## Watch out

- CPU, RAM and disk need Linux. In WSL they are those of WSL, not of Windows. Other machines still show their agents.
- Herdr stops a mod that computes for long. Average and filter on the machine, not while drawing.
- Claude's graph starts when the script is added. The time before is a dashed line from 0, because only the start and the first reading are known. One account per provider: limits from several machines are read as the same account.
- Antigravity and other subscriptions are not read yet.
- The forecast is the average pace of the window so far, nothing smarter.
- To remove the Claude script, put the old `statusLine` back and delete `~/.local/share/steeple` and `~/.local/state/steeple`.
- Built and tested with Herdr 0.1.21.

## Done when

- Overview opens, and a click on the space that is already active leaves it.
- Every machine Herdr knows has a card, and the numbers match `top` and `df` there.
- With no 5 hour limit anywhere, no card has such a graph.
- A pinned page stays as a tab after a restart, and a right-click on it unpins it.
- `herdr-app check` passes for `mods/steeple`, `mods/steeple-side` and `mods/steeple-tabs`, and `herdr-app status` shows no errors after switching through all ranges.
