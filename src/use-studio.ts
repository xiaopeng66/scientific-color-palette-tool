import { useEffect, useRef, useState } from 'react';
import { adjustStudio, editPalette, groupRoles, resizePalette, setRampEndpoint, type Adjustments, type EditResult } from './studio-engine';
import { canReorder, groupAlignment, inputFor, neutralAdjustments, readWork, sameGroupSet, updatedRecipe, type Recipe, type ReorderDirection, type Work } from './studio-model';
import type { Relation, ScaleSettings } from './studio-types';
import type { LinkRule } from './palette-linking';

// The version of a working figure is intentionally separate from the serializable Work.
// History stores only that number, never a reference to the user's measurement table.
// A scheme can change without changing the bound table (preset or comparison),
// and a group edit can start a new table batch within the same scheme.
type Snapshot = { work: Work; batch: number; scheme: symbol };
type History = { past: Snapshot[]; future: Snapshot[] };

export function useStudio(initial: unknown) {
  const [snapshot, setSnapshot] = useState<Snapshot>(() => ({ work: readWork(initial), batch: 0, scheme: Symbol() }));
  const { work, batch } = snapshot;
  const sequence = useRef(0);
  const [notice, setNotice] = useState('');
  const current = useRef(snapshot);
  const history = useRef<History>({ past: [], future: [] });
  const gesture = useRef<{ start: Snapshot; history: History } | null>(null);
  function begin() { gesture.current ??= { start: current.current, history: history.current }; }
  function end() { gesture.current = null; }
  function show(next: Snapshot) { current.current = next; setSnapshot(next); }
  function gestureRecipe() { return (gesture.current?.start ?? current.current).work.recipe; }
  function rewindGesture() {
    const active = gesture.current;
    if (!active || current.current === active.start) return;
    // Restore the original adjustment base and redo branch, even if the drag continues.
    history.current = active.history;
    show(active.start);
    setNotice('');
  }
  function commit(next: Work, independent = false, newScheme = independent) {
    const before = current.current;
    if (!independent && JSON.stringify(next) === JSON.stringify(before.work)) return;
    const changed = independent || !sameGroupSet(before.work.recipe, next.recipe);
    if (changed) end();
    if (!gesture.current || gesture.current.start === before) {
      history.current = { past: [...history.current.past.slice(-49), before], future: [] };
    }
    const work = changed && !independent ? { ...next, originDetached: true as const } : next;
    show({ work, batch: changed ? ++sequence.current : before.batch, scheme: newScheme ? Symbol() : before.scheme });
  }
  function update(patch: Partial<Recipe>, message = '') {
    const { work } = current.current;
    commit({ ...work, recipe: updatedRecipe(work.recipe, patch) }, false, patch.name !== undefined);
    setNotice(message);
  }
  function select(anchorIndex: number) {
    end();
    const { work } = current.current;
    if (work.recipe.anchorIndex !== anchorIndex) show({ ...current.current, work: { ...work, recipe: updatedRecipe(work.recipe, { anchorIndex }) } });
    setNotice('');
  }
  function load(recipe: Recipe, sourceOrigin?: Recipe) {
    end(); setNotice(''); commit({ recipe, origin: recipe, sourceOrigin }, true);
    return current.current.batch;
  }
  function reset() {
    end(); setNotice('');
    const { origin, sourceOrigin, originDetached } = current.current.work;
    commit({ recipe: origin, origin, sourceOrigin }, originDetached, true);
  }
  function markSaved(name: string, version: number) {
    end();
    const stamp = (entry: Snapshot) => {
      if (entry.scheme !== current.current.scheme) return entry;
      const { work } = entry;
      return { ...entry, work: { ...work, recipe: { ...work.recipe, name, version } } };
    };
    const { past, future } = history.current;
    history.current = { past: past.map(stamp), future: future.map(stamp) };
    show(stamp(current.current));
  }
  function step(direction: 'past' | 'future') {
    end(); setNotice('');
    const stack = history.current;
    const other = stack[direction].pop();
    if (!other) return;
    stack[direction === 'past' ? 'future' : 'past'].push(current.current);
    show(other);
  }
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || document.querySelector('dialog[open]')) return;
      if (event.target instanceof HTMLElement && (event.target.closest('input:not([type="range"]), textarea, select') || event.target.isContentEditable)) return;
      const key = event.key.toLowerCase();
      if (key === 'z' || key === 'y') { event.preventDefault(); step(key === 'y' || event.shiftKey ? 'future' : 'past'); }
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);
  function apply(result: EditResult, patch: Partial<Recipe> = {}) {
    if (!result.applied) { setNotice(result.notice); return false; }
    update({ ...patch, colors: result.colors }, result.notice);
    return true;
  }
  function edit(index: number, target: string) {
    const r = gestureRecipe();
    if (target === current.current.work.recipe.colors[index] || r.locks[index]) return current.current.work.recipe.colors[index];
    if (r.colors[index] === target) rewindGesture();
    else if (r.editMode === 'single') update({ colors: r.colors.map((c, i) => index === i ? target : c) });
    else apply(editPalette({ ...inputFor(r), anchorIndex: index }, target));
    return current.current.work.recipe.colors[index];
  }
  function rebuild(patch: { linkRule?: LinkRule; relation?: Relation; scale?: ScaleSettings }) {
    end();
    const r = { ...current.current.work.recipe, ...patch };
    if (patch.linkRule === 'preserve') { update(patch); return; }
    if (patch.relation) {
      const roles = groupRoles(r.relation, r.colors.length, r.anchorIndex);
      r.groups = r.groups.map((g, i) => ({ ...g, role: roles[i] }));
    }
    const result = editPalette(inputFor(r), r.colors[r.anchorIndex], true);
    apply(result, { ...patch, groups: r.groups, editMode: 'linked' });
  }
  function adjust(key: keyof Adjustments, value: number) {
    const r = gestureRecipe();
    if (value === r.adjustments[key]) return rewindGesture();
    const adjustments = { ...r.adjustments, [key]: value };
    const result = adjustStudio({ ...inputFor(r), colors: r.adjustmentBase, anchorIndex: r.adjustmentAnchorIndex ?? r.anchorIndex }, adjustments);
    if (Object.values(adjustments).every(v => !v)) update({ colors: r.adjustmentBase, adjustments });
    else if (key === 'retention' && !result.applied && !result.notice) update({ adjustments });
    else apply(result, { adjustments });
  }
  function clearAdjustments() {
    end();
    const r = current.current.work.recipe;
    if (!Object.values(r.adjustments).some(Boolean)) return;
    update({ colors: r.adjustmentBase, adjustments: neutralAdjustments });
  }
  function endpoint(side: 'start' | 'end', target: string) {
    const r = gestureRecipe();
    if (target === r.colors[side === 'start' ? 0 : r.colors.length - 1]) return rewindGesture();
    apply(setRampEndpoint(inputFor(r), side, target));
  }
  function resize(count: number) {
    const r = current.current.work.recipe;
    const result = resizePalette(inputFor(r), count);
    apply(result, { groups: result.groups, locks: result.locks, anchorIndex: result.anchorIndex });
  }
  function reorder(direction: ReorderDirection) {
    end();
    const r = current.current.work.recipe;
    if (!canReorder(r, direction)) return;
    const indices = r.colors.map((_, i) => i);
    const index = r.anchorIndex;
    if (direction === 'reverse') indices.reverse();
    else if (direction === 'remove') {
      if (r.kind !== 'qualitative') return resize(indices.length - 1);
      indices.splice(index, 1);
    } else [indices[index], indices[index + direction]] = [index + direction, index];
    const groups = indices.map(i => r.groups[i]);
    const removedLead = direction === 'remove' && ['主组', '对照组', '重点组'].includes(r.groups[index].role);
    update({ colors: indices.map(i => r.colors[i]), locks: indices.map(i => r.locks[i]),
      groups: removedLead ? groups.map(g => ({ ...g, role: '等权组' })) : groups,
      relation: removedLead ? 'equal' : r.relation,
      anchorIndex: direction === 'remove' ? Math.min(index, indices.length - 1) : indices.indexOf(index) },
      removedLead ? `已删除${r.groups[index].role}，其余组保留原色。可选中新的基准色后重新指定实验关系。` : '');
  }
  function lastColorChange() {
    const { recipe } = work;
    for (let index = history.current.past.length - 1; index >= 0; index--) {
      const prior = history.current.past[index];
      if (prior.batch !== batch) break;
      const before = prior.work.recipe;
      if (before.colors === recipe.colors && before.groups === recipe.groups) continue;
      const aligned = recipe.kind === 'qualitative'
        ? groupAlignment(recipe, before).map(position => before.colors[position])
        : before.colors;
      if (aligned.some((color, position) => color !== recipe.colors[position])) return aligned;
    }
  }
  const previousColors = lastColorChange();
  return { work, batch, previousColors, r: work.recipe, select, edit, begin, end, step, update, load, reset, markSaved, resize, reorder, rebuild, adjust, clearAdjustments, endpoint,
    notice, setNotice, canUndo: !!history.current.past.length, canRedo: !!history.current.future.length };
}
export type Studio = ReturnType<typeof useStudio>;
