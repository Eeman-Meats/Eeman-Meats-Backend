# Deployment and operations

The current `api.hextorq.tech/eeman-meats` service and Vercel admin have been used for staging. Do not call them production until the owner has identified a separate production database, domain, admin account, persistent uploads and environment. Never run the destructive integration suite against a shared database. Configure production secrets only in the VPS environment or deployment provider, not in Git or browser variables. Rotate the database password previously shared in conversation before production.

## Production preparation

1. Identify and back up the exact production database and persistent uploads directory; rehearse restoring each into an isolated environment. Configure a unique `JWT_SECRET`, explicit HTTPS `CORS_ORIGINS`, absolute `UPLOAD_DIR`, `NODE_ENV=production`, `OFFAL_TEST_MODE=false`, `BACKUP_DIR`, and the production `/ready` URL in the ignored `.env`. Do not set `TEST_CLOCK_NOW` or `ALLOW_REMOTE_TEST_DATABASE`.
2. Provision HTTPS and a reverse proxy for the chosen API domain. Strip the configured `/eeman-meats` prefix consistently for HTTP, uploads and the `/api/v1/offal/live` WebSocket upgrade; restrict the backend listener/network separately. Preserve uploads across releases.
3. In Vercel configure `NEXT_PUBLIC_API_BASE_URL` for each environment. It is public and bundled at build time, so redeploy after changing it. Confirm the live browser calls the intended API. Vercel currently hosts the admin; deploying a second frontend on the VPS is not required unless explicitly chosen.
4. Confirm real admin access, payment deferrals, alert routing, backup retention and staging tests before accepting real orders. The temporary offal override is for testing only.

## Release

From a clean checkout at the reviewed commit, with the intended production `.env` and PM2 process already provisioned:

```bash
npm run production:preflight
bash scripts/deploy-production.sh
```

The preflight checks obvious configuration mistakes but cannot prove a database is the intended production database or that backups and storage are safe. The script creates a PostgreSQL dump before migrations, installs dependencies, applies forward-only migrations, restarts the existing named PM2 process, and calls the configured HTTPS readiness URL. It does not deploy the Vercel frontend, provision a proxy or HTTPS, back up uploaded images, or automatically roll back a failed release. Confirm all of those independently. Shell-sourceable `.env` values containing spaces or special characters must be quoted.

## Health, logs, and monitoring

`/health` is a process liveness endpoint; `/ready` also checks database connectivity and returns no database credentials. Both are unauthenticated and should be monitored. Use the actual PM2 home and name configured on the host, for example `HOME=/home/server-clients pm2 logs "Eeman - Meats" --lines 100`. Existing `scripts/health-monitor.sh` and `scripts/production-backup.sh` are optional helpers; inspect local host changes and verify their schedules and retention before enabling them. Alerts require an explicitly configured destination. Monitor disk space and backups of persistent uploads separately.

## Rollback

Record the old Git commit, backup path, PM2 configuration, frontend deployment ID and migration status before release. A code rollback is safe only when the old code is compatible with the current database schema. Deploy that reviewed commit using a clean release checkout, regenerate its client, restart its PM2 process and verify `/ready`; on Vercel select the previously verified deployment and verify its configured API target. Migrations are not automatically reversed. If a migration is incompatible, prepare a forward corrective migration or restore a verified backup into a separate database and plan the recovery with the operator. A database restore overwrites data and may affect other schemas: verify the exact target, scope, recovery point and impact before any restore. Never execute a blanket `pg_restore --clean` against the shared database.

## Caching

Product images use unique upload names; changing the product image URL changes the resource requested. Product and order APIs should not be served from an uncontrolled shared cache. Vercel deployments and public environment variable changes require a rebuild; confirm the browser has fetched the new deployment. CDN caches, if later added, require explicit invalidation rules.
