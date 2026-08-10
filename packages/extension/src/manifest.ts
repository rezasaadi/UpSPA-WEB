import type { ManifestV3Export } from '@crxjs/vite-plugin';
const manifest: ManifestV3Export = {
  manifest_version: 3,
  name: 'UpSPA-Web Evaluation Extension',
  version: '0.1.0',
  key: 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAnfCzGkrgj8Q8+cgiXck+4AcN7ilWsC5nMdYZSxW3OU3XVr9u4vFmZtXqfU7o0PGEoDixcOXVj0GwEZk+xFwEe/pETwwAh+VsnkHkRrQ8W2LqdGRLRYFtdT1V1AzQ1WCH97ZIb/1ssoCDXe6tXOidlMWk/EPIUz2lnG3SISAlWe0t/tuJN6Uj+fyyzAbQzVDZ1rzj8KWC1sTvFNsKy4DRNt8OmLGYk/WFy5bARbqjnatNRThWZyv43k0WFvCRu7vV9jq7gNfsvaJLr4V6g9KLaJrqgMV2bNo9ZXundfHYJ/4d+tmg/jdgBAd6qXohcg1qpXUddP8NF/JpSJJNiUis/wIDAQAB',
  description: 'Instrumented UpSPA browser implementation for controlled experiments.',
  permissions: ['storage', 'scripting', 'tabs'],
  host_permissions: ['<all_urls>'],
  content_security_policy: {
    extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';",
  },
  background: {
    service_worker: 'src/background/index.ts',
    type: 'module',
  },
  content_scripts: [
    {
      matches: ['<all_urls>'],
      js: ['src/content/index.ts'],
      run_at: 'document_start',
    },
  ],
};
export default manifest;
