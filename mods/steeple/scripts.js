// What Steeple runs on a machine. Plain sh plus awk, sed, grep and find, so nothing has to be
// installed there. Every script only reads, except the two setup scripts at the end, which run
// after the person confirmed a dialog.

// cpu counters, memory in kB, disk of / in kB, the machine's clock.
export const SAMPLE = `
[ -r /proc/stat ] && [ -r /proc/meminfo ] || { echo unsupported; exit 0; }
head -n 1 /proc/stat
awk '/^MemTotal:/ { t = $2 } /^MemAvailable:/ { a = $2 } END { print "mem", t, a }' /proc/meminfo
df -kP / | awk 'NR == 2 { print "disk", $3, $4 }'
`;

// sysstat's recordings as "<epoch> <busy %> <available kB>" ("-": not recorded). Averaged here
// already, because Herdr stops a mod that computes for long: every reading of the last day,
// hours up to a week back, quarters of a day before that.
export const HISTORY = `
command -v sadf >/dev/null 2>&1 || { echo missing; exit 0; }
echo installed
for dir in /var/log/sysstat /var/log/sa; do
  [ -d "$dir" ] || continue
  [ -n "$(find "$dir" -maxdepth 1 -type f -name 'sa[0-9]*' -mmin -15)" ] && echo recording
  for file in $(find "$dir" -maxdepth 1 -type f -name 'sa[0-9]*' ! -name '*.*' -mtime -32); do
    LC_ALL=C sadf -dU "$file" -- -u 2>/dev/null
    LC_ALL=C sadf -dU "$file" -- -r 2>/dev/null
  done
done | awk -F';' -v now="$(date +%s)" '
  /^recording/ { print; next }
  /^#/ {
    kind = ""
    for (i = 1; i <= NF; i++) {
      if ($i == "%idle") { idle = i; kind = "u" }
      if ($i == "%iowait") wait = i
      if ($i == "kbavail") { avail = i; kind = "r" }
    }
    next
  }
  kind == "" || NF < 8 { next }
  {
    age = now - $3
    step = age < 90000 ? 300 : age < 622800 ? 3600 : 21600
    at = int($3 / step) * step + (step > 300 ? step / 2 : 0)
    seen[at] = 1
    if (kind == "u") { cpu[at] += 100 - $idle - $wait; cpus[at]++ } else { ram[at] += $avail; rams[at]++ }
  }
  END { for (at in seen) printf "%d %s %s\\n", at, cpus[at] ? sprintf("%.1f", cpu[at] / cpus[at]) : "-", rams[at] ? sprintf("%d", ram[at] / rams[at]) : "-" }
' | sort -n
`;

// Both limit scripts print "<time> <window in minutes> <used %> <reset epoch>". Inside a window use
// only grows, so anything but a new high (parallel sessions repeat old numbers) is dropped here.
// Credit lines ("<time> credits <balance>"): parallel sessions report slightly different balances,
// so only the lowest of every 10 minutes is kept.
const NEW_HIGHS = `awk '
  $2 == "credits" {
    slot = substr($1, 1, 15)
    if (slot != was) { if (was != "") print at, "credits", low; was = slot; low = $3; at = $1 }
    else if ($3 + 0 < low + 0) { low = $3; at = $1 }
    next
  }
  { key = $2 " " int($4 / 600) } !(key in top) || $3 > top[key] { top[key] = $3; print }
  END { if (was != "") print at, "credits", low }
'`;

// Every change, drops too: Claude can reset a limit early and keep its reset time.
const CHANGES = `awk '{ key = $2 " " $4 } !(key in last) || $3 != last[key] { last[key] = $3; print }'`;

// Codex writes its limits, and the credits left once they are used up, with a timestamp into every
// session file. A zero balance comes with has_credits:false. $1: how many minutes back.
export const CODEX = `
dir="\${CODEX_HOME:-$HOME/.codex}"
[ -d "$dir" ] || exit 0
echo present
[ -d "$dir/sessions" ] || exit 0
find "$dir/sessions" -name '*.jsonl' -mmin "-$1" -exec grep -hF '"rate_limits":{' {} + 2>/dev/null |
  sed -nE -e h -e 's/^\\{"timestamp":"([^"]+)".*"rate_limits":\\{("limit_id":"codex",)?("limit_name":[^,]*,)?"primary":(\\{[^}]*\\}|null),"secondary":(\\{[^}]*\\}|null).*/\\1 \\4 \\5/p' \\
    -e g -e 's/^\\{"timestamp":"([^"]+)".*"rate_limits":\\{.*"credits":\\{"has_credits":(true|false),"unlimited":false,"balance":"?([0-9.]+)"?.*/\\1 credits \\3/p' |
  sort | awk '
    function field(json, name) { return match(json, "\\"" name "\\":[0-9.]+") ? substr(json, RSTART + length(name) + 3, RLENGTH - length(name) - 3) : "" }
    $2 == "credits" { print; next }
    { for (i = 2; i <= 3; i++) if ($i != "null") print $1, field($i, "window_minutes"), field($i, "used_percent"), field($i, "resets_at") }
  ' | awk 'NF == 4 || $2 == "credits"' | ${NEW_HIGHS}
`;

// Claude Code only tells its status line. Steeple's recorder keeps what it said.
export const CLAUDE = `
dir="\${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
[ -d "$dir" ] || exit 0
echo present
[ -f "$HOME/.local/share/steeple/claude-statusline.sh" ] && echo recording
file="\${XDG_STATE_HOME:-$HOME/.local/state}/steeple/claude-limits"
[ -f "$file" ] || exit 0
tail -n 8000 "$file" | awk 'NF == 5 { if ($2 != "-" && $3 != "-") print $1, 300, $2, $3; if ($4 != "-" && $5 != "-") print $1, 10080, $4, $5 }' | ${CHANGES}
`;

// Read only the requested intervals. Neither transcript text, identifiers
// nor arbitrary model names leave this machine. $1 is a file-age bound, $2 the
// viewer's UTC cutoffs (newest first), $3 the models with a known price.
// For History, $4 selects the intervals belonging to sessions and skips gaps.
export const TOKENS = String.raw`
export LC_ALL=C
scan() {
  [ -d "$1" ] || return 0
  echo "$2"
  find "$1" -name '*.jsonl' -type f -mmin "-$minutes" -exec sh -c '
    pattern=$1; shift
    grep $text -hE "$pattern" "$@" || [ "$?" = 1 ]
  ' sh "$3" {} + 2>/dev/null || echo failed
}
text=
echo ok | grep -a ok >/dev/null 2>&1 && text=-a
export text
minutes=$1
codex=$CODEX_HOME
claude=$CLAUDE_CONFIG_DIR
[ -n "$codex" ] || codex="$HOME/.codex"
[ -n "$claude" ] || claude="$HOME/.claude"
{
  pattern='"type":"(session_meta|turn_context|token_count)"'
  scan "$codex/sessions" codex "$pattern"
  scan "$codex/archived_sessions" codex "$pattern"
  scan "$claude/projects" claude '"type":"assistant"'
} | awk -v cuts="$2" -v models="$3" -v keep="$4" '
  BEGIN {
    n = split(cuts, cut, ",")
    count = split(models, model, ",")
    for (i = 1; i <= count; i++) known[model[i]] = 1
  }
  function field(s, k,     start, len) {
    start = index(s, "\"" k "\":\"")
    if (!start) return ""
    s = substr(s, start + length(k) + 4, 128)
    len = index(s, "\"")
    return len ? substr(s, 1, len - 1) : ""
  }
  function number(s, k,     start, value) {
    start = index(s, "\"" k "\":")
    if (!start) return 0
    value = substr(s, start + length(k) + 3, 24)
    return match(value, /^[0-9]+[,}]/) ? substr(value, 1, RLENGTH - 1) + 0 : 0
  }
  function bucket(stamp,    lo, hi, mid, t, frac) {
    if (length(stamp) < 20 || substr(stamp, length(stamp)) != "Z") return -1
    frac = substr(stamp, 20, 1) == "." ? substr(stamp, 21, length(stamp) - 21) : ""
    t = substr(stamp, 1, 19) "." substr(frac "000", 1, 3) "Z"
    if (t >= cut[1] || t < cut[n]) return -1
    lo = 2; hi = n
    while (lo < hi) {
      mid = int((lo + hi) / 2)
      if (t >= cut[mid]) hi = mid
      else lo = mid + 1
    }
    return substr(keep, lo - 1, 1) == "0" ? -1 : lo - 2
  }
  function record(day, m, fresh, read, out, write, hour,    tier, key) {
    if (fresh < 0 || write < 0 || fresh + read + out + write + hour == 0) return
    sub(/-[0-9][0-9][0-9][0-9]-?[0-9][0-9]-?[0-9][0-9]$/, "", m)
    if (!(m in known)) m = "unknown"
    tier = (source == "codex" && fresh + read + write > 272000) ||
           (m == "claude-haiku-5-5" && fresh + read + write + hour > 100000)
    key = day " " source " " m " " tier
    a[key] += fresh; b[key] += read; c[key] += out; d[key] += write; e[key] += hour
  }
  /^failed$/ { failed = 1; next }
  /^(claude|codex)$/ { source = $0; print; next }
  !/^\{/ || !/\}$/ { next }
  source == "codex" {
    kind = field($0, "type")
    if (kind == "session_meta") { session = field($0, "id"); current = ""; previous = ""; next }
    if (kind == "turn_context") { current = field($0, "model"); next }
    if (kind != "event_msg" || !index($0, "\"type\":\"token_count\"")) next
    stamp = field($0, "timestamp")
    at = index($0, "\"last_token_usage\":{")
    if (!at) next
    usage = substr($0, at)
    # A limit update can repeat an unchanged running total.
    pos = index($0, "\"total_token_usage\":{")
    total = pos ? number(substr($0, pos), "total_tokens") : 0
    if (total && total == previous) next
    previous = total
    day = bucket(stamp)
    if (day < 0) next
    input = number(usage, "input_tokens")
    read = number(usage, "cached_input_tokens")
    write = number(usage, "cache_write_input_tokens")
    out = number(usage, "output_tokens")
    if (seen[session, stamp, total, input, out]++) next
    record(day, current, input - read - write, read, out, write, 0)
    next
  }
  source == "claude" {
    at = index($0, "\"message\":{")
    pos = index($0, "\"usage\":{")
    if (!at || !pos) next
    usage = substr($0, pos)
    msg = substr($0, at)
    id = field(msg, "id")
    request = field($0, "requestId")
    # Claude repeats one usage record for several blocks of one response.
    if (id == "" || seen[id, request]++) next
    day = bucket(field($0, "timestamp"))
    if (day < 0) next
    write = number(usage, "cache_creation_input_tokens")
    hour = number(usage, "ephemeral_1h_input_tokens")
    record(day, field(msg, "model"), number(usage, "input_tokens"),
      number(usage, "cache_read_input_tokens"), number(usage, "output_tokens"), write - hour, hour)
  }
  END {
    if (failed) exit 1
    for (k in a) printf "%s %.0f %.0f %.0f %.0f %.0f\n", k, a[k], b[k], c[k], d[k], e[k]
    print "done"
  }
'
`;

// The status line command itself: "<epoch> <5h used> <5h reset> <week used> <week reset>".
export const CLAUDE_STATUSLINE = `#!/bin/sh
# Written by Steeple (https://github.com/TitusKirch/herdr-steeple). Claude Code runs this as its
# status line. It notes the limits Claude Code reports and then runs the status line you had.
input=$(cat)
dir="\${XDG_STATE_HOME:-$HOME/.local/state}/steeple"
file="$dir/claude-limits"
limits=$(printf '%s' "$input" | tr -d ' \\n\\t' | sed -n 's/.*"rate_limits":{\\(.*\\)/\\1/p')
field() { printf '%s' "$limits" | grep -oE "\\"$1\\":\\{[^}]*\\}" | head -n 1 | sed -nE "s/.*\\"$2\\":([0-9.]+).*/\\1/p"; }
if [ -n "$limits" ]; then
  now=$(printf '%s|%s|%s|%s' "$(field five_hour used_percentage)" "$(field five_hour resets_at)" "$(field seven_day used_percentage)" "$(field seven_day resets_at)" | awk -F'|' '{ for (i = 1; i <= 4; i++) printf "%s%s", ($i == "" ? "-" : $i), (i < 4 ? " " : "") }')
  if [ "$now" != "- - - -" ]; then
    mkdir -p "$dir"
    last=$(tail -n 1 "$file" 2>/dev/null | cut -d' ' -f2-)
    [ "$now" = "$last" ] || printf '%s %s\\n' "$(date +%s)" "$now" >> "$file"
    if [ "$(wc -l < "$file" 2>/dev/null || echo 0)" -gt 8000 ]; then
      tail -n 4000 "$file" > "$file.$$" && mv "$file.$$" "$file"
    fi
  fi
fi
before="$HOME/.local/share/steeple/claude-statusline-before"
[ -s "$before" ] && printf '%s' "$input" | sh -c "$(cat "$before")"
exit 0
`;

// $1: days to keep. Runs in a terminal the person sees, so sudo can ask for a password.
export const SETUP_SYSSTAT = `
days=$1
run() { printf '\\n\\033[2m$ %s\\033[0m\\n' "$*"; "$@"; }
root() { if [ "$(id -u)" = 0 ]; then run "$@"; else run sudo "$@"; fi; }
finish() { printf '\\n%s\\nYou can close this tab.\\n' "$1"; exit "$2"; }
echo "Steeple: keep CPU and RAM history with sysstat for $days days"
if ! command -v sadf >/dev/null 2>&1; then
  if command -v apt-get >/dev/null 2>&1; then root apt-get update && root env DEBIAN_FRONTEND=noninteractive apt-get install -y sysstat
  elif command -v dnf >/dev/null 2>&1; then root dnf install -y sysstat
  elif command -v pacman >/dev/null 2>&1; then root pacman -S --needed sysstat
  elif command -v zypper >/dev/null 2>&1; then root zypper install -y sysstat
  else finish "No known package manager here. Install sysstat yourself, then start this again." 1; fi
  command -v sadf >/dev/null 2>&1 || finish "sysstat was not installed." 1
fi
for conf in /etc/sysstat/sysstat /etc/sysconfig/sysstat /etc/conf.d/sysstat; do
  [ -f "$conf" ] || continue
  root sed -i -e "s/^HISTORY=.*/HISTORY=$days/" -e "s/^COMPRESSAFTER=.*/COMPRESSAFTER=$((days + 2))/" "$conf"
done
[ -f /etc/default/sysstat ] && root sed -i 's/^ENABLED=.*/ENABLED="true"/' /etc/default/sysstat
if [ -d /run/systemd/system ]; then
  root systemctl enable --now sysstat || finish "The recorder did not start." 1
  root systemctl start sysstat-collect.timer || finish "The recorder did not start." 1
  root systemctl start sysstat-collect.service
else
  finish "sysstat is installed, but without systemd here you have to start its recorder yourself (cron: /usr/lib/sysstat/sa1 1 1 every 10 minutes)." 1
fi
finish "Done. One reading every 10 minutes from now on." 0
`;

// $1: the recorder, $2: settings.json as it should be, $3: the status line command to keep,
// $4: "same" when the recorder already was the status line, so the kept command stays.
export const SETUP_CLAUDE = `
set -e
config="\${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
share="$HOME/.local/share/steeple"
mkdir -p "$share"
printf '%s' "$1" > "$share/claude-statusline.sh"
chmod 755 "$share/claude-statusline.sh"
[ "$4" = same ] || printf '%s' "$3" > "$share/claude-statusline-before"
if [ -f "$config/settings.json" ] && [ "$4" = new ]; then cp -p "$config/settings.json" "$config/settings.json.before-steeple"; fi
printf '%s' "$2" > "$config/settings.json"
`;
export const READ_CLAUDE_SETTINGS = `
config="\${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
if [ -f "$config/settings.json" ]; then cat "$config/settings.json"; else echo '{}'; fi
`;
