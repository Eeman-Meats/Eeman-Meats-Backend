#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"
set -a
. ./.env
set +a

BACKUP_DIR="${BACKUP_DIR:-/home/server-clients/Eeman-Meats/backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
mkdir -p "$BACKUP_DIR"
dump_url="${DATABASE_URL%%\?*}"
stamp="$(date -u +%Y%m%d-%H%M%S)"
target="$BACKUP_DIR/eeman_api-$stamp.dump"

pg_dump "$dump_url" --format=custom --file="$target"
test -s "$target"
find "$BACKUP_DIR" -type f -name 'eeman_api-*.dump' -mtime "+$RETENTION_DAYS" -delete
printf '%s backup.created file=%s\n' "$(date -u +%FT%TZ)" "$target"
