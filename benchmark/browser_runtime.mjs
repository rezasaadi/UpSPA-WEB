import { pathToFileURL } from 'node:url';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

export async function loadChromium() {
  const module = process.env.PLAYWRIGHT_ENTRY
    ? await import(pathToFileURL(process.env.PLAYWRIGHT_ENTRY).href)
    : await import('playwright');
  return module.chromium;
}

export function launchOptions(options = {}) {
  return process.env.CHROME_PATH
    ? { ...options, executablePath: process.env.CHROME_PATH }
    : { ...options, channel: 'chromium' };
}

export async function extensionId(extensionPath) {
  const manifest = JSON.parse(await readFile(`${extensionPath}/manifest.json`, 'utf8'));
  if (!manifest.key) throw new Error('EXTENSION_MANIFEST_KEY_REQUIRED');
  const digest = createHash('sha256').update(Buffer.from(manifest.key, 'base64')).digest().subarray(0, 16);
  return [...digest]
    .flatMap((byte) => [byte >> 4, byte & 15])
    .map((nibble) => String.fromCharCode(97 + nibble))
    .join('');
}
