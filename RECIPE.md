# Steeple

Herdr's own look, plus one page that shows every machine, every agent and how long your subscriptions will last.

![Steeple](preview.png)

This file is the brief: enough to build Steeple from an empty folder. The files next to it are one build of it. If they don't work on your Herdr, or you want it different, build it again from here.

## What you see

Two views and a status row. No title bar.

1. **The sidebar**, 268px, is Herdr's: search, Spaces by machine, Agents by status. An **Overview** row sits between the search and Spaces. The footer is gone, the status row has its buttons.
2. **Work** is Herdr's: tabs, terminals with their headers, Files and Changes on the right.
3. **Overview** takes the place of the tabs and terminals. A title (20px), a time range (1h, 24h, 7d, 30d) and a Grid/Table switch.
   - **Grid**: one card per machine with CPU and RAM as small graphs (40px), disk as a bar with the free space, then its agents. Below, one card per subscription with a graph per limit window. Two columns, three from three machines on. Cards are 11px round with a 1px border and 12px apart.
   - **Table**: the same as two tables, Machines and Limits, with 52px rows and 28px graphs.
4. **The status row**, 32px, across the whole window: how many agents need you, work or are done; CPU, RAM and disk per machine; each subscription's windows and its next reset; settings.

All colors come from the theme. Graphs use `accent`. From 80% on, numbers and graphs turn to `working`.

## How it behaves

- A click on Overview shows it. A click on any space, agent or tab, even the active one, goes back to the terminals. So does a shortcut that selects another terminal. Keys typed in Overview reach no terminal.
- CPU, RAM and disk are read every 15 seconds, every 60 while the window is hidden. The last hour is kept across restarts.
- Longer ranges come from [sysstat](https://github.com/sysstat/sysstat) on each machine. The range switch shows once one machine has it or there are limits to show. Others say "Last hour only" with a **Keep history** button. Its dialog asks for 7 or 30 days and opens a terminal that installs and starts sysstat, so you see each command and type your own password.
- A recorder that started inside the range shows its graph from there on, with "since Sun". sysstat writes only every 10 minutes, so Steeple adds its own readings before the first and after the last one: a new graph shows at once and keeps moving. A machine that is away shows when it was last seen.
- A limit graph runs from the start of its window to the reset. The dashed line carries the average pace on. If it hits 100% before the reset, it turns to `working` and the card says "Runs out Saturday".
- The range is for limits too. If it is shorter than the window, the graph zooms in: it shows what was used in that time, starting at 0, and says "+6% in 24h". 7d and 30d show the whole window with the forecast.
- Only windows an account has are shown. The 5 hour column goes away when no subscription has one; otherwise the ones without say "No 5h limit".
- Pointing at a graph shows the value and the time there.
- With many machines, the status row shows only their names and the values from 80% on.

## Built from

- **The layout** (`layouts/steeple.json`): Herdr's `main` layout inside a root `column`, with the work area and Overview as the two children of a `stack` called `stage`. `layout.select` switches it.
- **`mods/steeple/`**: one mod for everything new, chosen by `props().part`: `status`, `overview`, `bar` (the tab row above Overview), and the dialogs `history` and `claude`. One mod, because only copies of the same mod share a module, and with it the readings. The `status` copy collects.
- **`mods/steeple-side/`**: Herdr's `sheet-side` with the Overview row. Its README says what changed and why.
- **Used as shipped**: `sheet-tabs`, `sheet-pane`, `files`, `changes`, `new-menu` and the icons in `workspace-chrome`.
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
- With no 5 hour limit anywhere, the table has no such column.
- `herdr-app check` passes for `mods/steeple` and `mods/steeple-side`, and `herdr-app status` shows no errors after switching through all ranges.
