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
