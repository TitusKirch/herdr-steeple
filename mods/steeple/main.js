import { View, div } from 'gpui-kit';
import { ScrollHandle } from 'gpui-base';
import { checking, focused, panes, props, window } from 'herdr';
import { overviewShown, showWork } from './stage.js';
import { Collector, store } from './store.js';
import { statusRow } from './status.js';
import { inboxPage, overview } from './overview.js';
import { topBar } from './bar.js';
import { sessionsPage } from './sessions.js';
import { claudeDialog, historyDialog } from './setup.js';

// One mod for all of Steeple's own parts, because only copies of the same mod share what was
// read. `props.part`: status (also collects), overview, bar, and the dialogs history and claude.
export default class Steeple extends View {
  init(_props, cx) {
    this.part = props()?.part ?? 'overview';
    this.expanded = new Set();
    this.hover = null;
    this.scroll = ScrollHandle.new();
    this.focus = cx.focus_handle();
    this.machine = props()?.machines?.[0] ?? null;
    this.days = 30;
    if (this.part === 'status') this.collector = new Collector(cx);
    if (checking()) return;
    const page = ['overview', 'inbox', 'sessions'].includes(this.part);
    if (page) this.focus.focus();
    if (this.part === 'status' || page) {
      let version = -1,
        drawn = 0;
      cx.timer.every(1000, (cx) => {
        // Ages and "now" move on even when nothing new was read.
        if (
          window()?.visible === false ||
          (version === store.version && Date.now() - drawn < 20_000)
        )
          return;
        version = store.version;
        drawn = Date.now();
        cx.notify();
      });
    }
  }

  // A shortcut, the palette or a notification led to another terminal: show it.
  follow(cx) {
    const pane = focused()?.pane ?? null,
      before = this.pane;
    this.pane = pane;
    if (!overviewShown() || !before || !pane || pane === before) return;
    // The terminal before it just ended: nobody asked to go anywhere.
    if (!panes().some((p) => p.pane === before)) return;
    cx.timer.after(1, () => showWork());
  }

  render(cx) {
    switch (this.part) {
      case 'status':
        this.follow(cx);
        return statusRow(this);
      case 'bar':
        return topBar(props()?.page);
      case 'history':
        return historyDialog(this);
      case 'claude':
        return claudeDialog(this);
      case 'overview':
        return overview(this);
      case 'inbox':
        return inboxPage(this);
      case 'sessions':
        return sessionsPage(this);
      default:
        return div();
    }
  }
}
