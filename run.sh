#!/bin/sh
# Run from the repository or an unpacked submission. Never source local files.
set -eu
cd "$(dirname "$0")"
project=${MAPI_PROJECT:-mapi-v2}
if [ ! -e .env ] && [ -z "${MAPI_DB_PASSWORD:-}" ]; then
  # PostgreSQL keeps its original credentials when Compose reuses a volume.
  volumes=$(docker volume ls -q --filter "label=com.docker.compose.project=$project" \
    --filter "label=com.docker.compose.volume=mapi-data")
  if [ -n "$volumes" ]; then
    echo "기존 MAPI DB가 있지만 .env가 없습니다. 원래 설치 폴더와 설정을 확인하세요." >&2
    exit 1
  fi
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
docker compose -p "$project" up --build -d --wait
printf 'MAPI  http://127.0.0.1:%s/\n' "${MAPI_PORT:-8083}"
