import { describe, expect, it, vi } from 'vitest';
import { readImportFile, validateImportText } from '../src/import-limits';

describe('import byte limits', () => {
  it.each(['palette', 'library'] as const)('counts UTF-8 bytes rather than characters for %s text', kind => {
    const bytes = (kind === 'palette' ? 1 : 8) * 1024 * 1024;
    const text = '研'.repeat(Math.floor(bytes / 3));
    expect(() => validateImportText(text, kind)).not.toThrow();
    expect(() => validateImportText(text + '研', kind)).toThrow(/MiB/);
  });

  it('checks decoded text again when a file reports an inconsistent byte size', async () => {
    const bytes = vi.fn().mockResolvedValue(new TextEncoder().encode(' '.repeat(1024 * 1024 + 1)).buffer);
    const file = { size: 10, arrayBuffer: bytes } as unknown as File;
    await expect(readImportFile(file, 'palette')).rejects.toThrow(/1 MiB/);
    expect(bytes).toHaveBeenCalledOnce();
  });

  it.each([
    ['isolated continuation byte', [0x80]],
    ['overlong sequence', [0xc0, 0xaf]],
    ['UTF-16 surrogate', [0xed, 0xa0, 0x80]],
    ['out-of-range code point', [0xf4, 0x90, 0x80, 0x80]],
    ['truncated sequence', [0xe2, 0x82]],
  ] as const)('rejects invalid UTF-8 (%s) instead of silently replacing it', async (_variant, invalidBytes) => {
    const prefix = new TextEncoder().encode('{"name":"');
    const suffix = new TextEncoder().encode('"}');
    const bytes = new Uint8Array(prefix.length + invalidBytes.length + suffix.length);
    bytes.set(prefix);
    bytes.set(invalidBytes, prefix.length);
    bytes.set(suffix, prefix.length + invalidBytes.length);
    const file = new File([bytes], 'palette.json');
    await expect(file.text()).resolves.toContain('\uFFFD');
    await expect(readImportFile(file, 'palette')).rejects.toThrow(/UTF-8/);
  });

  it('preserves valid UTF-8 File contents', async () => {
    const file = new File(['{"name":"科研配色"}'], 'palette.json');
    await expect(readImportFile(file, 'palette')).resolves.toBe('{"name":"科研配色"}');
  });
});
