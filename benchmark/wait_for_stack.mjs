const lsBaseUrl = (process.env.LS_BASE_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
const spEndpoints = process.env.SP_ENDPOINTS_JSON
  ? JSON.parse(process.env.SP_ENDPOINTS_JSON)
  : [
      { id: 1, baseUrl: 'http://localhost:8081' },
      { id: 2, baseUrl: 'http://localhost:8082' },
      { id: 3, baseUrl: 'http://localhost:8083' },
    ];
const toxiproxyApi = process.env.TOXIPROXY_API ?? 'http://localhost:8474';
const targets = [
  `${lsBaseUrl}/health`,
  ...spEndpoints.map((sp) => `${sp.baseUrl}/v1/health`),
  `${toxiproxyApi}/version`,
];

const deadline = Date.now() + Number(process.env.STACK_WAIT_MS ?? 120_000);
for (const target of targets) {
  let ready = false;
  while (!ready && Date.now() < deadline) {
    try {
      ready = (await fetch(target)).ok;
    } catch {}
    if (!ready) await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  if (!ready) throw new Error(`SERVICE_NOT_READY: ${target}`);
}

console.log('UpSPA-Web services are ready');
