import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { build } from 'vite';

describe('GitHub Pages release', () => {
  const basePath = '/scientific-color-palette-tool/';
  let html = '';
  let script = '';
  let fileNames: string[] = [];

  beforeAll(async () => {
    vi.stubEnv('PAGES_BASE_PATH', basePath);
    const result = await build({ mode: 'production', logLevel: 'silent', build: { write: false } });
    if (Array.isArray(result) || !('output' in result)) throw new Error('Expected one build output.');
    fileNames = result.output.map(file => file.fileName);
    for (const file of result.output) {
      if (file.type === 'chunk') script += file.code;
      if (file.type === 'asset' && file.fileName === 'index.html') {
        html = typeof file.source === 'string' ? file.source : new TextDecoder().decode(file.source);
      }
    }
  }, 20000);

  afterAll(() => vi.unstubAllEnvs());

  it('serves every entry asset from the repository subpath', () => {
    expect(html).toContain('id="root"');
    const urls = [...html.matchAll(/(?:src|href)="([^"]+)"/g)]
      .map(match => match[1]).filter(url => !url.startsWith('data:'));
    expect(urls.length).toBeGreaterThan(1);
    for (const url of urls) {
      expect(url).toMatch(/^\/scientific-color-palette-tool\/assets\//);
      expect(fileNames).toContain(url.slice(basePath.length));
    }
    expect(html).not.toMatch(/(?:src|href)="\/assets\//);
  });

  it('keeps the optimization worker and source links within the deployment base', () => {
    expect(fileNames.some(name => /palette-optimizer\.worker-.*\.js$/.test(name))).toBe(true);
    expect(script).toContain(basePath);
    expect(script).not.toMatch(/__VITE_(?:PRELOAD|ASSET|PUBLIC_ASSET)__/);
  });

  it('includes the private-data-free view endpoint only in the website build', () => {
    expect(script).toContain('https://welfare-hit.1847531284.workers.dev/palette');
    expect(script).toContain('隐私与访问统计');
  });

  it('keeps standalone self-contained when the website uses a subpath', async () => {
    const result = await build({ mode: 'standalone', logLevel: 'silent', build: { write: false } });
    if (Array.isArray(result) || !('output' in result)) throw new Error('Expected one build output.');
    expect(result.output.map(file => file.fileName)).toEqual(['index.html']);
    const entry = result.output.find(file => file.type === 'asset' && file.fileName === 'index.html');
    if (!entry || entry.type !== 'asset') throw new Error('Expected standalone HTML.');
    const standalone = typeof entry.source === 'string' ? entry.source : new TextDecoder().decode(entry.source);
    expect(standalone.includes(`${basePath}assets/`)).toBe(false);
    expect(standalone).not.toMatch(/<script\b[^>]*\bsrc=/);
    expect(standalone).not.toMatch(/welfare-hit|X-Palette-View|scientific-palette:visits|隐私与访问统计/);
  }, 20000);
});
