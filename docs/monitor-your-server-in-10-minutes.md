# Monitor your own server in 10 minutes

You have one Linux server (with or without PostgreSQL) and want graphs and alerts for it.
This guide uses a second machine — a small VM is enough — as the monitoring host.

```text
monitoring host (Docker)                 your server
┌────────────────────────┐   :9100      ┌──────────────────┐
│ Prometheus, Grafana,   │ ───────────▶ │ node_exporter    │
│ Alertmanager, exporters│   :5432      │ PostgreSQL       │
└────────────────────────┘ ───────────▶ └──────────────────┘
```

Examples use `db1.example.com` for your server and `192.0.2.20` for the monitoring host.

## Minute 0–2: start the stack

On the monitoring host (Docker with the Compose plugin):

```bash
git clone https://github.com/ihebooo/monitoring-in-a-box.git
cd monitoring-in-a-box
cp .env.example .env
sed -i 's/^GRAFANA_ADMIN_PASSWORD=.*/GRAFANA_ADMIN_PASSWORD=pick-a-long-one/' .env
docker compose up -d
./scripts/check_targets.sh          # ends with "OK: all N targets up"
```

The stack now watches itself, a demo PostgreSQL and two example websites.

## Minute 2–5: install node_exporter on your server

On `db1.example.com`:

Debian / Ubuntu — the package starts the service:

```bash
sudo apt-get install -y prometheus-node-exporter
```

RHEL / Rocky / Alma — the official release binary and a systemd unit:

```bash
V=1.8.2
curl -fsSLO "https://github.com/prometheus/node_exporter/releases/download/v$V/node_exporter-$V.linux-amd64.tar.gz"
tar xzf "node_exporter-$V.linux-amd64.tar.gz"
sudo install -m 0755 "node_exporter-$V.linux-amd64/node_exporter" /usr/local/bin/
sudo useradd --system --no-create-home --shell /sbin/nologin node_exporter
sudo tee /etc/systemd/system/node_exporter.service >/dev/null <<'EOF'
[Unit]
Description=Prometheus node_exporter
After=network-online.target

[Service]
User=node_exporter
ExecStart=/usr/local/bin/node_exporter
Restart=on-failure

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload && sudo systemctl enable --now node_exporter
```

Check that metrics are served:

```bash
curl -s http://localhost:9100/metrics | head -3
```

Allow port 9100 **from the monitoring host only**:

```bash
# firewalld
sudo firewall-cmd --permanent --add-rich-rule='rule family=ipv4 source address=192.0.2.20 port port=9100 protocol=tcp accept'
sudo firewall-cmd --reload
# ufw
sudo ufw allow from 192.0.2.20 to any port 9100 proto tcp
```

## Minute 5–7: tell Prometheus about it

In `prometheus/prometheus.yml`, at the end of `scrape_configs`:

```yaml
  - job_name: node-remote
    static_configs:
      - targets: ["db1.example.com:9100"]
```

Reload Prometheus and check:

```bash
curl -X POST http://localhost:9090/-/reload
./scripts/check_targets.sh
```

Open Grafana (`http://localhost:3000`, or through an SSH tunnel: `ssh -L 3000:localhost:3000 192.0.2.20`)
→ **monitoring-in-a-box → Linux host** → pick `db1.example.com:9100` in *Instance*.

## Minute 7–9: PostgreSQL (skip if you have none)

On `db1.example.com`, as the `postgres` user:

```sql
CREATE ROLE postgres_exporter LOGIN PASSWORD 'another-long-one' CONNECTION LIMIT 3;
GRANT pg_monitor TO postgres_exporter;   -- read-only statistics, no access to your data
```

`pg_hba.conf`, then `SELECT pg_reload_conf();`:

```text
hostssl  postgres  postgres_exporter  192.0.2.20/32  scram-sha-256
```

On the monitoring host, in `docker-compose.yml` → `postgres-exporter`:

```yaml
      DATA_SOURCE_URI: db1.example.com:5432/postgres?sslmode=require
```

put the password in `.env` as `PG_EXPORTER_PASSWORD`, change `instance: demo-postgres` to
`instance: db1` in `prometheus/prometheus.yml`, remove the demo `postgres` service, and:

```bash
docker compose up -d --remove-orphans
curl -X POST http://localhost:9090/-/reload
```

Grafana → **PostgreSQL** dashboard → `db1`.

## Minute 9–10: get the alerts somewhere

Edit `alertmanager/alertmanager.yml`: replace `smtp.example.com`, `oncall@example.com` and
`https://hooks.example.com/alertmanager` with your mail server, address and chat/ticket webhook.
Then send yourself a test:

```bash
docker compose restart alertmanager
docker compose exec alertmanager amtool --alertmanager.url=http://localhost:9093 \
  alert add TestAlert severity=critical instance=db1 --annotation=summary="test, please ignore"
```

You get the e-mail and the webhook call within a minute.

## What you have now

| You see | Where |
|---|---|
| CPU, memory, disks, network of `db1` | Grafana → Linux host |
| Connections, replication, cache hit ratio, size | Grafana → PostgreSQL |
| Alerts: PostgreSQL down, replication lag, too many connections, site down, certificate expiring | Prometheus → Alerts, and in your mailbox / chat |

## Next steps

- Add your websites to `prometheus/targets/https.yml` (no reload needed).
- Add disk-space alerts for `node-remote` in a new file `prometheus/rules/node.yml` — the
  Linux host dashboard already shows the thresholds (80 / 90 %).
- Put Grafana behind a reverse proxy with TLS before opening it to your team.
