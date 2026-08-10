#!/usr/bin/env node
const api = process.env.TOXIPROXY_API ?? 'http://localhost:8474';
const proxies = [
  { name: 'ls', listen: '0.0.0.0:13000', upstream: 'ls:3000' },
  { name: 'sp1', listen: '0.0.0.0:18081', upstream: 'sp1:8080' },
  { name: 'sp2', listen: '0.0.0.0:18082', upstream: 'sp2:8080' },
  { name: 'sp3', listen: '0.0.0.0:18083', upstream: 'sp3:8080' },
];

function argument(name, fallback = undefined) {
  const prefix = `--${name}=`;
  const value = process.argv.find((item) => item.startsWith(prefix))?.slice(prefix.length);
  return value ?? fallback;
}

async function request(path, init = {}) {
  const response = await fetch(`${api}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${init.method ?? 'GET'} ${path}: HTTP ${response.status}: ${text}`);
  return text ? JSON.parse(text) : null;
}

const rttMs = Number(argument('rtt-ms', '0'));
const jitterMs = Number(argument('jitter-ms', '0'));
const bandwidthMbps = Number(argument('bandwidth-mbps', '0'));
const disabled = argument('disable', '');
const delayed = argument('delay-only', '');
const timeout = argument('timeout', '');
if (![rttMs, jitterMs, bandwidthMbps].every(Number.isFinite)) throw new Error('numeric network arguments required');
if (rttMs < 0 || jitterMs < 0 || bandwidthMbps < 0) throw new Error('network arguments cannot be negative');

await request('/populate', { method: 'POST', body: JSON.stringify(proxies) });
await request('/reset', { method: 'POST', body: '{}' });

async function toxic(proxy, body) {
  await request(`/proxies/${proxy}/toxics`, { method: 'POST', body: JSON.stringify(body) });
}

const selected = delayed ? proxies.filter((proxy) => proxy.name === delayed) : proxies;
const oneWayLatency = Math.round(rttMs / 2);
const oneWayJitter = Math.round(jitterMs / 2);
for (const proxy of selected) {
  if (oneWayLatency || oneWayJitter) {
    for (const stream of ['upstream', 'downstream']) {
      await toxic(proxy.name, {
        name: `latency_${stream}`,
        type: 'latency',
        stream,
        toxicity: 1,
        attributes: { latency: oneWayLatency, jitter: oneWayJitter },
      });
    }
  }
  if (bandwidthMbps) {
    const rate = Math.round(bandwidthMbps * 1000 / 8);
    for (const stream of ['upstream', 'downstream']) {
      await toxic(proxy.name, {
        name: `bandwidth_${stream}`,
        type: 'bandwidth',
        stream,
        toxicity: 1,
        attributes: { rate },
      });
    }
  }
}

if (timeout) {
  await toxic(timeout, {
    name: 'timeout_downstream', type: 'timeout', stream: 'downstream', toxicity: 1,
    attributes: { timeout: 0 },
  });
}
if (disabled) {
  const proxy = proxies.find((candidate) => candidate.name === disabled);
  if (!proxy) throw new Error(`unknown proxy: ${disabled}`);
  await request(`/proxies/${disabled}`, { method: 'POST', body: JSON.stringify({ ...proxy, enabled: false }) });
}

const state = await request('/proxies');
console.log(JSON.stringify({
  emulator: await request('/version'),
  target_rtt_ms: rttMs,
  target_jitter_ms: jitterMs,
  bandwidth_mbps: bandwidthMbps || null,
  applied_one_way_latency_ms: oneWayLatency,
  applied_one_way_jitter_ms: oneWayJitter,
  disabled_proxy: disabled || null,
  delayed_proxy_only: delayed || null,
  timeout_proxy: timeout || null,
  proxies: state,
}, null, 2));
