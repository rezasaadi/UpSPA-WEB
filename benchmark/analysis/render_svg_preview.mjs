#!/usr/bin/env node
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launchOptions, loadChromium } from '../browser_runtime.mjs';

const [source, destination] = process.argv.slice(2);
if (!source || !destination) throw new Error('usage: render_svg_preview.mjs SOURCE.svg DESTINATION.png');
const chromium = await loadChromium();
const browser = await chromium.launch(launchOptions({ headless: true }));
try {
  const page = await browser.newPage({ viewport: { width: 920, height: 500 } });
  await page.goto(pathToFileURL(resolve(source)).href);
  await page.screenshot({ path: resolve(destination) });
} finally {
  await browser.close();
}
