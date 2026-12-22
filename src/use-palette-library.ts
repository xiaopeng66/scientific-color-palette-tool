import { useEffect, useRef, useState } from 'react';
import { libraryRecipe, type SavedPalette } from './saved-palettes';
import { commitSavedPaletteSnapshot, readSavedPaletteSnapshot, repairSavedPaletteSnapshot } from './saved-palettes-store';
import { savedPalettesKey } from './studio-model';

type Change = 'save' | 'undo' | 'repair';

// A restored library may reuse an ID. The family and the actual recipe must both survive.
export function sameSource(selected: SavedPalette, latest: SavedPalette | undefined) {
  return selected === latest || (selected.id === latest?.id && (selected.family ?? selected.id) === (latest.family ?? latest.id)
    && JSON.stringify(libraryRecipe(selected)) === JSON.stringify(libraryRecipe(latest)));
}

export function usePaletteLibrary(editing: boolean, notify: (message: string) => void) {
  const [snapshot, setSnapshot] = useState(() => readSavedPaletteSnapshot());
  const [previous, setPrevious] = useState<{ raw: string | null; entries: SavedPalette[] }>();
  const [stale, setStale] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [fileReading, setFileReading] = useState(false);
  const pending = useRef(false);

  function refresh() {
    if (pending.current) return;
    setSnapshot(readSavedPaletteSnapshot());
    setPrevious(undefined);
    setStale(false);
    setError('');
  }

  function canUseSource() {
    if (stale || pending.current || snapshot.readError === 'storage') return false;
    // A click can arrive before another window's storage event.
    try {
      if (localStorage.getItem(savedPalettesKey) === snapshot.raw) return true;
    } catch { /* Ask the user to reload before using an unverified source. */ }
    setPrevious(undefined);
    setStale(true);
    return false;
  }

  useEffect(() => {
    if (!editing && !busy && stale) refresh();
    const changed = (event: StorageEvent) => {
      if (event.key !== null && event.key !== savedPalettesKey) return;
      const current = readSavedPaletteSnapshot();
      if (current.raw === snapshot.raw && current.readError === snapshot.readError) return;
      setPrevious(undefined);
      if (editing || pending.current) setStale(true);
      else setSnapshot(current);
    };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, [snapshot, editing, busy, stale]);

  async function save(next: SavedPalette[], message: string, change: Change = 'save') {
    if (pending.current || stale || snapshot.readError === 'storage') return false;
    if (snapshot.damaged && change !== 'repair') return false;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const result = change === 'repair'
        ? await repairSavedPaletteSnapshot(snapshot.raw, next, { repairDamaged: true })
        : await commitSavedPaletteSnapshot(snapshot.raw, next);
      if (result.status !== 'committed') {
        if (result.status === 'conflict' || result.status === 'damaged') {
          setStale(true);
          setPrevious(undefined);
        } else {
          setError(result.status === 'unavailable' ? '当前浏览器无法协调多个页面的写入。请使用支持 Web Locks 的本机或 HTTPS 页面，或先导出方案 JSON。'
            : '写入失败，请检查浏览器存储权限和剩余空间，或先导出方案 JSON。');
        }
        return false;
      }
      setPrevious(change === 'save' ? { raw: result.snapshot.raw, entries: snapshot.entries } : undefined);
      setSnapshot(result.snapshot);
      notify(message);
      return true;
    } catch {
      setError('无法写入配色库，请检查浏览器存储权限后重试。');
      return false;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  const undo = previous && previous.raw === snapshot.raw && !stale && !snapshot.damaged
    ? () => save(previous.entries, '已撤销库操作', 'undo') : undefined;
  return { snapshot, entries: snapshot.entries, save, undo, busy: busy || fileReading, setFileReading, stale, error, refresh, canUseSource };
}

export type LibraryState = ReturnType<typeof usePaletteLibrary>;
