#!/usr/bin/env node
// Takes a PNG screenshot of every provisioned Grafana dashboard (kiosk mode, last 15 minutes).
// Used by CI to keep the README screenshots current; it needs a running stack.
//
//   NODE_PATH=<dir with puppeteer-core> node ci/screenshot-dashboards.cjs [OUT_DIR]
//
// Environment: GRAFANA_URL (default http://localhost:3000), GRAFANA_ADMIN_USER (default admin),
// GRAFANA_ADMIN_PASSWORD (required), CHROME_PATH (default /usr/bin/google-chrome).
// Exit codes: 0 all screenshots taken, 1 a dashboard failed to render, 2 usage / setup error.
'use strict';

const fs = require('fs');
const path = require('path');

const base = (process.env.GRAFANA_URL || 'http://localhost:3000').replace(/\/$/, '');
const user = process.env.GRAFANA_ADMIN_USER || 'admin';
const password = process.env.GRAFANA_ADMIN_PASSWORD;
const outDir = process.argv[2] || 'screenshots';
const dashDir = path.join(__dirname, '..', 'grafana', 'dashboards');

if (!password) {
  console.error('GRAFANA_ADMIN_PASSWORD is not set');
  process.exit(2);
}

let puppeteer;
try {
  puppeteer = require('puppeteer-core');
} catch (e) {
  console.error('puppeteer-core not found; install it and set NODE_PATH');
  process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  let failed = 0;
  try {
    const page = await browser.newPage();

    // Log in the same way the Grafana login form does; the session cookie stays in the browser.
    await page.goto(`${base}/login`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    const status = await page.evaluate(async (u, p) => {
      const r = await fetch('/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user: u, password: p }),
      });
      return r.status;
    }, user, password);
    if (status !== 200) throw new Error(`Grafana login failed: HTTP ${status}`);

    const files = fs.readdirSync(dashDir).filter((f) => f.endsWith('.json')).sort();
    for (const file of files) {
      const dash = JSON.parse(fs.readFileSync(path.join(dashDir, file), 'utf8'));
      // Grafana grid: 30 px per row unit + 8 px margin; add room for the kiosk header.
      const rows = Math.max(...dash.panels.map((p) => p.gridPos.y + p.gridPos.h));
      await page.setViewport({ width: 1600, height: rows * 38 + 120 });

      const url = `${base}/d/${dash.uid}?orgId=1&kiosk&from=now-15m&to=now`;
      await page.goto(url, { waitUntil: 'networkidle2', timeout: 90000 });
      await sleep(5000); // let the panels finish drawing after the last query

      if (page.url().includes('/login')) throw new Error('redirected to /login, session not accepted');
      const noData = await page.evaluate(() => (document.body.innerText.match(/No data/g) || []).length);
      const out = path.join(outDir, `${dash.uid}.png`);
      await page.screenshot({ path: out });
      const size = fs.statSync(out).size;
      console.log(`${dash.title.padEnd(20)} ${out}  ${size} bytes  panels without data: ${noData}`);
      if (size < 30000) {
        console.error(`  ${out} is suspiciously small, the dashboard did not render`);
        failed++;
      }
    }
  } finally {
    await browser.close();
  }
  return failed ? 1 : 0;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(err.message || err);
    process.exit(1);
  },
);
