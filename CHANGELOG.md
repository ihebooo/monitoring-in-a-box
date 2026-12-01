# Changelog

Format: [Keep a Changelog](https://keepachangelog.com/) · versions: [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- README screenshots of both Grafana dashboards. CI takes them with headless Chrome from the
  running stack, keeps them as the `dashboard-screenshots` artifact and, on `main`, attaches
  them to the latest release, so the README always shows the current dashboards.

## [0.1.0] — 2026-11-30

First release.

### Added
- Docker Compose stack with pinned versions: Prometheus 2.55, Alertmanager 0.27, node_exporter 1.8,
  postgres_exporter 0.15 with a demo PostgreSQL 16, blackbox_exporter 0.25, Grafana 11.3.
  Ports published on 127.0.0.1 only.
- PostgreSQL alerts: down, exporter down, replication lag, connections near `max_connections`.
- HTTPS endpoint alerts: endpoint down, certificate expiring in < 21 days (warning) and < 7 days (critical).
- Alertmanager routing: critical → e-mail + webhook, everything else → webhook; inhibit rule.
- Provisioned Grafana dashboards: Linux host and PostgreSQL, with an instance selector.
- `scripts/check_targets.sh`: waits until every Prometheus target is up, monitoring-style exit codes.
- `promtool` unit tests for every alert rule, `amtool` routing tests.
- CI: starts the whole stack and checks every target, alert pipeline, datasource and dashboard query.
- Docs: architecture diagram and "monitor your own server in 10 minutes" guide.

[0.1.0]: https://github.com/ihebooo/monitoring-in-a-box/releases/tag/v0.1.0
