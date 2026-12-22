import type { ChartKind } from './chart-settings';
import type { Point } from './preview-data';

export const fieldAspect = 10 / 6;

function fieldValue(kind: ChartKind, x: number, y: number, angular: boolean) {
  // Express both offsets in units of field height before measuring angle or distance.
  const dx = (x - 0.5) * fieldAspect;
  const dy = y - 0.5;
  if (angular) return (Math.atan2(dy, dx) / (2 * Math.PI) + 1) % 1;
  const hill = (cx: number, cy: number, radius: number) => Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / radius ** 2);
  switch (kind) {
    case 'temperature': return 0.68 * (1 - x) + 0.43 * hill(0.34, 0.65, 0.28) + 0.31 * hill(0.71, 0.28, 0.18);
    case 'stress': {
      const radius = Math.hypot(dx, dy);
      if (radius < 0.16) return null;
      return 1 + (1 - 2 * Math.cos(2 * Math.atan2(dy, dx))) * (0.16 / radius) ** 2;
    }
    case 'displacement': return Math.sin(x * Math.PI * 2) * Math.sin(y * Math.PI) * (0.5 + x);
    default: return 1.12 * hill(0.32, 0.69, 0.31) - 0.83 * hill(0.63, 0.28, 0.29) + 0.59 * hill(0.9, 0.59, 0.22) + 0.18 * Math.sin(5.4 * x + 8.1 * y);
  }
}

export function sampleField(kind: ChartKind, angular: boolean) {
  // A circular hole requires square sampling cells as well as equal axes.
  const columns = kind === 'stress' ? 60 : kind === 'heatmap' && !angular ? 20 : 56;
  const rows = kind === 'stress' ? 36 : kind === 'heatmap' && !angular ? 11 : 32;
  const values = Array.from({ length: rows }, (_, j) => Array.from({ length: columns }, (_, i) =>
    fieldValue(kind, (i + 0.5) / columns, 1 - (j + 0.5) / rows, angular)));
  if (angular) return values;
  const finite = values.flat().filter(v => v !== null);
  const min = Math.min(...finite);
  const span = Math.max(...finite) - min || 1;
  return values.map(row => row.map(v => v === null ? null : (v - min) / span));
}

/** Marching squares on cell centres; the mean resolves diagonal saddle cases. */
export function contourSegments(values: (number | null)[][], level: number, cyclic = false): [Point, Point][] {
  const lines: [Point, Point][] = [];
  for (let j = 0; j < values.length - 1; j++) {
    for (let i = 0; i < values[j].length - 1; i++) {
      const corners = [values[j][i], values[j][i + 1], values[j + 1][i + 1], values[j + 1][i]];
      if (corners.some(v => v === null)) continue;
      const heights = corners as number[];
      // The 0° / 360° seam is not a contour through every intermediate angle.
      if (cyclic && Math.max(...heights) - Math.min(...heights) > 0.5) continue;
      const points: Point[] = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]];
      const crossings: Point[] = [];
      for (let a = 0; a < 4; a++) {
        const b = (a + 1) % 4;
        if ((heights[a] > level) === (heights[b] > level)) continue;
        const t = (level - heights[a]) / (heights[b] - heights[a]);
        crossings.push([
          points[a][0] + (points[b][0] - points[a][0]) * t + 0.5,
          points[a][1] + (points[b][1] - points[a][1]) * t + 0.5,
        ]);
      }
      if (crossings.length === 2) lines.push([crossings[0], crossings[1]]);
      if (crossings.length === 4) {
        const high = heights.reduce((a, b) => a + b, 0) / 4 > level;
        if (high !== (heights[0] > level)) crossings.push(crossings.shift()!);
        lines.push([crossings[0], crossings[1]], [crossings[2], crossings[3]]);
      }
    }
  }
  return lines;
}
