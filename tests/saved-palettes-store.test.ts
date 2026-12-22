import { afterEach, describe, expect, it, vi } from 'vitest';
import { savedPalettesKey } from '../src/studio-model';
import {
  commitSavedPaletteSnapshot,
  readSavedPaletteSnapshot,
  repairSavedPaletteSnapshot,
} from '../src/saved-palettes-store';
import type { SavedPalette } from '../src/saved-palettes';

function palette(id: string, name = id): SavedPalette {
  return { id, name, kind: 'qualitative', colors: ['#123456', '#ABCDEF'], locks: [false, false] };
}

function memoryStorage(initial: string | null = null) {
  let raw = initial;
  return {
    getItem: vi.fn((key: string) => key === savedPalettesKey ? raw : null),
    setItem: vi.fn((key: string, value: string) => { if (key === savedPalettesKey) raw = value; }),
    raw: () => raw,
  };
}

function installLock() {
  let tail = Promise.resolve();
  const locks = {
    request: vi.fn((_name: string, _options: LockOptions, callback: () => unknown) => {
      const result = tail.then(callback);
      tail = result.then(() => undefined, () => undefined);
      return result;
    }),
  };
  vi.stubGlobal('navigator', Object.create(navigator, { locks: { value: locks } }));
  return locks;
}

afterEach(() => vi.unstubAllGlobals());

describe('saved palette storage snapshots', () => {
  it('distinguishes empty, syntax, format, and mixed-record data while retaining original bytes', () => {
    const empty = readSavedPaletteSnapshot({ getItem: () => null });
    expect(empty).toMatchObject({ raw: null, validCount: 0, invalidCount: 0, damaged: false });

    const syntax = '{not JSON';
    expect(readSavedPaletteSnapshot({ getItem: () => syntax })).toMatchObject({ raw: syntax, damaged: true, readError: 'syntax' });
    const format = '{"palettes":[]}';
    expect(readSavedPaletteSnapshot({ getItem: () => format })).toMatchObject({ raw: format, damaged: true, readError: 'format' });

    const mixed = JSON.stringify([palette('kept'), { id: 'broken', name: 'bad', kind: 'qualitative', colors: ['BAD'] }]);
    expect(readSavedPaletteSnapshot({ getItem: () => mixed })).toMatchObject({
      raw: mixed, validCount: 1, invalidCount: 1, damaged: true, entries: [expect.objectContaining({ id: 'kept' })],
    });
  });

  it('serializes same-origin commits and rejects a second write from the stale snapshot', async () => {
    const locks = installLock();
    const storage = memoryStorage();
    const [first, second] = await Promise.all([
      commitSavedPaletteSnapshot(null, [palette('first')], storage),
      commitSavedPaletteSnapshot(null, [palette('second')], storage),
    ]);
    expect([first.status, second.status].sort()).toEqual(['committed', 'conflict']);
    expect(locks.request).toHaveBeenCalledTimes(2);
    const stored = JSON.parse(storage.raw()!);
    expect(stored).toHaveLength(1);
    expect(['first', 'second']).toContain(stored[0].id);
  });

  it('refuses normal commits on damaged data and repairs only the unchanged damaged snapshot', async () => {
    installLock();
    const damagedRaw = '[{"id":"broken","name":"bad","kind":"qualitative","colors":["BAD"]}]';
    const storage = memoryStorage(damagedRaw);
    const snapshot = readSavedPaletteSnapshot(storage);
    expect((await commitSavedPaletteSnapshot(damagedRaw, [palette('new')], storage)).status).toBe('damaged');
    expect(storage.raw()).toBe(damagedRaw);

    const repaired = await repairSavedPaletteSnapshot(damagedRaw, [palette('recovered')], { repairDamaged: true }, storage);
    expect(repaired.status).toBe('committed');
    if (repaired.status === 'committed') expect(repaired.snapshot.entries.map(entry => entry.id)).toEqual(['recovered']);
    expect(snapshot.raw).toBe(damagedRaw);
    expect(storage.raw()).not.toBe(damagedRaw);
  });

  it('rejects stale repair, invalid replacement, missing locks, and failed storage writes without dropping raw data', async () => {
    const raw = '{broken';
    const staleStorage = memoryStorage('[]');
    installLock();
    expect((await repairSavedPaletteSnapshot(raw, [], { repairDamaged: true }, staleStorage)).status).toBe('conflict');

    const storage = memoryStorage(raw);
    expect((await repairSavedPaletteSnapshot(raw, [], { repairDamaged: true }, storage)).status).toBe('invalid');
    expect(storage.setItem).not.toHaveBeenCalled();
    expect((await repairSavedPaletteSnapshot(raw, [palette('duplicate'), palette('duplicate')], { repairDamaged: true }, storage)).status).toBe('invalid');
    expect(storage.raw()).toBe(raw);
    vi.stubGlobal('navigator', {});
    expect((await commitSavedPaletteSnapshot(raw, [], storage)).status).toBe('unavailable');

    installLock();
    const quota = memoryStorage(raw);
    quota.setItem.mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    expect((await repairSavedPaletteSnapshot(raw, [palette('recovered')], { repairDamaged: true }, quota)).status).toBe('failed');
    expect(quota.raw()).toBe(raw);
  });
});
