'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(path.join(process.env.PZEM_NPM_DIR, 'playwright'));
const secrets = JSON.parse(fs.readFileSync(process.env.PZEM_SECRETS_FILE, 'utf8'));
const output = process.env.PZEM_SCREENSHOT_DIR;
assert.equal(secrets.demo, true, 'Screenshot capture requires synthetic demo mode');

async function capture() {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1360, height: 980 }, deviceScaleFactor: 1,
      httpCredentials: { username: secrets.dashboardUser, password: secrets.dashboardPassword } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(process.env.PZEM_TEST_URL);
    await page.getByText('Synthetic example data').waitFor();
    await page.getByText('Receiving data', { exact: true }).waitFor();
    assert.equal(await page.locator('.cards article').count(), 4);
    assert.equal(await page.locator('#climate-cards article').count(), 2);
    const graphHasPixels = (id) => page.locator(id).evaluate((canvas) => {
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      return pixels.some((value, i) => i % 4 === 0 && value === 24 && pixels[i + 1] === 129 && pixels[i + 2] === 88);
    });
    assert.equal(await graphHasPixels('#power-chart'), true, 'Power chart has a green drawn line');
    if (output) await page.screenshot({ path: path.join(output, 'overview.png'), fullPage: true });
    await page.getByRole('button', { name: 'History', exact: true }).click();
    await page.locator('#metric-filter').selectOption('energy');
    await page.locator('#range-filter').selectOption('7d');
    await page.getByText('Energy used · 30-minute interval totals').waitFor();
    assert.equal(await page.locator('#metrics-table tr').count(), 6);
    assert.equal(await graphHasPixels('#history-chart'), true, 'Energy history chart has a green drawn line');
    if (output) await page.screenshot({ path: path.join(output, 'history.png'), fullPage: true });
    await page.getByRole('button', { name: 'Monthly & patterns' }).click();
    await page.locator('#heatmap td').first().waitFor();
    assert.equal(await page.locator('#heatmap td').count(), 168);
    await page.locator('#cost-table tbody tr').first().waitFor();
    if (output) await page.screenshot({ path: path.join(output, 'monthly-patterns.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Overview', exact: true }).click();
    await page.locator('#cards article').first().waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(errors, []);
    console.log('PASS: Chromium rendered desktop overview, energy history and monthly patterns, plus a mobile overview without overflow.');
  } finally {
    await browser.close();
  }
}

capture().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
