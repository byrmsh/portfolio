# portfolio Helm chart

## Local workflow

```bash
# Build local images + load into minikube + helm upgrade/install + rollout checks
pnpm k8s:local:apply
```

Secrets are intentionally not in chart values/templates. Create/update Kubernetes Secrets separately (see root `README.md`).

## Lyricist CronJobs

The chart runs lyricist in two jobs:

- `lyricist-sync-cronjob`: playlist ingest + queueing
- `lyricist-analysis-cronjob`: pending analysis processing

Both jobs read shared secrets from `lyricist-secrets`; mode is set per job in values via env.
Default cadence in this repo is every 4 hours:

- sync at minute `0`
- analyze at minute `10`

## Web SSR Origins (Avoid Hairpin)

Some web widgets fetch JSON endpoints during SSR (for example `/system-status.json`).

- `web.env.webOrigin` feeds `WEB_ORIGIN` for SSR absolute URLs.
  - Recommended in-cluster value is an in-pod origin like `http://127.0.0.1:8080` (chart default) to avoid hairpinning out via ingress/Cloudflare.
- `web.env.apiOrigin` feeds `API_ORIGIN` for server-side calls to the API (default `http://api-service:3000`).
- `web.env.prometheusUrl` feeds `PROMETHEUS_URL` for `/system-status.json` Prometheus queries.
  - Recommended in-cluster value is `http://grafana-stack-kube-prometh-prometheus.monitoring.svc.cluster.local:9090`.
- `web.env.geoAnswerCountry` feeds `GEO_ANSWER_COUNTRY`, the country (ISO 3166-1 alpha-2, default `BR`) the street explorer's guess game answers with when a request has no `x-owner-country` header (which a Cloudflare Transform Rule sets and which takes precedence). The web server reads it per request, so changing it needs a rollout but no image rebuild.
- `web.geoRoundSecret.name` and `.key` name an existing Secret and key that feed `GEO_ROUND_SECRET`, the key that signs the guess game's round tokens. The chart creates no Secret; with no name set (the default) the variable is left out and each web process signs with a random key, so rounds in progress end when a pod restarts. The reference is `optional`, so a missing Secret does not block the pod.
- The guess game endpoints (`/api/geo/*`) rate-limit each client address (`cf-connecting-ip`, else the socket address) in the web process's memory, which holds while `web.replicas` is 1.

## Dragonfly

`db-deployment` runs Dragonfly, configured through `DFLY_<flag>` environment variables (Dragonfly aborts on an unknown one).

- `db.maxMemory` (`384mb`) caps the data under the 512Mi limit; `cache_mode` is off, so a write past the cap fails with an OOM error and nothing is evicted. `db.proactorThreads` (1) is pinned with it, because Dragonfly refuses to start with less than 256MiB per thread.
- `db.auth.secretName` names an existing Secret whose `db.auth.secretKey` (default `REDIS_PASSWORD`) holds the password; it must be letters and digits, since it goes into a URL. Empty (the default, for PR previews and local installs) means no password anywhere. When set, every Redis client (web, api, arena and the CronJobs) gets `REDIS_PASSWORD` from the Secret and `REDIS_URL=redis://:$(REDIS_PASSWORD)@host:port/db`, which the kubelet expands. `db.auth.require: true` then passes it to Dragonfly as `DFLY_requirepass`.
- Rollout order, so no client is ever refused: create the Secret; set `db.auth.secretName` (clients send `AUTH`, which a server without a password accepts, as ioredis and redis-py both do); once every client has rolled, set `db.auth.require: true`. Rollback runs the same steps in reverse.

## Arena

The arena (`apps/arena`) is the realtime game server behind `wss://<domain>/arena/ws`. Two values blocks drive it.

`arena:` renders `arena-deployment` and `arena-service` (`templates/arena.yaml`) when `arena.enabled` is true, the default; `values-pr.yaml` in homelab sets it false, so PR previews never run an arena.

- `arena.mode` is `ARENA_ENABLED` for both the web and the arena: `'0'` (default) hides everything (the arena closes every socket with 4009, the web answers 404 on `/auth/github/*` and on `/api/arena/*` except `status`); `'admin'` shows the crowbar only to a browser holding the `arena_preview` cookie and lets only admin ids play; `'1'` is public.
- `arena.image`, `arena.imagePullSecrets` (default `ghcr-pull`), `arena.resources`.
- `arena.sessionCookie` (`ARENA_SESSION_COOKIE`, default `__Host-arena_sid`) names the session cookie on both sides; the web sets `Secure` exactly when the name starts with `__Host-`.
- `arena.minAccountAgeDays` (`ARENA_MIN_ACCOUNT_AGE_DAYS`, default 30) and `arena.adminGithubIds` (`ARENA_ADMIN_GITHUB_IDS`, comma-separated numeric GitHub ids) are shared by both sides.
- `arena.env.redisUrl`, `arena.env.maxPlayers` (16), and `arena.env.allowedOrigin` (`ARENA_ALLOWED_ORIGIN`, the exact `Origin` every upgrade must carry; empty means `https://<global.domain>`).
- The pod listens on 3100 (`ws`) and 3101 (`metrics`: `/health`, `/ready`, `/metrics`). It runs as a single replica with a surge rollout (`maxSurge: 1`, `maxUnavailable: 0`), so a new pod is ready before the old one drains its players with close code 1012. It holds no secret and mounts nothing; the root filesystem is read-only.

`web.arena:` and `web.env.redisUrl` configure the web's arena routes (`/auth/github/*`, `/auth/logout`, `/api/arena/*`).

- `web.env.redisUrl` feeds `REDIS_URL` (Dragonfly holds the sessions, OAuth state, bans and the arena heartbeat).
- `web.arena.publicOrigin` feeds `ARENA_PUBLIC_ORIGIN`, the exact `Origin` every arena `POST` must carry and the base of the GitHub OAuth `redirect_uri`; empty means `https://<global.domain>`, or `http://127.0.0.1:8080` when `global.domain` is empty.
- `web.arena.secretName` names an existing Secret holding `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` (`arena-secrets` in production, created by a `BitwardenSecret` in homelab). It is mounted `optional` and read-only at `/var/run/arena-secrets` (`ARENA_SECRETS_DIR`), and the web reads the files at request time with a 30 s cache, so a missing Secret only keeps sign-in off: `GET /api/arena/status` then reports `auth: false`. The chart never sets `ARENA_TEST_LOGIN`.

## Install / Upgrade

```bash
helm upgrade --install portfolio ./deploy/helm/portfolio \
  --namespace portfolio \
  --create-namespace
```

## Production values

Production overrides live in the `homelab` repo (GitOps source of truth).

## Validate

```bash
helm lint ./deploy/helm/portfolio
helm template portfolio ./deploy/helm/portfolio --namespace portfolio >/tmp/portfolio-rendered.yaml
```
