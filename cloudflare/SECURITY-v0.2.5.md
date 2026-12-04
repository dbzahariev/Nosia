# NOSIA v0.12.1 / Worker v0.2.5: identity and request limits

Implementation prepared on `feature/v.0.12.1`, based on v0.12.0. This document
describes a **future operator-approved rollout**. No secrets, live bindings,
usage counters or stored limits were changed during implementation.

## Identity and credentials

| Worker secret | Scope | Local proxy variable |
| --- | --- | --- |
| `DEV_GENERATION_SECRET` | Generates only as `test_user_dev` | `NOSIA_DEV_GENERATION_SECRET` |
| `PROD_GENERATION_SECRET` | Generates only as `test_user_prod` | Never needed by local proxy |
| `DEV_ADMIN_SECRET` | Existing limits API and manual slot recovery | Existing `NOSIA_ADMIN_SECRET` |
| `ADMIN_SECRET` | Existing detailed statistics API | Not used by proxy |

Generation requires `Authorization: Bearer <credential>` before multipart
parsing. All configured role secrets must differ. Missing generation role
configuration or duplicate role keys fail closed. Neither `X-Nosia-User-Id`
nor multipart `userId` determines identity. Multipart `secret` and the old
`TEST_SECRET` are not accepted in v0.2.5. Generation keys cannot access admin
APIs, and administrative keys cannot generate images.

The Worker test form still supports authenticated generation, now using a
header-based fetch and a PNG download link. The entered key is not added to
multipart data or URLs. The Angular design and its public generation guard
are unchanged. Existing admin endpoints and credentials remain separate.

## Limits

RequestGate and proxy windows default to 60 seconds, starting at their first request.
Cloudflare native windows follow its own approximate per-location implementation.
They are fixed windows (not rolling windows), so adjacent window boundaries
can admit two bursts. Daily generation quotas remain an independent check.

| Setting | Default | Scope |
| --- | --- | --- |
| `EDGE_RATE_LIMITER` binding | 5 / 60 seconds | Approximate per Cloudflare location/IP; separate invalid/public keys, valid credentials bypass it |
| `RATE_WINDOW_SECONDS` | 60 | Strict gate and local proxy window |
| `RATE_GLOBAL_PER_WINDOW` | 120 | Authenticated generation admissions only; never admin/public/invalid requests |
| `RATE_IP_PER_WINDOW` (proxy only) | 30 | Local public/unknown requests, process-wide; no address storage |
| `RATE_AUTH_IP_PER_WINDOW` (proxy only) | 5 | Failed Host/Origin/local-header checks, process-wide; cannot block validated admin/generation |
| `RATE_GENERATION_PER_WINDOW` | 6 | Each authenticated DEV/PROD profile, including invalid authenticated bodies |
| `RATE_ADMIN_PER_WINDOW` | 30 | Each Worker admin role, recovery separate; combined local admin requests |
| `MAX_CONCURRENT_GENERATIONS` | 2 | Global Worker generation requests, including upload and Analytics |
| `MAX_CONCURRENT_PER_PROFILE` | 1 | Each DEV/PROD profile; local proxy generation |
| `MAX_CONCURRENT_ADMIN` | 2 | Global Worker admin group; local proxy admin |
| `MAX_REQUEST_BYTES` | 25165824 (24 MiB) | Generation body, with or without Content-Length |
| `UPLOAD_TIMEOUT_MS` | 20000 | Absolute body upload deadline at Worker and proxy |
| Admin body cap | 1024 bytes | Limits update and recovery bodies |
| `HEADERS_TIMEOUT_MS` (proxy) | 10000 | Node incoming HTTP headers |

Five invalid attempts per minute per IP/location slow credential guessing at this small project's scale; separate public keys allow five form/health reads. Native counters are approximate,
so this is not a strict global failed-auth limit. Invalid traffic does not enter RequestGate
and cannot spend any authenticated quota. Valid generation uses strict profile/global
quotas instead of an additional IP quota; valid admin bypasses the generation-global cap.
The local proxy likewise validates Host, Origin and local header before role admission;
its anonymous/failure counters never block validated roles. This does not authenticate
untrusted local processes: the existing loopback trust boundary remains.

These allow ordinary uploads, retries, and admin refresh/save operations while
preventing one profile from launching parallel AI work. Every rate/concurrency
rejection uses HTTP 429 and a positive Retry-After (seconds). Window blocks
report remaining window time; concurrency uses a 5-second retry suggestion,
not a promise that a slot will be free then. The proxy preserves upstream
Retry-After for both generation and administration. Daily quota 429 responses
retain the existing behavior; they are not short-window rate-limit responses.
Oversized bodies return 413; expired uploads return 408. Limits are applied
before buffering multipart data. Upload readers count actual bytes and cancel
or close oversized/slow streams. Worker authentication happens before reading
either multipart or administrative bodies. Node also has a total request
timeout and bounded active upload buffers.

## New Cloudflare bindings

- `REQUEST_GATE`: new SQLite Durable Object class `RequestGate`, accessed as
  `getByName('global')` by every Worker instance/location. Counters and active
  slots are checked transactionally in separate storage from daily quotas.
- `EDGE_RATE_LIMITER`: existing approximate IP gate for invalid/public traffic only. Configuration uses namespace ID
  `120125`; confirm this ID is not already used by another application before
  a future rollout. Missing/failed binding fails closed for anonymous traffic only;
  valid roles do not call it. No additional binding or paid WAF rule is introduced.
- Add migration **v2** with `new_sqlite_classes = ["RequestGate"]`. Preserve the
  existing v1 migration, UsageLimiter class, binding, namespace and Worker name.

Strict authenticated quotas and concurrency do not depend on edge limiter accuracy.
Only fixed role names, window counts, UUID leases and start times enter RequestGate.
No IP address, IP hash, credential or arbitrary request metadata is sent to it.
Expired counter buckets are pruned on access; they contain no IP identifiers.
A compatibility cleanup removes obsolete `ip:` and `bad:` buckets from earlier
review builds on the next authenticated storage transaction, without touching
leases, daily counters or stored limits. This branch's prior RequestGate code
has not been deployed as part of this work; an independently deployed old copy
would need its inactive stored objects/backups assessed separately before claiming
erasure. Do not delete the namespace to perform cleanup.

## IP processing and privacy

The Worker reads Cloudflare's `CF-Connecting-IP` only transiently to supply
`invalid:<IP>` or `public:<IP>` keys to Cloudflare's native rate-limiting binding.
It neither hashes nor persists the address. Missing platform metadata shares an
`unknown` key. Client `X-Forwarded-For` and user IDs are ignored. These assumptions
apply to Cloudflare ingress; do not treat arbitrary off-platform headers as proof
of client address. No application log, statistics record or admin journal added
by this code contains an IP address. Upstream generation error text is no longer
persisted verbatim: usage events store a fixed failure description, preventing
provider error messages from introducing IPs or credentials into statistics.
Existing historical event records are not rewritten or purged by this change;
review any historical exports separately. Recovery responses contain only lease IDs,
fixed roles/groups and timestamps. Do not paste full request headers into logs.

Cloudflare still receives visitor IPs to deliver/protect the service and processes
our IP-derived limiter keys in its infrastructure. Its platform security/traffic
logs and enabled account logging products can process additional metadata, subject
to the product, account configuration, contract and retention settings. We have
not inspected or changed those settings and do not claim a particular retention
period, geographic residence, or absence of platform IP records. Check enabled
Workers observability/Logpush/security logs and operator exports before rollout.

Removing IP records from our Durable Object **does not establish GDPR compliance**.
The operator still needs to assess the actual data flows, purpose/lawful basis,
privacy notice, retention, access, processor terms and international transfers
for the project's circumstances. This implementation is data minimization, not
a legal compliance certification. Provider references:
[Rate Limiting API](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/),
[Cloudflare privacy policy](https://www.cloudflare.com/privacypolicy/) and
[Customer DPA](https://www.cloudflare.com/cloudflare-customer-dpa/).
Native limits are approximate per location; rotating/distributed IPs can bypass
a single-location/IP limit. No extra service/cost is added to counter that risk.

## Manual slot recovery

There is **no automatic expiry**. A timeout, disconnected client, old start time,
missing log entry or Worker restart does not prove that a Workers AI operation
stopped. Normal success/error paths release their slot in `finally`; lost release
or runtime termination leaves the reservation intact across restarts.

Only `DEV_ADMIN_SECRET` authorizes `GET /admin/slots` and `DELETE /admin/slots`.
Generation credentials and the statistics-only `ADMIN_SECRET` cannot recover slots.
This API is intentionally absent from Angular and the local proxy. Recovery has its
own 30/min authenticated counter and acquires no work slot, so stranded admin slots
or full generation quotas do not prevent investigation. It cannot reset all slots.

1. Stop generation clients/retries for the affected profile; leave other profiles
   alone if possible. Authenticate directly to the Worker from a trusted operator
   environment, keeping the key out of URLs, shell history, screenshots and logs.
2. `GET /admin/slots` returns `slots: [{lease, role, group, startedAt}]`. Identify
   exactly one stuck reservation and preserve its UUID and millisecond start time.
3. Obtain affirmative evidence that the associated operation has completed or has
   been cancelled and stopped, including any downstream AI work. Correlate existing
   provider operation records/support and operator records; this implementation
   does not expose a provider job-state/cancellation API. **If that cannot be
   established, do not release the slot.** Waiting a guessed duration is insufficient.
4. Only after that verification, `DELETE /admin/slots` with JSON
   `{"lease":"<exact UUID>","startedAt":<exact returned integer>,"confirmStopped":true}`
   and `Authorization: Bearer <DEV_ADMIN_SECRET>`. Body cap/deadline are 1024 bytes/20s.
   Unknown fields are rejected; do not submit IPs, secrets or free-text evidence.
   Document the decision privately without copying credentials or IP metadata.
5. The endpoint compares the UUID and original start time transactionally. A stale,
   missing or already released slot returns 409. It removes only that reservation;
   generation/admin work counters, configured limits and other leases are untouched.
   The recovery role's own short-window counter is incremented.
   Re-read slots and resume the affected client after checking the result.

Example from a trusted Node operator shell (not the browser). Populate
`NOSIA_ADMIN_SECRET` through a secret-safe environment, or use the existing ignored
`.env` with Node's `--env-file=.env`; do not print the environment or put the key on
the command line. The first call is read-only. Run the second separately **only
after step 3**, replacing the UUID/time with the exact returned values:

```js
const url = 'https://nosia-ai-test-1141.dbzahariev.workers.dev/admin/slots';
const headers = { Authorization: 'Bearer ' + process.env.NOSIA_ADMIN_SECRET };
console.log(await (await fetch(url, { headers })).json());
// Separate, manually approved recovery after affirmative stopped-operation evidence:
console.log(await (await fetch(url, { method: 'DELETE', headers,
  body: JSON.stringify({ lease: '<UUID>', startedAt: 0, confirmStopped: true })
})).json());
```

The confirmation is an authorized operator attestation, **not server verification
of AI state**. An incorrect attestation could release live work. No safe automatic
recovery can be promised with the current AI invocation API, hence the fail-closed
procedure. If a trustworthy completion signal is unavailable, the slot stays blocked.

The new gate does not write `usage:<day>` or `test-user-limits`. Legacy
`test-user` usage is still counted toward DEV by the existing UsageLimiter.

## Safe credential transition (manual, after approval)

1. Keep the currently deployed v0.2.4 running until an explicit rollout is
   approved. Prepare two newly generated, strong, independent generation keys
   in a secret manager. Do not copy secrets into Git, issue bodies or shell
   arguments. Keep existing administrative and Analytics secrets unchanged.
2. Coordinate a brief generation maintenance window; stop/drain generation
   clients so credentials and Worker code change together. Record the current
   limits and counters using read-only admin APIs. Do not delete namespaces,
   migrations, counters or limits.
3. At the approved rollout, provision DEV_GENERATION_SECRET and
   PROD_GENERATION_SECRET using Wrangler secret input (interactive stdin or
   another secret-safe channel). Verify the intended account and existing
   Worker name. Adding secrets can itself create a deployment/version;
   therefore do not run these commands before rollout approval.
4. Apply the v0.2.5 configuration and additive v2 migration to the **same**
   Worker. Set the approved rate variables/bindings from wrangler.toml.
   No binding renames or destructive migrations are needed. Replacing
   UsageLimiter with a new namespace would lose continuity and is prohibited.
5. In ignored local .env, add NOSIA_DEV_GENERATION_SECRET with the same DEV
   value. Keep NOSIA_ADMIN_SECRET. Restart the local proxy only after the new
   Worker is ready. Remove the obsolete NOSIA_TEST_SECRET entry after success.
   A production backend, if one is later enabled, holds only its PROD key;
   do not put it into browser code or enable public generation in this stage.
6. Verify /health reports 0.2.5; verify admin read access and preserved counts.
   A non-AI smoke test is an authenticated empty multipart prompt: 400
   "Prompt is required" means authentication succeeded without an AI call.
   Wrong keys must give 401/429. Confirm DEV/PROD mappings first in local
   automated tests; real generation needs separate operator approval.
7. Remove obsolete TEST_SECRET from Cloudflare only after every client has
   migrated and the rollback decision is complete. v0.2.5 never reads it.
   Keeping it temporarily supports rollback to v0.2.4, but an old Worker would
   reintroduce the old identity weakness. Do not silently restore that path.

No fallback from new credentials to old credentials is implemented. A proxy
configured for v0.2.5 cannot generate against v0.2.4 until this coordinated
transition; documentation and code do not modify the current local .env.

## Verification

From the repository root:

```powershell
npm.cmd test
npm.cmd run build
```

Worker bundling without upload, from cloudflare:

```powershell
npx.cmd wrangler deploy --dry-run --outdir .wrangler/security-review-bundle
```

Tests use isolated in-memory storage, fake credentials, fake Analytics and a
fake AI binding. Proxy tests intercept upstream fetch. None call a real AI
generator or alter cloud data. Tests cover identity spoofing, role isolation,
authentication failure throttling/recovery, parallel requests and restart,
chunked size limits, absolute upload deadlines, edge/global limits, existing
daily quotas/admin behavior and legacy DEV counting. Production build and
dry-run are local checks, not a deployment or live Cloudflare runtime test.

## Scope and remaining risks

Neurons accounting and Analytics delay behavior are unchanged. This stage
does not implement a strict Neurons budget, audit journal, CSP/header rollout,
dependency updates, WebP parser fixes, or the previously identified daily-quota
release idempotency/midnight fixes. Local admin remains a loopback service
without an operator login; local processes/same-origin scripts retain that
trust boundary. Credential theft allows the credential's fixed role, not
arbitrary identity. Invalid traffic cannot consume authenticated quotas, but
volumetric attacks can still exhaust Cloudflare/account/network capacity; no
application limiter guarantees administrative availability during platform overload.
Stolen valid admin credentials can consume that role's own quota. One global
RequestGate is appropriate for current low volume, not an unlimited-load
design. Local proxy counters reset on process restart; Worker strict counters
and active slots persist. Header deadline enforcement at the edge is also a
Cloudflare platform responsibility; application upload deadlines start when
the Worker handler or Node body reader starts, not when the first TCP byte
reaches Cloudflare.

## Independent review correction verification (2026-12-04)

- `npm.cmd test`: 32/32 passing, including native-IP isolation, anonymous flood
  isolation, saturated generation-global quota with available admin access,
  restart/24-hour active-operation safety, exact-slot admin recovery, body bounds,
  recovery quota and upstream error privacy. All AI/Analytics calls are mocked.
- `npm.cmd run build`: production Angular build successful (Angular 0.12.1).
- Wrangler 4.171.0 `deploy --dry-run`: successful local bundle, no upload/deployment;
  existing bindings and additive migration unchanged, native limiter now 5/60s.
- Worker version remains 0.2.5; model, Neurons logic, daily quota data and Angular
  source/design were not changed. No dependencies, services or Durable Objects added.
