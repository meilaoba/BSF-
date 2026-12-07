# BSF Backend

Backend for the BSF Smart Kitchen Waste Bin platform: notification delivery
(Email / WhatsApp), customer and machine records, audit trail and the alert
rules that decide when a message should be sent.

## Layout

```
src/
  server.js             HTTP API (node:http, no framework)
  worker.js             background notification worker
  config.js             reads /etc/bsf-backend.env
  db.js                 PostgreSQL pool, transactions, audit helper
  lib/                  routing, validation, error types
  middleware/auth.js    x-api-key guard for write endpoints
  providers/            email.js, whatsapp.js  <- vendor-specific code lives here
  services/             notification queue, alert fan-out, templates
db/
  migrate.js            migration runner
  migrations/*.sql      schema
deploy/                 systemd units + nginx snippet
```

## Why it is built this way

The customer has not supplied the Email / WhatsApp vendor API documentation or
credentials yet. Rather than guessing, every send goes through a queue and the
provider adapter **refuses to claim success while credentials are blank**:

- the job is stored with `status = 'waiting_config'`
- the API returns `EMAIL_PROVIDER_NOT_CONFIGURED` / `WHATSAPP_PROVIDER_NOT_CONFIGURED`
- nothing is dropped, and nothing is faked

When the documents arrive, only `src/providers/email.js` and
`src/providers/whatsapp.js` need editing. The database, the queue, the retry
logic, the API surface and the dashboard do not change.

## Setup (Ubuntu)

```bash
# 1. database
sudo -u postgres psql -c "CREATE DATABASE bsf;"
sudo -u postgres psql -c "CREATE USER bsf_app WITH PASSWORD '<generated>';"
sudo -u postgres psql -c "GRANT ALL PRIVILEGES ON DATABASE bsf TO bsf_app;"

# 2. environment (chmod 600, never committed)
sudo cp .env.example /etc/bsf-backend.env
sudo nano /etc/bsf-backend.env

# 3. dependencies + schema
cd /var/www/bsf-backend
npm install --omit=dev
set -a; . /etc/bsf-backend.env; set +a
npm run migrate

# 4. services
sudo cp deploy/bsf-backend.service deploy/bsf-notification-worker.service deploy/bsf-telemetry-worker.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now bsf-backend bsf-notification-worker bsf-telemetry-worker
```

## API

Write endpoints accept either a Master Admin session or
`x-api-key: <INTERNAL_API_KEY>` for service-to-service calls. With
`AUTH_REQUIRED=true`, every API route except health/login requires a valid
session; tenant roles are scoped by the backend.

| Method | Path | Purpose |
| ------ | ---- | ------- |
| POST | `/api/v1/auth/login` | Vendor login; sets the BSF session cookie |
| GET | `/api/v1/auth/me` | Current authenticated user and role |
| POST | `/api/v1/auth/logout` | Revoke the current session |
| POST | `/api/v1/auth/refresh` | Reserved until the vendor provides a refresh endpoint |
| POST | `/api/v1/auth/change-password` | Change the signed-in vendor user's own password |
| POST | `/api/v1/account/avatar` | Upload and persist the signed-in user's vendor avatar |
| DELETE | `/api/v1/account/avatar` | Remove the signed-in user's vendor avatar |
| GET | `/api/v1/health` | minimal public readiness status |
| GET | `/api/v1/internal/health` | detailed status (service key or Master Admin) |
| GET | `/api/v1/meta/providers` | is Email / WhatsApp configured yet |
| GET | `/api/v1/notifications/logs` | delivery history |
| GET | `/api/v1/notifications/jobs` | queue contents |
| POST | `/api/v1/notifications/send` | enqueue a message |
| POST | `/api/v1/notifications/test/email` | dashboard test button |
| POST | `/api/v1/notifications/test/whatsapp` | dashboard test button |
| POST | `/api/v1/notifications/jobs/retry` | retry a job / requeue waiting_config |
| POST | `/api/v1/alerts/temperature` | threshold check + fan-out |
| GET | /api/v1/vendor-devices | read-only vendor device list (session token, no local writes) |
| GET | `/api/v1/vendor-daily-stats` | one device's vendor daily statistics |
| POST | `/api/v1/vendor-devices/sync` | mirror the current vendor page into `vendor_devices` (no automatic linkage) |
| GET | `/api/v1/device-data` | stored time-series telemetry with machine/client/date filters |
| POST | `/api/v1/device-data/ingest` | normalize and persist one vendor API telemetry record |
| GET/POST/PUT/DELETE | `/api/v1/clients` | client records |
| GET/POST/PUT/DELETE | `/api/v1/machines` | machine records + client linkage |
| GET/POST/PUT/DELETE | `/api/v1/users` | Master Admin / Client Admin |
| PUT | `/api/v1/vendor-devices/assignment` | assign an owned vendor device to a Client |
| PUT | `/api/v1/settings/ghg` | Master Admin device-level GHG configuration |
| GET/POST/DELETE | `/api/v1/notification-recipients` | who receives alerts |
| GET/PUT | `/api/v1/notification-preferences` | per-scope channel preferences |
| GET/PUT | `/api/v1/alert-thresholds` | per-machine temperature limits |
| GET | `/api/v1/audit-logs` | change history |

### Device and telemetry data model

The database stores vendor device metadata separately from client/machine
directory records. `machines.vendor_device_id` is an explicit nullable link:
syncing a vendor device never assigns it to a client or machine automatically.

- `vendor_devices` mirrors fields from `emDevice/queryListData` such as
  `deviceSerialNum`, `deviceName`, `deviceOnline`, coordinates, template and
  owner metadata.
- `vendor_device_telemetry` is the canonical telemetry store used by
  `/device-data`, `/raw-data-samples`, Graphs, Reports and machine latest
  values. It stores normalized temperature, humidity, weight, operating state,
  cumulative input/output values and the original vendor payload.
- `vendor_daily_stats` stores the vendor's daily report by account, device and
  date. The telemetry worker refreshes it every 30 minutes, backfills 60 days on
  first sync and retains data beyond the vendor's 60-day API window.
- `vendor_daily_stats_sync_state` prevents repeated account refreshes inside
  the 30-minute cadence and records the last success or error code.
- `machine_telemetry` remains only for the legacy
  `/api/v1/device-data/ingest` compatibility path. It is no longer read by the
  main dashboard or analytics APIs.
- `alert_events` stores durable alert history and acknowledgement state.
- `system_settings` stores the singleton GHG formula, weight scaling and reset
  date settings.
- `v_machine_latest_telemetry` returns the newest telemetry row per machine.

`POST /api/v1/device-data/ingest` accepts either one flattened device or the
batch envelope:

```json
{
  "timestamp": 1791608608,
  "topic": "CREEKS/365701012616B60D/data",
  "devices": [
    { "deviceId": "Mitsubishi_PLC", "deviceState": 1, "deviceData": { "CabinTemp": 30.5 } }
  ]
}
```

Every device in one batch is written atomically. Ingestion resolves an
active machine by UUID, `machines.device_id`, linked vendor device ID or serial,
in that order. It fails with a validation error when no active machine matches;
it never creates or links a machine implicitly. Re-delivery with the same
machine/source/timestamp upserts the existing row instead of creating a
duplicate.

### Vendor login and session security

The browser never calls the vendor login API directly. The backend:

1. receives `{ "userName": "...", "password": "..." }`;
2. hashes the password as 32-character uppercase MD5;
3. calls `VENDOR_LOGIN_URL` from the server;
4. maps vendor `type` 1/2/3 to `master_admin` / `client_admin` / `user`;
5. stores vendor tokens encrypted with AES-256-GCM;
6. sets an opaque `HttpOnly` session cookie and a separate CSRF cookie.

Password changes always use the signed-in user's `vendor_user_id`; the browser
cannot submit another vendor user ID. The current password is hashed as uppercase
MD5 and the new password uses the documented AES-CBC/Base64 contract.
Administrator password resets first verify that the target appears in the
current vendor account's child-user list. The temporary password is `123456`.

### Vendor device list proxy

`GET /api/v1/vendor-devices` calls the vendor `emDevice/queryListData` endpoint
from the backend using the encrypted token stored in the current login session.
It supports `pageNum`, `pageSize`, `equipName`, `deviceAddress` and
`deviceOnline`. The response is normalized to `data.devices` with pagination in
`meta`.

This endpoint is read-only: it does not create clients, create machines or
change client/machine linkage. The vendor token is sent only in the upstream
`token` request header and is never returned to the browser or written to logs.
The raw vendor token is never returned to the browser. State-changing requests
must include the `X-CSRF-Token` header, and repeated login failures are rate
limited and written to the audit log. Device-data routes require a valid BSF session; unauthenticated requests are rejected.

Required environment values are documented in `.env.example`. Generate a key
with `openssl rand -base64 32`. `AUTH_COOKIE_SECURE=true` requires HTTPS; do not
disable it on a production site.

Production must run behind the Nginx TLS template in `deploy/nginx-tls-site.conf`.
Set `PUBLIC_ORIGIN`, `TRUST_PROXY=true` and `REQUIRE_HTTPS=true`; startup fails
closed when HTTPS, secure cookies, authentication or a strong internal API key
are not configured. The full migration checklist is in `../docs/security-deployment.md`.

### Data scoping rules

- **Master Admin** — no filter, sees every client and machine.
- **Client Admin** — manages multiple Clients owned by the same vendor account.
  The vendor token defines the device pool, and devices can only be assigned to
  Clients with the same `vendor_account_id`.
- **User** — `machineId` is fixed to their single machine.

The API accepts `clientId` / `machineId` filters for Master Admin views. For
Client Admin and User sessions, the backend enforces the authenticated vendor
account, Client ownership and device assignment; browser-supplied scope is never
trusted for tenant isolation.

### Directory API contract

Clients, Machines and Users use the same collection-style contract:

```text
GET    /api/v1/clients|machines|users
POST   /api/v1/clients|machines|users
PUT    /api/v1/clients|machines|users       id in JSON body
DELETE /api/v1/clients|machines|users?id=…
```

User roles are sent as `master_admin`, `client_admin` or `user`; statuses are
sent as `active`, `invited` or `disabled`. Client Admins may manage only
ordinary `user` accounts linked to machines in their own Clients.

`DELETE /api/v1/users?id=…` permanently deletes the local BSF user record.
Related sessions, notification preferences and recipients are removed by
database foreign-key cascades, while audit history remains. The vendor account
is not deleted by this endpoint.

Creating an ordinary User requires `userName`, `password` and `mobile`. The
backend encrypts the initial password with the vendor's documented AES-CBC
contract, calls `VENDOR_USER_ADD_URL`, and stores a pending local User. On the
first vendor login, the returned `vendor_user_id` is attached by matching the
vendor username instead of creating a duplicate User.

## Alert rule

`POST /api/v1/alerts/temperature` with `{ machineSerial, temperatureC }`:

1. resolve the machine and its effective threshold
   (machine override -> client default -> global default -> 12/58 C)
2. if the reading is outside the range, fan out to every enabled recipient
3. dedupe per machine + direction inside a 60 minute window
4. queue jobs for the worker

## Testing without vendor credentials

```bash
curl -s localhost:3000/api/v1/health | jq
curl -s -X POST localhost:3000/api/v1/notifications/test/email \
     -H 'content-type: application/json' \
     -d '{"to":"ops@example.com"}' | jq
```

The second call returns `providerConfigured: false` and the job stays in
`waiting_config`. Once credentials are added, either restart the worker or call
`POST /api/v1/notifications/jobs/retry {"allWaitingConfig":true}`.
## Smoke test

`scripts/smoke-test.sh` walks every endpoint that can be verified without
vendor credentials and prints a pass/fail summary. Run it after any change:

```bash
sudo bash -c 'set -a; . /etc/bsf-backend.env; set +a; cd /var/www/bsf-backend && bash scripts/smoke-test.sh'
```

It creates a throwaway client, machine and recipients, triggers both a high and
a low temperature breach, checks that deduplication works, confirms that no job
is reported as `sent` while credentials are blank, and then deletes its own
records. Pass `--keep` to inspect the data afterwards.
