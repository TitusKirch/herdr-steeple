# steeple-side

Herdr 0.1.21's own sidebar, the `sheet-side` mod, with a few small changes. It is licensed under Apache-2.0 (see [LICENSE](LICENSE)), unlike the rest of this repository.

Why a copy: a layout can use a shipped mod but not change it, and one mod can't import another. Clicking the space or agent that is already active changes nothing, so only the sidebar itself can know that the person wants to leave Overview.

What differs from the original:

- `stage.js` is new. It shows Overview, the Inbox or the terminals, and keeps which pages are pinned to the tab row.
- `main.js` has the Overview and Inbox rows (`part: "nav"`): the Inbox with what waits and what finished, both with a pin on hover. `inbox.svg` and `pin.svg` are new.
- `spaces.js`, `agents.js` and `menus.js` select through `go()` from `stage.js`, and highlight nothing while Overview is shown.
- Its own popups open `steeple-side` instead of `sheet-side`.

To take over a newer version, copy `~/.config/herdr-app/mods/sheet-side` from a fresh Herdr and make these changes again.
