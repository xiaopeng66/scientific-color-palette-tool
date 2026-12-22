import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { strToU8, zipSync } from 'fflate';
import { version } from '../package.json';
import type { VisionMode } from './accessibility';
import { exportPalette, paperTools, type ExportFormat, type Software } from './exporters';
import { paletteSourcesText as licenses } from './palette-sources';
import { exportMetadata, neutralAdjustments, readRecipe, type Recipe } from './studio-model';

export type PaperPacket = {
  source: 'demo' | 'xy';
  batch: number;
  mode: VisionMode;
  render: (mode: VisionMode) => Promise<string>;
};
export type { Software } from './exporters';
type Options = { software?: Software; includeChart?: boolean; includeSimulation?: boolean };

export async function createPaperPackage(
  input: Recipe,
  { source, mode, render }: PaperPacket,
  { software = 'all', includeChart = source === 'demo', includeSimulation = false }: Options = {},
) {
  const current = readRecipe(input);
  // A paper package restores the visible palette as a fresh editing baseline.
  // Do not carry an earlier adjustment base into the portable JSON.
  const recipe = readRecipe({ ...current, adjustmentBase: current.colors, adjustments: neutralAdjustments });
  const { origin: _origin, ...metadata } = exportMetadata({ recipe, origin: recipe });
  const { name, kind, chartKind, groups, colors, provenance, algorithmVersion, schemaVersion, scale } = metadata;
  const qualitative = kind === 'qualitative';
  const payload: Record<string, Uint8Array> = {};
  const add = (path: string, format: ExportFormat) => {
    const text = exportPalette(colors, format, metadata);
    payload[path] = strToU8(format === 'excel' ? '\uFEFF' + text : text);
  };
  add('palette.json', 'json');
  add(qualitative ? 'groups.csv' : 'scale.csv', 'excel');
  add('swatches.svg', 'svg');
  add('legend.svg', 'legend');
  for (const [key, file] of Object.entries(paperTools(kind))) {
    if (software === 'all' || software === key) add(...file);
  }
  payload['palette-sources.txt'] = strToU8([
    `${name} · ${metadata.source}`,
    ...(provenance ? [provenance.version, provenance.attribution, provenance.license, provenance.url] : []),
    '', '色库许可原文', licenses,
  ].join('\n'));

  const figures: { path: string; mode: VisionMode }[] = [];
  if (includeChart) {
    const modes: VisionMode[] = ['normal'];
    if (includeSimulation && mode !== 'normal') modes.push(mode);
    for (const view of modes) {
      const path = `figure-${source}-${view}.svg`;
      const svg = await render(view);
      if (!svg.trim()) throw new Error('无法生成图表');
      payload[path] = strToU8(svg);
      figures.push({ path, mode: view });
    }
  }
  const files = Object.entries(payload).map(([path, bytes]) => ({
    path, bytes: bytes.byteLength, sha256: bytesToHex(sha256(bytes)),
  }));
  payload['manifest.json'] = strToU8(JSON.stringify({
    application: 'Scientific Palette Studio', version, schemaVersion, algorithmVersion,
    name, kind, chartKind, colors, colorSpace: 'sRGB', ...(qualitative ? { groups } : { scale }),
    source, previewMode: mode, figures, software, provenance,
    restore: '导入 palette.json 恢复当前配色与版式。' + (source === 'xy' ? '请另行载入本机实验数据。' : ''),
    files,
  }, null, 2));
  // ZIP stores wall time in local calendar fields. Identical payloads need identical headers.
  return new Blob([zipSync(payload, { level: 3, mtime: new Date(1980, 0, 1) })], { type: 'application/zip' });
}
