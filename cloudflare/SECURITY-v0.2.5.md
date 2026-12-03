# NOSIA v0.12.1 / Worker v0.2.5: identity and request limits

Implementation prepared on `feature/v.0.12.1`, based on v0.12.0. This document
describes a **future operator-approved rollout**. No secrets, live bindings,
usage counters or stored limits were changed during implementation.

## Identity and credentials

| Worker secret | Scope | Local proxy variable |
| --- | --- | --- |
| `DEV_GENERATION_SECRET` | Generates only as `test_user_dev` | `NOSIA_DEV_GENERATION_SECRET` |
| `PROD_GENERATION_SECRET` | Generates only as `test_user_prod` | Never needed by local proxy |
| `DEV_ADMIN_SECRET` | Existing limits API | Existing `NOSIA_ADMIN_SECRET` |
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

All windows below default to 60 seconds, starting at their first request.
They are fixed windows (not rolling windows), so adjacent window boundaries
can admit two bursts. Daily generation quotas remain an independent check.

| Setting | Default | Scope |
| --- | --- | --- |
| `EDGE_RATE_LIMITER` binding | 60 / 60 seconds | Approximate per Cloudflare location/IP hash |
| `RATE_WINDOW_SECONDS` | 60 | Strict gate and local proxy window |
| `RATE_GLOBAL_PER_WINDOW` | 120 | All Worker requests, including public GETs and invalid authentication |
| `RATE_IP_PER_WINDOW` | 30 | Worker IP hash; local proxy process |
| `RATE_AUTH_IP_PER_WINDOW` | 5 | Failed credentials at Worker; failed Host/Origin/local-header checks at proxy |
| `RATE_AUTH_GLOBAL_PER_WINDOW` | 60 | Failed Worker authentication across all addresses |
| `RATE_GENERATION_PER_WINDOW` | 6 | Each authenticated DEV/PROD profile, including invalid authenticated bodies |
| `RATE_ADMIN_PER_WINDOW` | 30 | Each Worker admin role; combined local admin requests |
| `MAX_CONCURRENT_GENERATIONS` | 2 | Global Worker generation requests, including upload and Analytics |
| `MAX_CONCURRENT_PER_PROFILE` | 1 | Each DEV/PROD profile; local proxy generation |
| `MAX_CONCURRENT_ADMIN` | 2 | Global Worker admin group; local proxy admin |
| `MAX_REQUEST_BYTES` | 25165824 (24 MiB) | Generation body, with or without Content-Length |
| `UPLOAD_TIMEOUT_MS` | 20000 | Absolute body upload deadline at Worker and proxy |
| Admin body cap | 1024 bytes | Limits update body |
| `HEADERS_TIMEOUT_MS` (proxy) | 10000 | Node incoming HTTP headers |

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
- `EDGE_RATE_LIMITER`: approximate early gate. Configuration uses namespace ID
  `120125`; confirm this ID is not already used by another application before
  a future rollout. Its failure/unavailability fails closed when configured.
- Add migration **v2** with `new_sqlite_classes = ["RequestGate"]`. Preserve the
  existing v1 migration, UsageLimiter class, binding, namespace and Worker name.

Strict limits do not depend on edge limiter accuracy. The client address comes
only from Cloudflare's CF-Connecting-IP header; absent metadata shares an
`unknown` bucket. X-Forwarded-For and user IDs cannot select a rate bucket.
Only address hashes and fixed role names enter request-gate storage; never
credentials. All request-gate buckets expire lazily. Active slots deliberately
do not expire, to avoid admitting work while an earlier AI call might continue.
Normal success/error paths release them in finally, and duplicate releases
are harmless. Runtime termination/lost release can leave a slot reserved
across restarts: operator investigation/recovery of **only RequestGate** is
required after confirming the old work has stopped. There is intentionally no
public reset endpoint and no automatic timeout-based concurrency bypass.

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
arbitrary identity. Shared IP/global failure buckets can temporarily block
legitimate callers during attacks; edge/WAF tuning may be needed. One global
RequestGate is appropriate for current low volume, not an unlimited-load
design. Local proxy counters reset on process restart; Worker strict counters
and active slots persist. Header deadline enforcement at the edge is also a
Cloudflare platform responsibility; application upload deadlines start when
the Worker handler or Node body reader starts, not when the first TCP byte
reaches Cloudflare.
