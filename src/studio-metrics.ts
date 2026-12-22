import { getPaletteProofs, getPaletteWarnings, rampStatistics, type FillModel } from './accessibility';
import type { PaletteKind } from './palette-library';

export type StudioMetrics = {
  normal: number;
  vision: number;
  gray: number;
  contrast: number;
  visionContrast: number;
  fillContrast?: number;
  visionFillContrast?: number;
  uniformity: number;
  balance: number;
  warnings: string[];
};

export function studioMetrics(colors: readonly string[], kind: PaletteKind, background = '#FFFFFF', fillModel?: FillModel, continuous = true): StudioMetrics {
  const proofs = getPaletteProofs(colors, background, fillModel);
  return {
    normal: proofs[0].minimumDifference,
    gray: proofs[1].minimumDifference,
    vision: Math.min(...proofs.slice(2).map(proof => proof.minimumDifference)),
    contrast: proofs[0].contrast,
    visionContrast: Math.min(...proofs.slice(2).map(proof => proof.contrast)),
    ...(fillModel && {
      fillContrast: proofs[0].fillContrast,
      visionFillContrast: Math.min(...proofs.slice(2).map(proof => proof.fillContrast ?? 1)),
    }),
    ...rampStatistics(colors, kind, 'normal', continuous),
    warnings: getPaletteWarnings(colors, kind, proofs, background, fillModel, undefined, continuous),
  };
}
