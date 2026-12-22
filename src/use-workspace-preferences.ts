import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { VisionMode } from './accessibility';
import type { ExportFormat } from './exporters';
import { preferencesKey, readPreferences, type Work } from './studio-model';

function readRaw() {
  try { return localStorage.getItem(preferencesKey); }
  catch { return undefined; }
}

export function openWorkspace() {
  const raw = readRaw();
  return { raw, initial: readPreferences(raw) };
}

const unreadable = '浏览器未能记住当前修改，请导出 JSON 备份。';
const conflict = '其他页面已更新工作台。本页暂停自动保存，请用「保存」另存配色，或导出 JSON 后刷新页面。';

// A fresh preset and its reloaded copy can construct the same fields in a
// different order. Undo in another tab must reproduce the exact saved bytes.
function serializeWorkspace(workspace: object) {
  return JSON.stringify(workspace, (_, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
  });
}

function reorderedSnapshot(raw: string | null, text: string) {
  if (!raw) return false;
  try {
    const original = JSON.parse(raw);
    return JSON.stringify(original) === raw && serializeWorkspace(original) === text;
  } catch { return false; }
}

export function useWorkspacePreferences(raw: ReturnType<typeof readRaw>, work: Work, visionMode: VisionMode,
  exportFormat: ExportFormat, discipline: string, recent: string[]) {
  const [warning, setWarning] = useState('');
  const text = useMemo(() => serializeWorkspace({ ...work, visionMode, exportFormat, discipline, recent }),
    [work, visionMode, exportFormat, discipline, recent]);
  const saved = useRef({ raw, text });
  useLayoutEffect(() => {
    let active = true;
    let timer: number | undefined;
    function needsWrite() {
      const stored = readRaw();
      if (stored === undefined || saved.current.raw === undefined) { setWarning(unreadable); return false; }
      if (stored === text) saved.current = { raw: stored, text };
      else if (stored !== saved.current.raw && stored === saved.current.text && reorderedSnapshot(saved.current.raw, stored)) {
        saved.current.raw = stored;
      }
      if (stored !== saved.current.raw) { setWarning(conflict); return false; }
      setWarning('');
      return stored !== text;
    }
    function changed(event: StorageEvent) {
      if (event.key !== null && event.key !== preferencesKey) return;
      // A second tab can undo its edit. Resume our pending work only once
      // the stored bytes agree again. persist() checks again under the lock.
      window.clearTimeout(timer);
      if (needsWrite() && text !== saved.current.text) timer = window.setTimeout(autosave, 220);
    }
    function persist() {
      if (!active || text === saved.current.text || !needsWrite()) return;
      try {
        localStorage.setItem(preferencesKey, text);
        saved.current = { raw: text, text };
      } catch { setWarning(unreadable); }
    }
    async function autosave() {
      try {
        if (navigator.locks) await navigator.locks.request(preferencesKey, { mode: 'exclusive' }, persist);
        else persist();
      } catch { if (active) setWarning(unreadable); }
    }
    // Undo can return directly to a saved state after a failed write. Recheck for a concurrent edit too.
    if (text === saved.current.text) needsWrite();
    else timer = window.setTimeout(autosave, 220);
    // pagehide cannot wait for a queued lock. Flush a pending edit synchronously after rechecking storage.
    window.addEventListener('pagehide', persist);
    window.addEventListener('storage', changed);
    return () => {
      active = false;
      window.clearTimeout(timer);
      window.removeEventListener('pagehide', persist);
      window.removeEventListener('storage', changed);
    };
  }, [text]);
  return warning;
}
