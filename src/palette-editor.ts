import { generateQualitative } from './color-engine';
import { validateImportText } from './import-limits';

export type HsbColor = { h: number; s: number; b: number };
export type HarmonyMode = 'distinct' | 'monochromatic' | 'analogous' | 'complementary' | 'split' | 'triadic';
export type PaletteAdjustment = 'soften' | 'vivid' | 'lighten' | 'darken';

export const harmonyOptions: { id: HarmonyMode; name: string; description: string }[] = [
  { id: 'distinct', name: '感知区分', description: '拉开颜色差异，适合无序实验组。' },
  { id: 'monochromatic', name: '同色系', description: '固定色相，利用饱和度和明暗区分。' },
  { id: 'analogous', name: '邻近色', description: '在主色两侧选色，整体更统一。' },
  { id: 'complementary', name: '互补色', description: '围绕色环相对的两个方向展开。' },
  { id: 'split', name: '分裂互补', description: '用主色与对侧相邻的两种色相。' },
  { id: 'triadic', name: '三角色', description: '在色环上间隔 120° 取色。' },
];

const clamp = (value: number, min = 0, max = 100) => Math.min(max, Math.max(min, value));
const hue = (value: number) => ((value % 360) + 360) % 360;

export function normalizeHexColor(input: string): string | null {
  const hex = input.trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(hex)) return `#${[...hex].map(character => character.repeat(2)).join('').toUpperCase()}`;
  return /^[0-9a-f]{6}$/i.test(hex) ? `#${hex.toUpperCase()}` : null;
}

export function hexToHsb(color: string): HsbColor {
  const hex = normalizeHexColor(color);
  if (!hex) throw new RangeError('请输入 3 位或 6 位 HEX 色值。');
  const [red, green, blue] = [1, 3, 5].map(offset => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255);
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const delta = max - min;
  let colorHue = 0;
  if (delta > 0) {
    if (max === red) colorHue = (green - blue) / delta;
    else if (max === green) colorHue = (blue - red) / delta + 2;
    else colorHue = (red - green) / delta + 4;
    colorHue *= 60;
  }
  return { h: hue(colorHue), s: max === 0 ? 0 : delta / max * 100, b: max * 100 };
}

export function hsbToHex({ h, s, b }: HsbColor): string {
  if (![h, s, b].every(Number.isFinite)) throw new RangeError('HSB 参数必须是有限数字。');
  const brightness = clamp(b) / 100;
  const chroma = brightness * clamp(s) / 100;
  const sector = hue(h) / 60;
  const secondary = chroma * (1 - Math.abs(sector % 2 - 1));
  const channels = sector < 1 ? [chroma, secondary, 0] : sector < 2 ? [secondary, chroma, 0]
    : sector < 3 ? [0, chroma, secondary] : sector < 4 ? [0, secondary, chroma]
      : sector < 5 ? [secondary, 0, chroma] : [chroma, 0, secondary];
  const offset = brightness - chroma;
  return `#${channels.map(channel => Math.round((channel + offset) * 255).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

export function generateHarmony(base: string, count: number, mode: HarmonyMode): string[] {
  if (!Number.isInteger(count) || count < 2 || count > 12) throw new RangeError('调色板需要 2–12 种颜色。');
  const hsb = hexToHsb(base);
  if (mode === 'distinct') {
    const candidates = generateQualitative(12, hsb.h).filter(color => color !== normalizeHexColor(base));
    return [normalizeHexColor(base)!, ...candidates].slice(0, count);
  }
  return Array.from({ length: count }, (_, index) => {
    if (index === 0) return normalizeHexColor(base)!;
    const progress = index / (count - 1);
    let colorHue = hsb.h;
    let saturation = clamp(hsb.s || 65, 25, 90);
    let brightness = clamp(hsb.b || 75, 35, 92);
    if (mode === 'monochromatic') {
      saturation = 28 + progress * 60;
      brightness = 94 - progress * 48;
    } else if (mode === 'analogous') {
      colorHue += (index % 2 ? -1 : 1) * Math.ceil(index / 2) * (60 / Math.ceil(count / 2));
      saturation = clamp(saturation + (index % 3 - 1) * 10, 25, 90);
      brightness = clamp(brightness + (index % 2 ? 8 : -8), 35, 94);
    } else {
      const offsets = mode === 'complementary' ? [0, 180] : mode === 'split' ? [0, 150, 210] : [0, 120, 240];
      colorHue += offsets[index % offsets.length];
      const band = Math.floor(index / offsets.length);
      saturation = clamp(saturation - band * 12, 22, 90);
      brightness = clamp(brightness + (band % 2 ? 12 : -band * 7), 30, 94);
    }
    return hsbToHex({ h: colorHue, s: saturation, b: brightness });
  });
}

export function preserveLockedColors(original: readonly string[], next: readonly string[], locks: readonly boolean[]): string[] {
  return next.map((color, index) => locks[index] && original[index] ? original[index] : color);
}

export function adjustPalette(colors: readonly string[], locks: readonly boolean[], adjustment: PaletteAdjustment): string[] {
  return colors.map((color, index) => {
    if (locks[index]) return color;
    const hsb = hexToHsb(color);
    if (adjustment === 'soften') hsb.s = clamp(hsb.s - 12);
    if (adjustment === 'vivid') hsb.s = clamp(hsb.s + 12);
    if (adjustment === 'lighten') hsb.b = clamp(hsb.b + 10);
    if (adjustment === 'darken') hsb.b = clamp(hsb.b - 10);
    return hsbToHex(hsb);
  });
}

export function parsePaletteColors(text: string): string[] {
  validateImportText(text, 'palette');
  let matches: string[];
  try {
    const parsed: unknown = JSON.parse(text);
    const values: unknown = Array.isArray(parsed) ? parsed : parsed && typeof parsed === 'object' && 'colors' in parsed ? parsed.colors : null;
    if (!Array.isArray(values) || !values.every(value => typeof value === 'string' && normalizeHexColor(value))) throw new RangeError('JSON 中需要有效的 colors 色值列表。');
    matches = values.map(value => normalizeHexColor(value)!);
  } catch (error) {
    if (error instanceof RangeError) throw error;
    matches = text.trim().split(/\s*[,，;；、]\s*|\s+/).map((token, index) => {
      const color = token.startsWith('#') && normalizeHexColor(token);
      if (!color) throw new RangeError(`第 ${index + 1} 个色值无效，请使用以 # 开头的 3 位或 6 位 HEX 色值。`);
      return color;
    });
  }
  if (matches.length < 2 || matches.length > 12) throw new RangeError('请粘贴 2–12 个以 # 开头的 HEX 色值。');
  return matches;
}
