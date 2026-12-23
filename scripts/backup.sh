#!/bin/sh
# Daily backup of the local MAPI database on macOS. See OPERATIONS.md.
#   sh scripts/backup.sh install | now | status | uninstall
set -eu
umask 077
PATH="$PATH:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin"
project=mapi-v2
dir=$HOME/mapi-backups
keep=30
label=io.github.zohijin-k.mapi.backup
plist="$HOME/Library/LaunchAgents/$label.plist"
# launchd cannot read the Desktop or Documents folders, so it runs a copy.
installed="$HOME/Library/Application Support/MAPI/backup.sh"

backups() { # newest first; only files this script names
  ls -1r "$dir" 2>/dev/null |
    grep -E '^mapi-[0-9]{4}-[0-9]{2}-[0-9]{2}\.dump$' || true
}
log() {
  printf '%s %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$1" >>"$dir/backup.log"
  tail -n 500 "$dir/backup.log" >"$dir/.log.$$" && mv "$dir/.log.$$" "$dir/backup.log"
}
notify() { # at most once a day
  [ "$(cat "$dir/.notified" 2>/dev/null || true)" = "$(date +%F)" ] && return 0
  date +%F >"$dir/.notified"
  app="$HOME/Applications/MAPI.app/Contents"
  # Older apps do not know this option and would open a second menu.
  if /usr/libexec/PlistBuddy -c 'Print :MAPIBackupAlert' "$app/Info.plist" >/dev/null 2>&1; then
    limited 15 "$app/MacOS/MAPI" --backup-alert "$1" >/dev/null 2>&1 && return 0
  fi
  osascript -e "display notification \"$1\" with title \"MAPI 백업\"" >/dev/null 2>&1 || true
}
fail() {
  log "실패: $1"
  echo "백업 실패: $1" >&2
  # Docker is often off for a while. Speak up only after two days without one.
  [ -f "$dir/.since" ] || touch "$dir/.since"
  recent=$(find "$dir" -maxdepth 1 \( -name 'mapi-*.dump' -o -name .since \) -mmin -2880)
  [ -n "$recent" ] || notify "이틀 넘게 백업하지 못했습니다. Docker가 켜져 있는지 확인하세요."
  exit 1
}
# limited SECONDS COMMAND: a hung command would otherwise block every later run.
limited() { perl -e 'alarm shift; exec @ARGV or exit 127' "$@"; }

backup() {
  mkdir -p "$dir"
  chmod 700 "$dir"
  today="mapi-$(date +%F).dump"
  if [ "$1" = run ] && [ -f "$dir/$today" ]; then return 0; fi
  part="$dir/.partial.$$"
  trap 'rm -f "$part" "$part.list"' EXIT
  trap 'exit 1' HUP INT TERM

  db=$(limited 300 docker ps -q --filter "label=com.docker.compose.project=$project" \
    --filter "label=com.docker.compose.service=db" 2>/dev/null) || fail "Docker에 연결할 수 없음"
  [ -n "$db" ] || fail "$project DB가 실행 중이 아님"
  limited 300 docker exec "$db" pg_dump -U mapi -Fc mapi >"$part" 2>/dev/null || fail "pg_dump 오류"
  # Read the whole archive back, not just its table of contents.
  limited 300 docker exec -i "$db" pg_restore -f /dev/null <"$part" 2>/dev/null || fail "백업 파일을 끝까지 읽을 수 없음"
  limited 300 docker exec -i "$db" pg_restore -l <"$part" >"$part.list" 2>/dev/null || fail "백업 목록을 읽을 수 없음"
  grep -q 'TABLE DATA public observation ' "$part.list" || fail "백업에 점검 기록이 없음"

  size=$(wc -c <"$part" | tr -d ' ')
  previous=$(backups | grep -vx "$today" | head -n 1 || true)
  mv "$part" "$dir/$today"
  log "성공: $today ($size bytes)"
  if [ -n "$previous" ] && [ $((size * 2)) -lt "$(wc -c <"$dir/$previous")" ]; then
    # History only grows. A sudden drop may mean an empty or replaced database.
    log "주의: 이전 백업보다 절반 넘게 작아 오래된 백업을 지우지 않음"
    notify "새 백업이 이전보다 크게 작습니다. 점검 기록이 남아 있는지 확인하세요."
    return 0
  fi
  backups | tail -n +$((keep + 1)) | while IFS= read -r old; do rm -f "$dir/$old"; done
}

case ${1:-} in
run | now)
  backup "$1"
  if [ "$1" = now ]; then echo "$dir/$today"; fi
  ;;
install)
  [ "$(uname)" = Darwin ] || { echo "macOS에서만 설치할 수 있습니다." >&2; exit 1; }
  mkdir -p "$(dirname "$installed")" "$(dirname "$plist")"
  cp "$0" "$installed.new" && mv "$installed.new" "$installed"
  cat >"$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/sh</string><string>-c</string>
    <string>exec /bin/sh "\$HOME/Library/Application Support/MAPI/backup.sh" run</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>StartInterval</key><integer>3600</integer>
  <key>ProcessType</key><string>Background</string>
</dict>
</plist>
PLIST
  launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
  launchctl bootstrap "gui/$(id -u)" "$plist"
  echo "자동 백업을 켰습니다. 저장 위치: $dir"
  ;;
uninstall)
  launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
  rm -f "$plist" "$installed"
  echo "자동 백업을 껐습니다. 백업 파일은 $dir 에 그대로 있습니다."
  ;;
status)
  if launchctl print "gui/$(id -u)/$label" >/dev/null 2>&1; then echo "자동 백업: 켜짐"; else echo "자동 백업: 꺼짐"; fi
  echo "저장 위치: $dir ($(backups | wc -l | tr -d ' ')개)"
  tail -n 3 "$dir/backup.log" 2>/dev/null || true
  ;;
*)
  echo "사용법: sh scripts/backup.sh install | now | status | uninstall" >&2
  exit 2
  ;;
esac
