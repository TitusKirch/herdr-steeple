import { div } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { closeOverlay, exec, props, theme } from 'herdr';
import { go } from './stage.js';
import { machineName, refresh } from './store.js';
import {
  CLAUDE_STATUSLINE,
  READ_CLAUDE_SETTINGS,
  SETUP_CLAUDE,
  SETUP_SYSSTAT
} from './scripts.js';
import { button, segmented } from './components.js';

const close = () => closeOverlay(props().overlay);
const COMMAND = 'sh ~/.local/share/steeple/claude-statusline.sh';

function frame(t, title, text, rows, buttons) {
  return v_flex()
    .w_full()
    .p(20)
    .gap(14)
    .bg(t.popover)
    .text_size(13)
    .text_color(t.foreground)
    .child(div().text_size(15).font_semibold().child(title))
    .child(div().text_color(t.muted).line_height(1.5).child(text))
    .children(rows)
    .child(h_flex().pt(4).gap(8).justify_end().children(buttons));
}
const row = (label, control) =>
  h_flex().items_center().justify_between().child(label).child(control);

const ALL = '*';
function machineRow(t, view, all = false) {
  const names = props().machines;
  if (names.length < 2) return [];
  const id = (name) => name ?? '';
  const choices = names
    .slice(0, 4)
    .map((name) => ({ id: id(name), name: machineName(name) }));
  if (all) choices.unshift({ id: ALL, name: 'All' });
  view.chosen ??= all ? ALL : id(view.machine);
  return [
    row(
      'Machine',
      segmented(t, 'machine', choices, view.chosen, (chosen, cx) => {
        view.chosen = chosen;
        view.machine = names.find((name) => id(name) === chosen) ?? null;
        cx.notify();
      })
    )
  ];
}

export function historyDialog(view) {
  const t = theme(),
    where = view.machine ?? 'this computer';
  return frame(
    t,
    `Keep history on ${where}`,
    'Installs sysstat, which saves CPU and RAM every 10 minutes, even when Herdr is closed. The graphs fill up from now on.',
    [
      ...machineRow(t, view),
      row(
        'Keep for',
        segmented(
          t,
          'days',
          [
            { id: 7, name: '7 days' },
            { id: 30, name: '30 days' }
          ],
          view.days,
          (days, cx) => {
            view.days = days;
            cx.notify();
          }
        )
      ),
      div()
        .text_size(12)
        .text_color(t.muted)
        .line_height(1.5)
        .child(
          'Opens a terminal, so you see every command and can enter your password.'
        )
    ],
    [
      button(t, 'cancel', 'Cancel', close),
      button(
        t,
        'open',
        'Open terminal',
        () => {
          close();
          refresh();
          go('space.new', {
            name: 'Keep history',
            tab: 'sysstat',
            machine: view.machine ?? '',
            argv: ['sh', '-c', SETUP_SYSSTAT, 'sh', String(view.days)]
          });
        },
        { primary: true }
      )
    ]
  );
}

export function claudeDialog(view) {
  const t = theme(),
    names = props().machines;
  return frame(
    t,
    'Show Claude limits',
    'Claude Code tells its limits only to its status line. This adds a small script that notes them. A status line you already have keeps working.',
    [
      ...machineRow(t, view, true),
      div()
        .text_size(12)
        .line_height(1.5)
        .text_color(view.failed ? t.blocked : t.muted)
        .child(
          view.failed ??
            'The limits count for your whole account. They update when you use Claude Code on a machine with the script. Changes statusLine in ~/.claude/settings.json and keeps a copy.'
        )
    ],
    [
      button(t, 'cancel', 'Cancel', close),
      button(
        t,
        'add',
        'Add script',
        (_e, cx) =>
          cx.spawn(async (cx) => {
            const failed = [];
            for (const name of view.chosen === ALL ? names : [view.machine]) {
              try {
                await addClaude(name);
              } catch (error) {
                failed.push(`${machineName(name)}: ${error.message ?? error}`);
              }
            }
            refresh();
            if (!failed.length) return close();
            view.failed = failed.join('\n');
            cx.notify();
          }),
        { primary: true }
      )
    ]
  );
}

async function addClaude(on) {
  const read = await exec('sh', ['-c', READ_CLAUDE_SETTINGS], { on });
  let config;
  try {
    config = JSON.parse(read.stdout);
  } catch {
    throw new Error(
      'settings.json there is not valid JSON. Nothing was changed.'
    );
  }
  const before = config.statusLine?.command ?? '';
  const keep = before === COMMAND ? null : before;
  config.statusLine = {
    ...config.statusLine,
    type: 'command',
    command: COMMAND
  };
  const result = await exec(
    'sh',
    [
      '-c',
      SETUP_CLAUDE,
      'sh',
      CLAUDE_STATUSLINE,
      `${JSON.stringify(config, null, 2)}\n`,
      keep ?? '',
      keep === null ? 'same' : 'new'
    ],
    { on }
  );
  if (result.code !== 0)
    throw new Error(
      result.stderr.trim() || 'Could not write the script there.'
    );
}
