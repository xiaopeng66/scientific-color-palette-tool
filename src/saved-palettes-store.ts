import { decodeSavedPalettes, type SavedPalette } from './saved-palettes';
import { savedPalettesKey } from './studio-model';

export type SavedPaletteSnapshot = {
  raw: string | null;
  entries: SavedPalette[];
  validCount: number;
  invalidCount: number;
  damaged: boolean;
  readError?: 'storage' | 'syntax' | 'format';
};

export type PaletteCommitResult =
  | { status: 'committed'; snapshot: SavedPaletteSnapshot }
  | { status: 'conflict' | 'damaged' | 'unavailable' | 'failed' | 'invalid' };

type ReadStorage = Pick<Storage, 'getItem'>;
type WriteStorage = Pick<Storage, 'getItem' | 'setItem'>;
type LockManagerLike = {
  request<T>(name: string, options: { mode: 'exclusive' }, callback: () => T | Promise<T>): Promise<T>;
};

function localStorageOrUndefined(): Storage | undefined {
  try { return globalThis.localStorage; }
  catch { return undefined; }
}

function lockManagerOrUndefined(): LockManagerLike | undefined {
  if (typeof navigator === 'undefined') return undefined;
  return (navigator as Navigator & { locks?: LockManagerLike }).locks;
}

/** Read and diagnose the original byte string without discarding malformed records. */
export function readSavedPaletteSnapshot(storage: ReadStorage | undefined = localStorageOrUndefined()): SavedPaletteSnapshot {
  if (!storage) return { raw: null, entries: [], validCount: 0, invalidCount: 0, damaged: false, readError: 'storage' };
  let raw: string | null;
  try { raw = storage.getItem(savedPalettesKey); }
  catch { return { raw: null, entries: [], validCount: 0, invalidCount: 0, damaged: false, readError: 'storage' }; }
  if (raw === null) return { raw, entries: [], validCount: 0, invalidCount: 0, damaged: false };

  let parsed: unknown;
  try { parsed = JSON.parse(raw); }
  catch { return { raw, entries: [], validCount: 0, invalidCount: 0, damaged: true, readError: 'syntax' }; }
  if (!Array.isArray(parsed)) return { raw, entries: [], validCount: 0, invalidCount: 0, damaged: true, readError: 'format' };

  const entries = decodeSavedPalettes(raw);
  const invalidCount = parsed.length - entries.length;
  return { raw, entries, validCount: entries.length, invalidCount, damaged: invalidCount > 0 };
}

function encodedEntries(entries: readonly SavedPalette[]): string | undefined {
  try {
    const text = JSON.stringify(entries);
    if (typeof text !== 'string') return undefined;
    const parsed: unknown = JSON.parse(text);
    if (!Array.isArray(parsed) || decodeSavedPalettes(text).length !== parsed.length) return undefined;
    return text;
  } catch { return undefined; }
}

async function transact(
  expectedRaw: string | null,
  next: readonly SavedPalette[],
  storage: WriteStorage | undefined,
  mode: 'commit' | 'repair',
  repairDamaged: boolean,
): Promise<PaletteCommitResult> {
  const text = encodedEntries(next);
  if (text === undefined) return { status: 'invalid' };
  const lock = lockManagerOrUndefined();
  const target = storage ?? localStorageOrUndefined();
  if (!lock || !target) return { status: 'unavailable' };

  try {
    return await lock.request(`scientific-palette-library:${savedPalettesKey}`, { mode: 'exclusive' }, () => {
      const current = readSavedPaletteSnapshot(target);
      if (current.readError === 'storage') return { status: 'failed' } as const;
      if (current.raw !== expectedRaw) return { status: 'conflict' } as const;
      if (mode === 'repair') {
        if (!repairDamaged || !current.damaged || !next.length) return { status: 'invalid' } as const;
      } else if (current.damaged) return { status: 'damaged' } as const;

      try { target.setItem(savedPalettesKey, text); }
      catch { return { status: 'failed' } as const; }
      const written = readSavedPaletteSnapshot(target);
      if (written.readError === 'storage' || written.raw !== text || written.damaged || written.validCount !== next.length) {
        return { status: 'failed' } as const;
      }
      return { status: 'committed', snapshot: written } as const;
    });
  } catch { return { status: 'failed' }; }
}

/** Commit only if the exact library snapshot observed by the caller is still current. */
export function commitSavedPaletteSnapshot(
  expectedRaw: string | null,
  next: readonly SavedPalette[],
  storage?: WriteStorage,
): Promise<PaletteCommitResult> {
  return transact(expectedRaw, next, storage, 'commit', false);
}

/** Replace damaged data only after an explicit, acknowledged backup and a complete valid replacement. */
export function repairSavedPaletteSnapshot(
  expectedRaw: string | null,
  next: readonly SavedPalette[],
  options: { repairDamaged: true },
  storage?: WriteStorage,
): Promise<PaletteCommitResult> {
  return transact(expectedRaw, next, storage, 'repair', options?.repairDamaged === true);
}
