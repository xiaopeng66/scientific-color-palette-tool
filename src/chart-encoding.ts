import type { ChartKind, ChartSettings } from './chart-settings';
import type { Group } from './studio-types';

// Group identity transports each sample and marker through palette reordering.
export function assignSamples(groups: readonly Group[]) {
  // Natural sorting treats distinct IDs such as group-1 and group-01 as equal.
  const sorted = [...groups].sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true })
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const sampleIndex = new Map<string, number>();
  const available = new Set(Array.from({ length: 12 }, (_, i) => i));
  for (const group of sorted) {
    const n = Number(group.id.match(/^group-(\d+)$/)?.[1]) - 1;
    if (available.delete(n)) sampleIndex.set(group.id, n);
  }
  for (const group of sorted) {
    if (sampleIndex.has(group.id)) continue;
    const next = available.values().next().value!;
    sampleIndex.set(group.id, next);
    available.delete(next);
  }
  return sampleIndex;
}

export function textureStyle(sample: number) {
  return { angle: sample % 4 * 45, spacing: 3 + Math.floor(sample / 4) };
}

const shapes = ['circle', 'square', 'triangle', 'diamond', 'inverted', 'cross'] as const;
const scatter = (kind: ChartKind) => ['scatter', 'prediction', 'residual'].includes(kind);
export const bars = (kind: ChartKind) => ['bar', 'errorbar', 'boxplot', 'violin'].includes(kind);
export function showsMarkers(kind: ChartKind, marker: ChartSettings['marker']) {
  return scatter(kind) || (!bars(kind) && (marker === 'auto' ? kind === 'line' || kind === 'multipanel' : marker !== 'none'));
}

export function seriesStyle(frame: { settings: ChartSettings; redundant: boolean }, kind: ChartKind, sample: number) {
  const { lineStyle, marker, lineWidth } = frame.settings;
  const dots = scatter(kind);
  const showPoints = showsMarkers(kind, marker);
  const auto = marker === 'auto' || marker === 'none';
  const shape = auto ? shapes[frame.redundant ? sample % shapes.length : 0] : marker;
  const hollow = auto && frame.redundant && sample >= shapes.length;
  const sequences = ['', '5 2', '1 2', '5 2 1 2', '9 2', '2 2', '7 2 2 2', '2 1 1 2', '9 3 1 3', '3 1', '4 1 2 1', '6 2 1 2 1 2'];
  const dash = lineStyle === 'auto'
    ? frame.redundant ? sequences[showPoints && auto ? Math.floor(sample / shapes.length) : sample] : ''
    : { solid: '', dashed: '5 2', dotted: '1 2', dashdot: '5 2 1 2' }[lineStyle];
  const strokeDasharray = dash ? dash.split(' ').map(segment => Math.round(+segment * Math.max(0.8, lineWidth) * 100) / 100).join(' ') : undefined;
  return { showPoints, line: !dots && !bars(kind), strokeDasharray, shape, hollow };
}
