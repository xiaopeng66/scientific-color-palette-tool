import { differenceCiede2000 } from 'culori';
import { relativeLuminance } from './accessibility';
import type { Group, Relation } from './studio-types';
import { asHex, orderRamp, perceptual } from './palette-linking';

const difference = differenceCiede2000();
const levelOf = (group: Group, i: number) => Number(group.role.match(/\d+/)?.[0] ?? i + 1);
const partnerOf = (groups: readonly Group[], role: string) => groups.findIndex(g => g.role === `${role.slice(0, -1)}${role.endsWith('A') ? 'B' : 'A'}`);

/** Case-sensitive key shared by automatic names, file imports and data matching. */
export const groupNameKey = (name: string) => name.normalize('NFC').replace(/\p{White_Space}+/gu, ' ').replace(/^ | $/g, '');

export function groupRoles(relation: Relation, count: number, anchorIndex: number): string[] {
  return Array.from({ length: count }, (_, i) => {
    switch (relation) {
      case 'control': return i === anchorIndex ? '对照组' : '处理组';
      case 'focus': return i === anchorIndex ? '重点组' : '参照组';
      case 'primary': return i === anchorIndex ? '主组' : '次组';
      case 'paired': return `配对 ${Math.floor(i / 2) + 1}${i % 2 ? 'B' : 'A'}`;
      case 'layered': return `层级 ${i + 1}`;
      case 'equal': return '等权组';
    }
  });
}

export function roleLeader(groups: readonly Group[] | undefined, relation: Relation, anchor: number) {
  const role = relation === 'primary' ? '主组' : relation === 'focus' ? '重点组' : relation === 'control' ? '对照组' : '';
  const index = role ? groups?.findIndex(g => g.role === role) : -1;
  return index != null && index >= 0 ? index : anchor;
}

export function fillGroups(groups: readonly Group[] | undefined, count: number, relation: Relation, anchor: number) {
  const existing = groups?.slice(0, count) ?? [];
  const roles = groupRoles(relation, count, roleLeader(existing, relation, anchor));
  const used = new Set(existing.map(g => g.id));
  const usedNames = new Set(existing.map(g => groupNameKey(g.name)));
  const usedRoles = new Set(existing.map(g => g.role));
  return roles.map((role, i) => {
    if (existing[i]) return { ...existing[i] };
    let n = i + 1;
    const groupId = () => `group-${String(n).padStart(2, '0')}`;
    const groupName = () => n <= 26 ? `组 ${String.fromCharCode(64 + n)}` : `组 ${n}`;
    while (used.has(groupId()) || usedNames.has(groupNameKey(groupName()))) n++;
    if (relation === 'paired' || relation === 'layered') role = roles.find(r => !usedRoles.has(r)) ?? role;
    const result = { id: groupId(), name: groupName(), role };
    used.add(result.id);
    usedNames.add(groupNameKey(result.name));
    usedRoles.add(role);
    return result;
  });
}

/** Rebuild role geometry only on an explicit relationship change. Later drags
 * transform that geometry as a whole without redefining the experimental roles. */
export function applyRoles(colors: readonly string[], locks: readonly boolean[], anchor: number, relation: Relation, groups?: readonly Group[]) {
  if (relation === 'equal') return [...colors];
  const entries = fillGroups(groups, colors.length, relation, anchor);
  const lead = roleLeader(entries, relation, anchor);
  const base = colors.map(perceptual);
  return base.map((v, i) => {
    if (i === anchor || locks[i]) return colors[i];
    const role = entries[i].role;
    if (relation === 'paired') {
      const other = partnerOf(entries, role);
      if (other < 0) return colors[i];
      const source = other === anchor || locks[other] || role.endsWith('B') ? other : i;
      const first = base[source];
      const companion = source !== i;
      const signedStep = first.l < 0.58 ? 0.23 : -0.23;
      return companion ? asHex({ ...first, l: first.l + signedStep, c: Math.max(0.05, first.c * 0.75) }) : colors[i];
    }
    if (relation === 'layered') {
      const level = levelOf(entries[i], i);
      const position = levelOf(entries[anchor], anchor);
      const max = Math.max(...entries.map(levelOf));
      const root = base[anchor];
      const delta = level - position;
      const l = root.l + (delta > 0 ? (0.92 - root.l) * delta / Math.max(1, max - position) : (root.l - 0.27) * delta / Math.max(1, position - 1));
      return asHex({ ...v, l, h: root.h! + 8 * delta });
    }
    if (i === lead) return colors[i];
    if (relation === 'control') {
      const d = (i - lead + colors.length) % colors.length;
      const arc = (d / colors.length - 0.5) * 125;
      return asHex({ ...v, h: base[lead].h! + 180 + arc, l: d % 2 ? 0.56 : 0.72, c: Math.max(0.09, v.c) });
    }
    const focus = relation === 'focus';
    const backgroundL = base[lead].l < 0.64 ? 0.72 : 0.44;
    return asHex({ ...v, l: backgroundL * 0.6 + 0.4 * v.l, c: v.c * (focus ? 0.26 : 0.64) });
  });
}

/** Layer numbers survive reordering. Fit in role order and map back to group IDs. */
export function fitLayers(colors: string[], fixed: readonly boolean[], groups: readonly Group[], reserveHeadroom = false) {
  const order = colors.map((_, i) => i).sort((a, b) => levelOf(groups[a], a) - levelOf(groups[b], b));
  const sorted = order.map(i => colors[i]);
  const protectedStops = order.map(i => fixed[i]);
  const values = sorted.map(relativeLuminance);
  // A drag should preserve every proposed HEX when the layers are already in order.
  if (!reserveHeadroom && values.every((y, i) => !i || y > values[i - 1])) return colors;
  const lastFixed = protectedStops.lastIndexOf(true);
  // Only a rebuild should redistribute tones in anticipation of further additions.
  const targets = reserveHeadroom && lastFixed >= 0 ? values.map((y, i) => i <= lastFixed ? y
    : Math.max(y, values[lastFixed] + (1 - values[lastFixed]) * (i - lastFixed) / (12 - lastFixed))) : values;
  const fitted = orderRamp(sorted, protectedStops, 'sequential', sorted.map(perceptual), targets, -1, '', false);
  if (fitted.blocked) return null;
  const result = [...colors];
  order.forEach((i, position) => { result[i] = fitted.colors[position]; });
  return result;
}

/** Resolve collisions after both role and harmony constraints have been applied. */
export function separateGroups(colors: string[], locks: readonly boolean[], anchor: number, relation: Relation, groups?: readonly Group[]) {
  const entries = fillGroups(groups, colors.length, relation, anchor);
  const fixed = colors.map((_, i) => i === anchor || Boolean(locks[i]));
  if (relation === 'layered') return fitLayers(colors, fixed, entries, true);
  const assigned = colors.filter((_, i) => fixed[i]);
  const distance = (color: string) => Math.min(...assigned.map(other => difference(color, other)));
  const result = [...colors];
  colors.forEach((color, i) => {
    if (fixed[i]) return;
    let best = distance(color);
    // The cutoff triggers a search only. It is not a readability guarantee.
    if (best < 5) {
      const base = perceptual(color);
      const partner = relation === 'paired' ? partnerOf(entries, entries[i].role) : -1;
      const side = partner < 0 ? 0 : Math.sign(relativeLuminance(color) - relativeLuminance(colors[partner]));
      for (let step = 20; step <= 93; step++) {
        const candidate = asHex({ ...base, l: step / 100 });
        if (side && side * (relativeLuminance(candidate) - relativeLuminance(result[partner])) <= 0) continue;
        const score = distance(candidate);
        if (score > best) { result[i] = candidate; best = score; }
      }
    }
    assigned.push(result[i]);
  });
  return result;
}
