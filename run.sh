#!/bin/sh
# Run from the repository or an unpacked submission. Never source local files.
set -eu
cd "$(dirname "$0")"
if [ ! -e .env ]; then
  password=$(openssl rand -hex 24)
  (umask 077; set -C; printf 'MAPI_DB_PASSWORD=%s\n' "$password" >.env)
fi
if [ ! -f build/libs/mapi.jar ] || [ "${1:-}" = "--build" ]; then
  ./gradlew bootJar
fi
if [ -f monitor.local ]; then
  MAPI_MONITOR_ROUTES=$(awk 'NF && !/^[[:space:]]*#/ {sub(/\r$/, ""); printf "%s%s",sep,$0; sep=";"}' monitor.local)
  export MAPI_MONITOR_ROUTES
fi
docker compose -p "${MAPI_PROJECT:-mapi-v2}" up --build -d --wait
printf 'MAPI  http://127.0.0.1:%s/\n' "${MAPI_PORT:-8083}"
