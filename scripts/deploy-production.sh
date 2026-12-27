#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "${BASH_SOURCE[0]}")/.."
test -f .env || { echo 'Missing .env' >&2; exit 1; }
test -z "$(git status --porcelain)" || { echo 'Working tree is not clean; resolve it before deploying.' >&2; exit 1; }
command -v pg_dump >/dev/null
command -v pm2 >/dev/null
set -a
. ./.env
set +a
npm run production:preflight
: "${BACKUP_DIR:?Set BACKUP_DIR to the production backup directory}"
: "${HEALTHCHECK_URL:?Set HEALTHCHECK_URL to the HTTPS readiness URL}"
case "$HEALTHCHECK_URL" in https://*) ;; *) echo 'HEALTHCHECK_URL must use HTTPS.' >&2; exit 1;; esac
pm2 describe "${PM2_PROCESS_NAME:-Eeman - Meats}" >/dev/null
case "$BACKUP_DIR" in /*) ;; *) echo 'BACKUP_DIR must be absolute.' >&2; exit 1;; esac
mkdir -p "$BACKUP_DIR"
backup="$BACKUP_DIR/eeman-predeploy-$(date -u +%Y%m%dT%H%M%SZ).dump"
test ! -e "$backup" || { echo 'Backup target already exists.' >&2; exit 1; }
pg_dump "${DATABASE_URL%%\?*}" --format=custom --file="$backup"
test -s "$backup"
echo "Database backup created: $backup"
npm ci --include=dev
npm run db:generate
npm run db:validate
npm run db:migrate
pm2 restart "${PM2_PROCESS_NAME:-Eeman - Meats}" --update-env
curl --fail --silent --show-error --max-time 20 "$HEALTHCHECK_URL"
echo 'Deployment finished. Verify admin login, readiness and the intended database.'
