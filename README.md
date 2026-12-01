# monitoring-in-a-box

[![CI](https://github.com/ihebooo/monitoring-in-a-box/actions/workflows/ci.yml/badge.svg)](https://github.com/ihebooo/monitoring-in-a-box/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/ihebooo/monitoring-in-a-box)](https://github.com/ihebooo/monitoring-in-a-box/releases)

**Prometheus + Alertmanager + node_exporter + postgres_exporter + blackbox_exporter + Grafana in one Docker
Compose file — a small, pinned, tested monitoring stack for Linux and PostgreSQL servers and
the HTTPS endpoints in front of them.**

CI starts the whole stack on every push and fails unless every Prometheus target is `up`,
postgres_exporter reaches PostgreSQL, the HTTPS probes succeed and report certificate expiry,
the alert rules load, Prometheus hands alerts to Alertmanager and Alertmanager routes them to
the right receivers, Grafana can query Prometheus through its provisioned datasource, and every query of the two
provisioned dashboards returns data.
The alert rules have `promtool` unit tests and the Alertmanager routing is checked with `amtool`.

![Architecture: exporters on the left, Prometheus in the middle, Grafana and Alertmanager on the right](docs/architecture.svg)

**New here? → [Monitor your own server in 10 minutes](docs/monitor-your-server-in-10-minutes.md)**

## Screenshots

Taken by CI from the running stack on every push to `main` (last 15 minutes of data from the CI
runner), so they always match the committed dashboards — see
[`ci/screenshot-dashboards.cjs`](ci/screenshot-dashboards.cjs).

| Linux host | PostgreSQL |
|---|---|
| [![Linux host dashboard: CPU, load, memory, filesystems, disk I/O, network](https://github.com/ihebooo/monitoring-in-a-box/releases/latest/download/linux-host.png)](https://github.com/ihebooo/monitoring-in-a-box/releases/latest/download/linux-host.png) | [![PostgreSQL dashboard: connections, replication, commits, cache hit ratio, database sizes](https://github.com/ihebooo/monitoring-in-a-box/releases/latest/download/postgresql.png)](https://github.com/ihebooo/monitoring-in-a-box/releases/latest/download/postgresql.png) |

## Quick start

```bash
git clone https://github.com/ihebooo/monitoring-in-a-box.git
cd monitoring-in-a-box
cp .env.example .env            # set GRAFANA_ADMIN_PASSWORD
docker compose up -d
./scripts/check_targets.sh      # waits until every target is up
```

| Service | URL | Notes |
|---|---|---|
| Prometheus | http://localhost:9090 | targets: *Status → Targets* |
| Alertmanager | http://localhost:9093 | active alerts, silences; config in `alertmanager/alertmanager.yml` |
| Grafana | http://localhost:3000 | login from `.env`; Prometheus datasource and two dashboards are pre-provisioned |
| node_exporter | not published | scraped by Prometheus over the Compose network |
| postgres_exporter | not published | job `postgres`, watches the demo PostgreSQL |
| PostgreSQL (demo) | not published | only there so the alerts have something to watch |
| blackbox_exporter | not published | job `blackbox-https`, probes the URLs in `prometheus/targets/https.yml` |

Ports are published on **127.0.0.1 only**. To reach them from other machines, put a reverse
proxy with TLS in front, or set `BIND_ADDR=0.0.0.0` in `.env` on a trusted network.

## What's inside

| Path | Purpose |
|---|---|
| [`docker-compose.yml`](docker-compose.yml) | all services, pinned image versions, named volumes |
| [`prometheus/prometheus.yml`](prometheus/prometheus.yml) | scrape jobs: `prometheus`, `node` (the Docker host), `grafana`, `alertmanager`, `postgres`, `blackbox-https`; sends alerts to Alertmanager |
| [`alertmanager/alertmanager.yml`](alertmanager/alertmanager.yml) | notification routing: webhook for everything, e-mail for critical, inhibit rules |
| [`prometheus/targets/https.yml`](prometheus/targets/https.yml) | HTTPS URLs to probe (file-based discovery, picked up without a reload) |
| [`prometheus/rules/postgresql.yml`](prometheus/rules/postgresql.yml) | PostgreSQL alert rules (see below) |
| [`prometheus/rules/blackbox.yml`](prometheus/rules/blackbox.yml) | HTTPS endpoint and certificate expiry alert rules (see below) |
| [`blackbox/blackbox.yml`](blackbox/blackbox.yml) | blackbox_exporter module `https_2xx`: 2xx over valid TLS, IPv4 first |
| [`prometheus/tests/`](prometheus/tests/) | `promtool test rules` unit tests for every alert |
| [`postgres/initdb/`](postgres/initdb/) | creates the read-only `postgres_exporter` login (`pg_monitor`) |
| [`grafana/provisioning/`](grafana/provisioning/) | Prometheus datasource (uid `prometheus`, default) and the dashboard provider |
| [`grafana/dashboards/`](grafana/dashboards/) | dashboards as JSON: `Linux host` and `PostgreSQL` (see below) |
| [`scripts/check_targets.sh`](scripts/check_targets.sh) | waits for all targets to be `up`; monitoring-style exit codes |
| [`ci/screenshot-dashboards.cjs`](ci/screenshot-dashboards.cjs) | CI only: logs in to Grafana with headless Chrome and saves a PNG of each dashboard |
| [`.env.example`](.env.example) | Grafana / PostgreSQL passwords, bind address, retention |

## `check_targets.sh`

```text
$ ./scripts/check_targets.sh --min 3
JOB              INSTANCE                     HEALTH   LAST_ERROR
grafana          grafana:3000                 up
node             docker-host                  up
prometheus       localhost:9090               up

OK: all 3 targets up
```

| Exit code | Meaning |
|---|---|
| 0 | all active targets up (and at least `--min`) |
| 1 | some targets still down when `--timeout` ran out |
| 2 | Prometheus not reachable, or `curl` / `jq` missing |
| 3 | usage error |

Options: `-u URL`, `-t TIMEOUT`, `-i INTERVAL`, `-m MIN`, `-h`, `-V`. Useful after
`docker compose up`, after editing `prometheus.yml`, or as a cron/CI check.

## PostgreSQL alerts

| Alert | Expression (simplified) | For | Severity |
|---|---|---|---|
| `PostgreSQLDown` | `pg_up == 0` — exporter runs but cannot connect | 1m | critical |
| `PostgresExporterDown` | `up{job="postgres"} == 0` — no data at all | 1m | warning |
| `PostgreSQLReplicationLag` | `pg_replication_lag_seconds > 30` on a standby only | 5m | warning |
| `PostgreSQLTooManyConnections` | backends / `max_connections` > 80 % | 5m | warning |

See them in Prometheus under *Alerts*; firing alerts are sent to Alertmanager (see
[Notifications](#notifications-alertmanager)).
Test the rules after editing them:

```bash
docker run --rm --entrypoint promtool -w /etc/prometheus/tests   -v "$PWD/prometheus:/etc/prometheus:ro" prom/prometheus:v2.55.1 test rules postgresql_test.yml
```

### Monitor your own PostgreSQL

1. Create the monitoring login on that server (PostgreSQL 10+):

   ```sql
   CREATE ROLE postgres_exporter LOGIN PASSWORD '...' CONNECTION LIMIT 3;
   GRANT pg_monitor TO postgres_exporter;
   ```

   and allow it in `pg_hba.conf` from the monitoring host only.
2. In `docker-compose.yml`, set `DATA_SOURCE_URI` of `postgres-exporter` to
   `db1.example.com:5432/postgres?sslmode=require`, and remove the demo `postgres` service.
3. Change `instance: demo-postgres` in `prometheus/prometheus.yml` to the server name.
   For several servers, run one exporter per server.

## HTTPS endpoints and certificate expiry

blackbox_exporter calls each URL in [`prometheus/targets/https.yml`](prometheus/targets/https.yml)
every 30 s with the `https_2xx` module: the answer must be a 2xx, over HTTPS, with a certificate
the exporter trusts. Each probe also reports when the certificate chain expires.

| Alert | Expression (simplified) | For | Severity |
|---|---|---|---|
| `EndpointDown` | `probe_success == 0` — DNS, TCP, TLS (expired / untrusted) or HTTP status failed | 2m | critical |
| `BlackboxExporterDown` | `up{job="blackbox-https"} == 0` — the probes themselves cannot run | 2m | warning |
| `TLSCertificateExpiringSoon` | days until `probe_ssl_earliest_cert_expiry` < 21 | 10m | warning |
| `TLSCertificateExpiresVerySoon` | days until `probe_ssl_earliest_cert_expiry` < 7 | 10m | critical |

21 days is on purpose: certbot and most ACME clients renew at 30 days left, so a warning means
renewal has been failing for over a week. An already expired certificate fails the probe and
raises `EndpointDown`.

**Add your own endpoints** — edit `prometheus/targets/https.yml`; Prometheus watches the file and
picks the change up by itself (at the latest after 5 minutes), no reload:

```yaml
- targets:
    - https://www.example.com
    - https://api.example.com/health
```

Check one URL by hand, exactly as Prometheus does:

```bash
docker compose exec prometheus wget -qO- \
  'http://blackbox-exporter:9115/probe?module=https_2xx&target=https://www.example.com' \
  | grep -E '^probe_(success|http_status_code|ssl_earliest_cert_expiry)'
```

Internal sites signed by a private CA fail with "certificate signed by unknown authority": add
a module with `tls_config: { ca_file: /etc/blackbox/my-ca.pem }` in
[`blackbox/blackbox.yml`](blackbox/blackbox.yml) and put the CA file in `blackbox/`.

## Notifications (Alertmanager)

Prometheus evaluates the rules and sends firing alerts to Alertmanager, which groups them,
mutes duplicates and sends the notifications. Routing in
[`alertmanager/alertmanager.yml`](alertmanager/alertmanager.yml):

| Alert | Receivers | Repeat while firing |
|---|---|---|
| `severity="critical"` | `email-oncall` **and** `webhook-chat` | every 1h (e-mail), 4h (webhook) |
| anything else (`warning`, no severity) | `webhook-chat` | every 4h |

- Alerts are grouped by `alertname` + `instance`; the first notification waits 30 s so related
  alerts arrive in one message. Resolved alerts are sent too (`send_resolved: true`).
- **Inhibit rule:** a critical alert mutes the warnings of the same `instance` — when the site
  is down (`EndpointDown`) you do not also get `TLSCertificateExpiringSoon` for it.
- **Before using it:** replace `smtp.example.com`, `oncall@example.com` and the webhook URL
  `https://hooks.example.com/alertmanager` with real ones. The webhook receives Alertmanager's
  JSON payload; put a Slack / Teams / Mattermost bridge or your ticket system behind it.
  If the file then holds an SMTP password, keep it out of git.

Check the routing without sending anything, then send a real test alert:

```bash
docker compose exec alertmanager amtool config routes test   --config.file=/etc/alertmanager/alertmanager.yml severity=critical   # -> email-oncall,webhook-chat
docker compose exec alertmanager amtool config routes show --config.file=/etc/alertmanager/alertmanager.yml

docker compose exec alertmanager amtool --alertmanager.url=http://localhost:9093   alert add TestAlert severity=warning instance=test --annotation=summary="test, please ignore"
```

Silence an alert during maintenance (here: 2 hours for one server):

```bash
docker compose exec alertmanager amtool --alertmanager.url=http://localhost:9093   silence add instance=demo-postgres --duration=2h --comment="planned PostgreSQL restart"
```

After editing the file: `docker compose restart alertmanager` (silences are kept in the
`alertmanager-data` volume).

## Grafana dashboards

Two dashboards are provisioned from [`grafana/dashboards/`](grafana/dashboards/) into the
folder **monitoring-in-a-box**. Both have an **Instance** selector (multi-select, *All* by
default), so they work for one server or fifty.

| Dashboard | uid | Panels |
|---|---|---|
| [Linux host](grafana/dashboards/linux-host.json) | `linux-host` | up, uptime, cores, RAM, fullest filesystem; CPU %, load per core, memory %, swap, filesystem % per mount, disk I/O, network |
| [PostgreSQL](grafana/dashboards/postgresql.json) | `postgresql` | up, primary/replica, % of `max_connections`, replication lag, total size; connections by state, commits/rollbacks per second, cache hit ratio, rows read/changed, size per database, deadlocks + temp files |

- The thresholds on the stat panels match the alert rules (connections 80 %, filesystem 80/90 %),
  so a red panel and a firing alert mean the same thing.
- Memory uses `MemAvailable` (page cache that can be dropped counts as free); filesystems
  exclude `tmpfs`, `overlay` and `squashfs`.
- The Linux host instance list comes from `node_uname_info`, so servers you add under any job
  name (e.g. `node-remote` below) show up automatically.
- Provisioned dashboards cannot be saved from the UI (`allowUiUpdates: false`). To change one:
  edit it in Grafana, *Share → Export → Save to file*, replace the JSON in `grafana/dashboards/`
  and commit; Grafana reloads the folder every 30 s.

CI checks that both dashboards are loaded and runs every panel query against Prometheus
(`$instance` → all, `$__rate_interval` → `2m`); a query that returns nothing fails the build,
so a renamed metric cannot silently leave an empty panel.

## Monitor more Linux servers

1. Install node_exporter on the server (package `prometheus-node-exporter` on Debian/Ubuntu,
   or the [release binary](https://github.com/prometheus/node_exporter/releases) + a systemd unit).
2. Allow TCP 9100 from the monitoring host only.
3. Add the server to `prometheus/prometheus.yml`:

   ```yaml
   - job_name: node-remote
     static_configs:
       - targets: ["db1.example.com:9100"]
   ```

4. Reload without a restart: `curl -X POST http://localhost:9090/-/reload`, then run
   `./scripts/check_targets.sh`.

## Notes

- node_exporter runs with `pid: host` and the host's `/` mounted read-only at `/host`, so CPU,
  memory, disk and filesystem metrics are the host's. Network metrics are from the container's
  network namespace; use `network_mode: host` if you need the host interfaces.
- Data lives in the named volumes `prometheus-data`, `alertmanager-data`, `grafana-data` and `postgres-data`;
  `docker compose down -v` deletes it. The PostgreSQL passwords in `.env` only apply when
  `postgres-data` is created the first time.
- Prometheus retention defaults to 15 days (`PROMETHEUS_RETENTION`).

## Related

- [pg-health-report](https://github.com/ihebooo/pg-health-report) — one-script PostgreSQL health report
- [linux-db-tuning-check](https://github.com/ihebooo/linux-db-tuning-check) — Linux kernel/OS settings check for database hosts
- [linux-ops-runbooks](https://github.com/ihebooo/linux-ops-runbooks) — runbooks and scripts behind these tools

## License

[MIT](LICENSE) · Changes per version: [CHANGELOG.md](CHANGELOG.md)
