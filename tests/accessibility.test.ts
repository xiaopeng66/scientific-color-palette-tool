import { describe, expect, it } from 'vitest';
import { differenceCiede2000 } from 'culori';
import { getPaletteColors } from '../src/palette-library';
import { interpolateRamp } from '../src/perceptual-ramp';
import { contrastRatio, getLuminanceStructure, getMinimumPairwiseDifference, getPaletteDiagnostics, getPaletteProofs, getPaletteWarnings, getReadableTextColor, rampStatistics, rampStepStatistics, relativeLuminance, simulateColor } from '../src/accessibility';
import { defaultScale, scaleColors } from '../src/scale';

describe('accessibility diagnostics', () => {
  it('measures diverging imbalance against the rendered and then simulated neutral bridge', () => {
    const stops = getPaletteColors('rd-bu', 4)!;
    const mode = 'protanopia';
    const center = simulateColor(interpolateRamp(stops, .5, 'diverging'), mode);
    const [a, b, c, d] = stops.map(color => simulateColor(color, mode));
    const distance = differenceCiede2000();
    const left = distance(a, b) + distance(b, center);
    const right = distance(d, c) + distance(c, center);
    expect(center).toBe('#C4C4C4');
    expect(rampStatistics(stops, 'diverging', mode).balance).toBeCloseTo(Math.abs(left - right) / Math.max(left, right), 8);
    expect(rampStatistics(stops, 'diverging', mode, false).balance).toBeCloseTo(Math.abs(distance(a, b) - distance(c, d)) / Math.max(distance(a, b), distance(c, d)), 8);
  });

  it('excludes the unrendered neutral bridge from even discrete arms and imbalance warnings', () => {
    const stops = getPaletteColors('rd-bu', 4)!;
    const check = (continuous: boolean) => getPaletteWarnings(stops, 'diverging', undefined, '#FFFFFF', undefined, undefined, continuous).join();
    expect(rampStatistics(stops, 'diverging', 'normal', false).balance).toBeCloseTo(.128117, 5);
    expect(rampStatistics(stops, 'diverging', 'normal', true).balance).toBeCloseTo(.201640, 5);
    expect(check(false)).not.toContain('两臂的累计色差不平衡');
    expect(check(true)).toContain('两臂的累计色差不平衡');
    const odd = getPaletteColors('rd-bu', 5)!;
    expect(rampStatistics(odd, 'diverging', 'normal', false)).toEqual(rampStatistics(odd, 'diverging', 'normal', true));
  });

  it('locates nonadjacent confusion in simulated discrete Spectral without mislabelling adjacent steps', () => {
    const warnings = getPaletteWarnings(getPaletteColors('spectral', 7)!, 'diverging').filter(text => text.includes('模拟'));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('非相邻色阶 3 与 5');
    expect(warnings[0]).toContain('ΔE₀₀ 1.96');
  });

  it('checks adjacent and separated pairs independently and treats the phase seam as adjacent', () => {
    const colors = ['#101010', '#777777', '#787878', '#101010'];
    const sequential = getPaletteWarnings(colors, 'sequential').join();
    expect(sequential).toContain('，非相邻色阶 1 与 4');
    expect(sequential).toContain('，相邻色阶 2 与 3');
    const cyclic = getPaletteWarnings(colors, 'cyclic').join();
    expect(cyclic).toContain('，相邻色阶 1 与 4');
    expect(cyclic).not.toContain('非相邻');
  });

  it('leaves normal vision colors unchanged', () => {
    expect(simulateColor('#D55E00', 'normal')).toBe('#D55E00');
  });

  it('converts RGB to grayscale with relative luminance', () => {
    expect(simulateColor('#000000', 'grayscale')).toBe('#000000');
    expect(simulateColor('#FFFFFF', 'grayscale')).toBe('#FFFFFF');
    expect(simulateColor('#FF0000', 'grayscale')).toBe('#7F7F7F');
  });

  it('applies the published full-severity deuteranopia transform to red', () => {
    expect(simulateColor('#FF0000', 'deuteranopia')).toBe('#A39000');
  });

  it('reports zero perceptual separation for duplicate colors', () => {
    expect(getMinimumPairwiseDifference(['#336699', '#336699'])).toBe(0);
  });

  it('warns on repeated control points without labelling quantization plateaus as duplicate controls', () => {
    const warnings = (colors: string[]) => getPaletteWarnings(colors, 'sequential', undefined, '#FFFFFF', undefined, {
      normal: scaleColors(colors, 'sequential', defaultScale('sequential')),
    });
    expect(warnings(['#112233', '#112233', '#FFFFFF']).join()).toContain('重复或近似的控制点');
    expect(warnings(['#222222', '#555555', '#888888']).join()).not.toContain('重复或近似的控制点');
  });

  it('chooses the text color with the stronger contrast on the swatch', () => {
    expect(getReadableTextColor('#66A61E')).toBe('#18313D');
    expect(getReadableTextColor('#CA0020')).toBe('#FFFFFF');
    for (const color of ['#1B9E77','#D95F02','#7570B3','#E7298A','#66A61E','#777777']) {
      expect(contrastRatio(color,getReadableTextColor(color))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('identifies the actual closest pair and computes contrast on white', () => {
    const diagnostics = getPaletteDiagnostics(['#000000', '#FFFFFF', '#000000']);
    expect(diagnostics.closestPair).toEqual([0, 2]);
    expect(diagnostics.minimumDifference).toBe(0);
    expect(diagnostics.minimumWhiteContrast).toBe(1);
    expect(getPaletteDiagnostics(['#000000']).minimumWhiteContrast).toBe(21);
  });

  it('checks luminance ordering independently of the hue and HSV brightness', () => {
    expect(getPaletteDiagnostics(['#000000', '#888888', '#FFFFFF']).luminanceOrder).toBe('increasing');
    expect(getPaletteDiagnostics(['#FFFFFF', '#888888', '#000000']).luminanceOrder).toBe('decreasing');
    expect(getPaletteDiagnostics(['#000000', '#FFFFFF', '#888888']).luminanceOrder).toBe('mixed');
    expect(getPaletteDiagnostics(['#777777', '#777777']).luminanceOrder).toBe('mixed');
  });

  it('uses the chosen simulation for the pair and white contrast diagnostics', () => {
    const colors = ['#D55E00', '#56B4E9', '#009E73'];
    const simulated = colors.map(color => simulateColor(color, 'deuteranopia'));
    const diagnostics = getPaletteDiagnostics(colors, 'deuteranopia');
    expect(diagnostics).toEqual(getPaletteDiagnostics(simulated));
  });

  it('distinguishes a single blue code from an exact luminance plateau near black', () => {
    const colors = ['#000001', '#000000', '#FFFFFF'];
    expect(getPaletteDiagnostics(colors).luminanceOrder).toBe('mixed');
    expect(getPaletteWarnings(colors, 'sequential').join()).toContain('亮度反转');
    expect(getPaletteDiagnostics(['#000000', '#000001']).luminanceOrder).toBe('increasing');
    expect(getPaletteDiagnostics(['#000001', '#000000', '#000000']).luminanceOrder).toBe('decreasing');
  });

  it('checks the two diverging arms independently around odd and even centers', () => {
    expect(getLuminanceStructure([.08, .42, .92, .45, .1], 'diverging')).toBe('diverging');
    expect(getLuminanceStructure([.08, .42, .55, .1], 'diverging')).toBe('diverging');
    expect(getLuminanceStructure([.08, .55, .42, .1], 'diverging')).toBe('diverging');
    expect(getLuminanceStructure([.08, .55, .42, .92, .5, .1], 'diverging')).toBe('mixed');
    expect(getLuminanceStructure([.3, .3, .3], 'diverging')).toBe('mixed');
    expect(getLuminanceStructure([.08, .42, .92], 'sequential')).toBe('increasing');
    expect(getLuminanceStructure([.92, .42, .08], 'sequential')).toBe('decreasing');
  });

  it('shares one set of current-view metrics with the five proofing modes', () => {
    const colors = ['#D55E00', '#56B4E9', '#009E73'];
    const proofs = getPaletteProofs(colors);
    expect(proofs.map(proof => proof.mode)).toEqual(['normal', 'grayscale', 'protanopia', 'deuteranopia', 'tritanopia']);
    for (const proof of proofs) {
      expect(proof.colors).toEqual(colors.map(color => simulateColor(color, proof.mode)));
      expect(proof.closestPair).toEqual(getPaletteDiagnostics(colors, proof.mode).closestPair);
      expect(proof.minimumWhiteContrast).toBeCloseTo(getPaletteDiagnostics(colors, proof.mode).minimumWhiteContrast);
    }
  });

  it('composites soft fills in encoded sRGB after projecting both paints into each view', () => {
    const projected = getPaletteProofs(['#D55E00'], '#213F7B', { opacity: .5 });
    const backgrounds = ['#213F7B', '#414141', '#1F467D', '#0B3D7A', '#004D57'];
    const fills = ['#7B4F3E', '#626262', '#505C3F', '#55653D', '#764754'];
    projected.forEach((proof, i) => {
      expect(proof.contrast).toBeCloseTo(contrastRatio(proof.colors[0], backgrounds[i]), 8);
      expect(proof.fillContrast).toBeCloseTo(contrastRatio(fills[i], backgrounds[i]), 8);
    });
    const white = getPaletteProofs(['#000000', '#D55E00'], '#FFFFFF', { opacity: .5 });
    const plain = getPaletteProofs(['#000000', '#D55E00']);
    expect(white[0].fillContrast).toBeCloseTo(contrastRatio('#EAAF80', '#FFFFFF'), 8);
    expect(white.map(p => p.minimumDifference)).toEqual(plain.map(p => p.minimumDifference));
    expect(plain.every(p => p.fillContrast === undefined)).toBe(true);
  });

  it('detects a local plateau hidden by well separated, ordered control points', () => {
    const stops = ['#000000', '#FF0000', '#009500', '#FFFFFF'];
    expect(getLuminanceStructure(stops.map(relativeLuminance), 'sequential')).toBe('increasing');
    expect(getMinimumPairwiseDifference(stops)).toBeGreaterThan(40);
    expect(rampStatistics(stops, 'sequential').uniformity).toBeLessThan(.35);
    const lut = scaleColors(stops, 'sequential', defaultScale('sequential'));
    const actual = rampStepStatistics(lut, 'sequential');
    expect(actual.longest).toBeGreaterThan(32);
    expect(actual.repeated).toBeGreaterThan(actual.longest);
    expect(actual.p95).toBeGreaterThan(actual.median);
    expect(actual.median).toBeGreaterThan(0);
    const gray = rampStepStatistics(lut.map(c => simulateColor(c, 'grayscale')), 'sequential');
    expect(gray.longest).toBeGreaterThan(actual.longest);
  });

  it('joins runs crossing the phase seam but never double counts the closing sample', () => {
    const a = '#102030';
    const b = '#708090';
    expect(rampStepStatistics([a,a,a,b,a,a], 'cyclic')).toMatchObject({ repeated: 3, longest: 3 });
    expect(rampStepStatistics([a,a,a,b,a,a], 'diverging')).toMatchObject({ repeated: 3, longest: 2 });
    expect(rampStepStatistics([a,a,a,a], 'cyclic')).toMatchObject({ repeated: 3, longest: 3, median: 0, p95: 0 });
  });

  it('counts the 257-point cyclic lookup table as 256 ring steps in every view', () => {
    const lut = scaleColors(['#102030', '#608090', '#305060', '#507080'], 'cyclic', defaultScale('cyclic'));
    expect(lut).toHaveLength(257);
    expect(lut.at(-1)).toBe(lut[0]);
    for (const { mode } of getPaletteProofs(lut.slice(0, 1))) {
      const visible = lut.map(color => simulateColor(color, mode));
      const repeated = visible.slice(1).filter((color, index) => visible[index] === color).length;
      const stats = rampStepStatistics(visible, 'cyclic');
      expect(stats.repeated).toBe(repeated);
      expect(stats.p95).toBe(rampStepStatistics(visible, 'sequential').p95);
      expect(stats.uniformity).toBe(rampStepStatistics(visible, 'sequential').uniformity);
    }
  });
});
