# Production operations

## Database backup

Run as `server-clients` from the backend directory. The production `.env` is never printed.

```bash
set -a; . ./.env; set +a
dump_url=${DATABASE_URL%%\?*}
pg_dump "$dump_url" --format=custom --file=/home/server-clients/Eeman-Meats/backups/eeman_api-$(date +%Y%m%d-%H%M%S).dump
```

## Migration rollback

Prisma migrations are forward-only. Before applying a migration, take a custom-format backup. To restore a backup during an approved incident window:

```bash
set -a; . ./.env; set +a
dump_url=${DATABASE_URL%%\?*}
pg_restore --clean --if-exists --no-owner --dbname="$dump_url" /path/to/backup.dump
pm2 restart "Eeman - Meats"
```

Do not run a restore against production without confirming the backup file, target database, and incident approval.

## Deployment verification

```bash
npm ci
npm run db:generate
npm run db:migrate
pm2 restart "Eeman - Meats"
curl -fsS https://api.hextorq.tech/eeman-meats/health
```

## Scheduled monitoring and backups

The repository includes `scripts/production-backup.sh` and `scripts/health-monitor.sh`. Configure `BACKUP_RETENTION_DAYS`, `HEALTHCHECK_URL`, and an optional `ALERT_WEBHOOK_URL` in the ignored production `.env`. Recommended cron entries for `server-clients` are:

```cron
0 2 * * * /home/server-clients/Eeman-Meats/Eeman-Meats-Backend/scripts/production-backup.sh >> /home/server-clients/Eeman-Meats/logs/backup.log 2>&1
*/5 * * * * /home/server-clients/Eeman-Meats/Eeman-Meats-Backend/scripts/health-monitor.sh
```

The monitor records successes and failures locally. It only sends an external alert when `ALERT_WEBHOOK_URL` is explicitly configured.
