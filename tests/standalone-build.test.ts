import { beforeAll, describe, expect, it } from 'vitest';
import { build } from 'vite';

describe('standalone release', () => {
  let html = '';
  let fileNames: string[] = [];

  beforeAll(async () => {
    const result = await build({ mode: 'standalone', logLevel: 'silent', build: { write: false } });
    if (Array.isArray(result) || !('output' in result)) throw new Error('Expected one build output.');
    const entry = result.output.find(file => file.type === 'asset' && file.fileName === 'index.html');
    if (!entry || entry.type !== 'asset') throw new Error('Missing standalone HTML.');
    html = typeof entry.source === 'string' ? entry.source : new TextDecoder().decode(entry.source);
    fileNames = result.output.map(file => file.fileName);
  }, 20000);

  it('finishes lazy import processing before embedding the application', () => {
    expect(fileNames).toEqual(['index.html']);
    expect(html).not.toMatch(/__VITE_(?:PRELOAD|ASSET|PUBLIC_ASSET)__/);
    expect(html.match(/<script\b[^>]*type="module"/g)).toHaveLength(1);
    expect(html).toContain('<style>');
  });

  it('keeps the favicon and application images available without the assets directory', () => {
    expect(html).toMatch(/<link\b[^>]*rel="icon"[^>]*href="data:image\/svg\+xml/);
    expect(html).not.toMatch(/["'`]\/?(?:\.\/)?assets\//);
    expect(html).not.toMatch(/<script\b[^>]*\bsrc=/);
  });

  it('rejects a split release instead of deleting resources the application still needs', async () => {
    await expect(build({
      mode: 'standalone', logLevel: 'silent',
      build: { write: false, rolldownOptions: { output: { codeSplitting: true } } },
    })).rejects.toThrow(/未内嵌|代码分块/);
  }, 20000);
});
