# AWS EC2 deployment

This production shape targets the Ubuntu EC2 instance and the EBS volume mounted at `/data` (currently `nvme1n1`). The Git checkout, releases, and Docker data stay on `/data`; `/etc` contains only host configuration and systemd units. Docker runs PostgreSQL, Redis, and Nginx. The Node API and admin web server run directly on the host as `dynamic-api` and `dynamic-web` without sudo or Docker access.

## Network and storage

Internet `:80/:443` reaches Nginx. Nginx proxies `/health` and `/api/v1/` to API `127.0.0.1:3310`, and `/` to the admin production server `127.0.0.1:5317`. PostgreSQL `5432` and Redis `6379` use host networking but bind to loopback; never open them in the security group.

Before cloning, verify the EBS mount and configure Docker (an OS-level file) so it cannot fall back to the root disk:

```bash
findmnt /data
lsblk -o NAME,SIZE,FSTYPE,MOUNTPOINTS
sudo install -d -m 0750 /data/docker_volumes /data/dynamic/releases /data/dynamic/imageuploads
sudo install -d -m 0755 /data/dynamic/downloads
sudo chown dynamic-api:dynamic-api /data/dynamic/imageuploads
sudo install -d -m 0755 /etc/docker
printf '{"data-root":"/data/docker_volumes"}\n' | sudo tee /etc/docker/daemon.json
sudo systemctl restart docker   # interrupts Docker services; maintenance window
  sudo bash /data/dynamic/current/deploy/scripts/check-storage.sh
```

The check must report `/data` mounted and `DockerRootDir=/data/docker_volumes`.

## Clone and first deployment

Clone the reviewed Git commit directly onto the EBS volume; do not clone under `/`, `/opt`, or `/home`:

```bash
sudo git clone <repository-url> /data/dynamic/releases/<release-id>
sudo ln -sfnT /data/dynamic/releases/<release-id> /data/dynamic/current
sudo chown -R dynamic-api:dynamic-api /data/dynamic/current
sudo chown -R dynamic-web:dynamic-web /data/dynamic/current/apps/admin
cd /data/dynamic/current
npm ci
VITE_API_BASE_URL=/api/v1 npm --workspace @dynamic/admin run build
npm --workspace @dynamic/api run typecheck
npm --workspace @dynamic/api run build
```

Create `/etc/dynamic/production.env`, `/etc/dynamic/api.env`, and `/etc/dynamic/web.env` from `deploy/env/*.example`; replace placeholders, use URL-encoded connection passwords, and `chmod 600` them. Never commit these files. Create `/etc/dynamic/tls/fullchain.pem` and `privkey.pem` through the approved TLS/Certbot process; certificates are never stored in Git.

The existing DYNAMIC host renews its certificate with Certbot standalone on `127.0.0.1:8888`, proxied by the domain's HTTP `/.well-known/acme-challenge/` location. Keep the HTTPS redirect inside `location /`, not at server scope, so it cannot intercept certificate validation. Its renewal settings are in `/etc/letsencrypt/renewal/dynamicstudyindia.com.conf`; `certbot.timer` must remain enabled. A guarded deploy hook at `/etc/letsencrypt/renewal-hooks/deploy/40-dynamic-nginx` handles only this domain, validates certificate/key matching and expiry, installs both into the mounted TLS directory, and tests/reloads Nginx with rollback on failure. Preserve other domains and their hooks.

For certificate recovery, inspect expiry and renewal logs before acting. With explicit server-change approval, validate changed renewal settings with `certbot reconfigure --cert-name dynamicstudyindia.com --http-01-port 8888 --http-01-address 127.0.0.1 --non-interactive`, then renew the named certificate. Verify both the mounted and served certificate, strict HTTPS portal/API health, and timer state. Nginx reload is sufficient; do not restart `dynamic-docker`, PostgreSQL, Redis or the API, and do not reset/seed any database. Renewal and certificate files stay outside Git.

Install the units (unit files are intentionally in `/etc`, while application files remain on `/data`):

```bash
sudo install -m 0644 deploy/systemd/*.service /etc/systemd/system/
sudo sed -i 's/dynamic.example.org/your-real-hostname.example/' deploy/nginx/production.conf
sudo systemctl daemon-reload
sudo systemctl enable --now dynamic-docker dynamic-api dynamic-web
```

For an existing installation of the PEF image release, take a verified database backup, then apply the reviewed idempotent ultrasound-date/multi-image migration before restarting the API. This migration only adds attachment metadata and replaces the per-report uniqueness constraint; it does not reset or reseed data:

```bash
sudo docker compose -f /data/dynamic/current/deploy/docker-compose.production.yml --env-file /etc/dynamic/production.env exec -T postgres \
  psql -U dynamic_app -d dynamic -v ON_ERROR_STOP=1 \
  < /data/dynamic/current/deploy/sql/2026-09-19-form-attachment-ultrasound-date.sql
```

The earlier `2026-09-18-form-attachments.sql` remains the base table-creation script for a new installation.

`dynamic-docker` starts the production Compose file, named volumes, and Nginx. `dynamic-web` runs the built admin bundle through Vite's production preview server, not the development HMR server. It does not run schema pushes or development seeds. Apply reviewed versioned migrations separately after a verified backup; never use `make db-reset-full` or `make db-push` in production.

## Android APK download

Production 0.2.44 promotes the tested UUF/PFF/PSF/BWQ features with normal scheduling. Keep package `com.drguptavivek.dynamicfieldapp`, the existing signing certificate and version code 45; publish to the production APK path, separate from TESTDYNAMIC. Upgrade in place to retain pending field work. The new app advertises `X-Dynamic-UUF: 1` on protocol and Sync requests; older clients receive the legacy UF definition with a matching translated checksum. Legacy queued clinical UF evidence and drafts remain supported while new UUF uploads use the contextual Pregnant Women entry. No database schema/reset/seed operation is required. Fast-forward the existing production release in place, preserve its live Nginx overrides and `/data/dynamic/imageuploads`, and verify TESTDYNAMIC is unchanged.

Production Android APKs are stored outside individual Git releases under `/data/dynamic/downloads` and mounted read-only into Nginx. Publish the signed APK atomically so an interrupted copy can never replace the live download:

```bash
sudo install -d -o root -g root -m 0755 /data/dynamic/downloads
sudo install -o root -g root -m 0644 /path/to/app-release.apk /data/dynamic/downloads/dynamic-field-app.apk.new
sudo mv /data/dynamic/downloads/dynamic-field-app.apk.new /data/dynamic/downloads/dynamic-field-app.apk
sudo docker compose -f /data/dynamic/current/deploy/docker-compose.production.yml --env-file /etc/dynamic/production.env up -d --no-deps --force-recreate nginx
```

Verify the Nginx configuration before publishing the URL, then confirm the public response content type, size, and checksum:

```bash
sudo docker compose -f /data/dynamic/current/deploy/docker-compose.production.yml --env-file /etc/dynamic/production.env exec -T nginx nginx -t
curl --fail --silent --show-error --head https://dynamicstudyindia.com/downloads/dynamic-field-app.apk
sha256sum /data/dynamic/downloads/dynamic-field-app.apk
```

The public download URL is `https://dynamicstudyindia.com/downloads/dynamic-field-app.apk`. Keep the Android signing key unchanged between releases so an installed app can be upgraded without clearing local data.

## Operations, backup, and rollback

```bash
sudo systemctl status dynamic-docker dynamic-api dynamic-web
sudo journalctl -u dynamic-api -f
sudo journalctl -u dynamic-web -f
sudo docker compose -f /data/dynamic/current/deploy/docker-compose.production.yml --env-file /etc/dynamic/production.env ps
curl --fail --silent https://your-real-hostname.example/health
```

Back up PostgreSQL and `/data/dynamic/imageuploads` together with the organization's encrypted backup procedure and verify a restore periodically. Attachment database rows store paths relative to this persistent directory, which must not be placed inside an individual release. Keep the previous release under `/data/dynamic/releases/`. A rollback can interrupt service:

```bash
sudo bash /data/dynamic/current/deploy/scripts/rollback-release.sh /data/dynamic/releases/<previous-release-id>
sudo docker compose -f /data/dynamic/current/deploy/docker-compose.production.yml --env-file /etc/dynamic/production.env exec nginx nginx -t
```

Application rollback does not reverse database migrations; use a release-specific restore plan.

## Security checklist

- Use an IAM role with least privilege; prefer SSM Session Manager and restrict/disable SSH.
- Security groups expose only 80/443 (and temporary restricted SSH); never 3310, 5317, 5432, or 6379.
- Keep AWS credentials, secrets, database passwords, TLS keys, and populated env files out of Git; use mode 600.
- Keep `dynamic-api` and `dynamic-web` non-root with no sudo/Docker-group membership.
- Enable encrypted EBS, snapshots, tested backups, OS/Docker/Node updates, and secret rotation.

## Isolated Testdynamic portal (2026-12-17)

The testing portal is `https://dynamicstudyindia.com/testdynamic/`. It shares the existing domain certificate and EC2 host, with separate code at `/data/testdynamic/current`, OS user `testdynamic`, database, Redis, credentials and upload storage. No live participants, accounts or uploaded files were copied. The initial installation contains one fresh central administrator and synthetic site/locality masters; enroll the administrator's authenticator on first login.

| Component | Test setting |
| --- | --- |
| API / admin | Loopback `3311` / `5319` |
| PostgreSQL | Loopback `55433`, database `testdynamic`, user `testdynamic_app` |
| Redis | Loopback `6381`, separate password and persistence |
| Data storage | `/data/testdynamic/postgres`, `/data/testdynamic/redis`, `/data/testdynamic/imageuploads` |
| Services | `testdynamic-docker`, `testdynamic-api`, `testdynamic-web` |
| Secrets | Root-only `/etc/testdynamic/containers.env`, `api.env`, `admin-credentials.json` |
| Browser session | `testdynamic:access_token` and `testdynamic:user`; production keys remain unchanged |

The isolated frontend fixes its asset/router base to `/testdynamic/`, its API to `/testdynamic/api/v1`, and its login redirects to `/testdynamic/login`. Nginx strips the test API prefix when forwarding to port 3311; existing production locations remain unchanged. The separately authorized online test APK `0.2.43-testdynamic.1` uses package `com.drguptavivek.testdynamic` and is distributed only at `/testdynamic/downloads/testdynamic-field-app.apk`. It supports upload-only UUF and opens eligible planned tasks immediately for testing without changing clinical dates. Production's APK path and package remain unchanged. Resource limits apply to test services; the shared host still requires capacity checks before heavier tests/builds.

Source snapshot, pending feature patch, deployment scripts, manifests and browser verification are under local `D:/DYNAMIC-test-build/testdynamic-20261217`. This source snapshot is separate from the production Git checkout; initial feature changes remain uncommitted. Future changes must deploy to Testdynamic first until explicit production promotion approval. Promote reviewed feature changes only: never copy the test database, environment files, service configuration, test API/base-path/login overrides, banner or test bootstrap into production. Preserve live data, existing release location and the production APK. The pre-change Nginx configuration and production fingerprint are stored under `/data/testdynamic/` for review/rollback; any reversal must remove only the test routing block and preserve later unrelated changes.

Production 0.2.45/code46 is the field-reliability update: preserve production package and signer, all twelve definitions and normal task dates. Upgrade in place and manually Sync; do not instruct workers with pending data to uninstall, clear storage or log out. Deploy API draft identity reconciliation in the existing release and publish the verified APK atomically; keep TESTDYNAMIC artifacts/configuration unchanged. No database reset/seed/schema operation is needed.
