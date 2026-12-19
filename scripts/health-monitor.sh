#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"
set -a
[ ! -f ./.env ] || . ./.env
set +a

HEALTHCHECK_URL="${HEALTHCHECK_URL:-https://api.hextorq.tech/eeman-meats/health}"
ALERT_WEBHOOK_URL="${ALERT_WEBHOOK_URL:-}"
LOG_DIR="${MONITOR_LOG_DIR:-/home/server-clients/Eeman-Meats/logs}"
mkdir -p "$LOG_DIR"
log_file="$LOG_DIR/health-monitor.log"

if body="$(curl --fail --silent --show-error --max-time 15 "$HEALTHCHECK_URL")" && grep -q '"ok"[[:space:]]*:[[:space:]]*true' <<<"$body"; then
  printf '%s health.ok url=%s\n' "$(date -u +%FT%TZ)" "$HEALTHCHECK_URL" >> "$log_file"
  exit 0
fi

message="Eeman API health check failed: $HEALTHCHECK_URL"
printf '%s health.failed message=%s\n' "$(date -u +%FT%TZ)" "$message" >> "$log_file"
if [ -n "$ALERT_WEBHOOK_URL" ]; then
  curl --fail --silent --show-error --max-time 15 -X POST -H 'Content-Type: application/json' --data "{\"text\":\"$message\"}" "$ALERT_WEBHOOK_URL" >/dev/null || true
fi
exit 1
