# steeple-tabs

Herdr 0.1.21's own tab row, the `sheet-tabs` mod, with two small changes. It is licensed under Apache-2.0 (see [LICENSE](LICENSE)), unlike the rest of this repository.

Why a copy: a layout can use a shipped mod but not change it, and one mod can't import another. Pinned Overview and Inbox tabs have to sit in the row above the terminals.

What differs from the original:

- `stage.js` is new, the same file as in `steeple` and `steeple-side`. It shows Steeple's pages and keeps which are pinned.
- `main.js` puts the pinned pages before the terminals' tabs. A click shows the page, a right-click unpins it. The Inbox tab's dot leaves out finished agents marked seen. Its own popup opens `steeple-tabs` instead of `sheet-tabs`.

To take over a newer version, copy `~/.config/herdr-app/mods/sheet-tabs` from a fresh Herdr and make these changes again.
