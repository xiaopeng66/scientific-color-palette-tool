import { describe, expect, it } from 'vitest';
import { exportFileTypes, exportOptions, exportPalette, exportPaletteBlob, packageIssue } from '../src/exporters';
import { defaultScale, scalePosition } from '../src/scale';
import { createScaleLookup } from '../src/scale-lookup';
import { exportMetadata, readWork } from '../src/studio-model';
import { importWork } from '../src/saved-palettes';

const colors = ['#0B66CD', '#FFFFFF', '#BB2211'];
const groups = ['对照组', '低剂量 🧪', '高剂量'].map((name, i) => ({ name, id: `group${i}`, role: i ? '处理' : '对照' }));
const diverging = { kind: 'diverging' as const, scale: { ...defaultScale('diverging'), ticks: [-5, 0, 12] } };

describe('lookup by measured value', () => {
  it('uses exact decimal intervals and includes the non-periodic upper endpoint', () => {
    const table = [...colors, '#332211'];
    const { read } = createScaleLookup(table, 'sequential', { ...defaultScale('sequential'), min: -0.3, max: 0.1, continuous: false });
    expect(read('−.2')).toMatchObject({ color: colors[1], detail: '第 2 阶 · [-0.2, -0.1)' });
    expect(read(' -1E-1 ')).toMatchObject({ color: colors[2] });
    expect(read('0')).toMatchObject({ color: table[3], detail: '第 4 阶 · [0, 0.1]' });
    expect(read('+0.1')).toMatchObject({ color: table[3] });
    for (const raw of ['', '1.1e-1', '-.31', '0x0', 'NaN', '-Infinity', '1e-400', '1e400', '.', '1,2']) expect(read(raw)).toHaveProperty('error');
  });

  it('wraps cyclic bins and selects the same equal-width sample as the exported LUT', () => {
    const scale = defaultScale('cyclic');
    const { samples, read } = createScaleLookup(colors, 'cyclic', scale);
    expect(samples).toHaveLength(257);
    expect(read('0.703125')).toMatchObject({ color: samples[0], detail: '0.703125° · 连续映射 · 第 1 / 257 色' });
    expect(read('-90')).toMatchObject({ value: 270, color: samples[192] });
    const bins = createScaleLookup(colors, 'cyclic', { ...scale, continuous: false });
    expect(bins.read('360')).toEqual(bins.read('0'));
    for (const angle of ['-1e-22', '-1e-15', '-1e-14']) expect(bins.read(angle)).toEqual(bins.read('0'));
    expect(bins.read('359.99999999999994')).toMatchObject({ color: colors[2] });
    expect(bins.read('-90')).toMatchObject({ detail: '270° · 第 3 阶 · [240°, 360°)' });
  });

  it('uses decimal modulo for out-of-range values on small cyclic domains', () => {
    const scale = { ...defaultScale('cyclic'), min: -0.3, max: 0.1, continuous: false };
    const { read } = createScaleLookup([...colors, '#332211'], 'cyclic', scale);
    expect(read('0.3')).toMatchObject({ value: -0.1, color: colors[2] });
    expect(read('0.9')).toMatchObject({ value: -0.3, color: colors[0] });
    expect(read('-0.10000000000000003')).toMatchObject({ color: colors[1] });
    expect(read('1e300')).toMatchObject({ value: 0, color: '#332211' });
    expect(read('0.29999999999999993')).toMatchObject({ color: colors[1] });
  });

  it('retains the predecessor of every shifted bin edge, including the upper endpoint', () => {
    const scale = { ...defaultScale('cyclic'), min: -180, max: 180, continuous: false };
    const table = Array.from({ length: 12 }, (_, index) => `#0000${index.toString(16).padStart(2, '0')}`);
    const { read } = createScaleLookup(table, 'cyclic', scale);
    for (const [index, color] of table.entries()) {
      const edge = -150 + 30 * index;
      const value = new Float64Array([edge]);
      const bits = new BigUint64Array(value.buffer);
      bits[0] += edge < 0 ? 1n : -1n;
      const previous = edge === 0 ? -Number.MIN_VALUE : value[0];
      expect(read(String(previous))).toMatchObject({ value: previous, color });
      expect(read(String(edge))).toMatchObject({ color: table[(index + 1) % table.length] });
    }
  });

  it('retains an asymmetric centre and checks log domains and unresolved edges', () => {
    const asymmetric = createScaleLookup(colors, 'diverging', { ...defaultScale('diverging'), min: -1e6, max: 1 });
    expect(asymmetric.read('0')).toMatchObject({ position: 0.5, color: asymmetric.samples[128] });
    const scale = defaultScale('sequential');
    const log = createScaleLookup(colors, 'sequential', { ...scale, min: 1, max: 100, scale: 'log' });
    expect(log.read('10')).toMatchObject({ color: log.samples[128] });
    for (const raw of ['0', '-1']) expect(log.read(raw)).toHaveProperty('error', '对数色标只接受正数。');
    const narrow = createScaleLookup(colors, 'sequential', { ...scale, min: 1, max: 1 + Number.EPSILON, continuous: false });
    expect(narrow.read('1')).toHaveProperty('error', '分级边界重合，请减少色阶或扩大量程。');
  });
});

describe('scientific software interchange', () => {
  it('keeps physical observations and labels when a narrow offset needs an independent colorbar', () => {
    const scale = { ...defaultScale('sequential'), min: 2e16, max: 2e16 + 24 };
    const python = exportPalette(colors, 'colormap', { kind: 'sequential', scale });
    expect(python).toContain('norm = Normalize(vmin=20000000000000000, vmax=20000000000000024)');
    expect(python).toContain('ScalarMappable(norm=Normalize(vmin=0, vmax=1), cmap=cmap)');
    expect(python).toContain('cb.set_ticks(norm(ticks), labels=[str(value) for value in ticks])');
    expect(python).toContain('ax.imshow(data, cmap=cmap, norm=norm)');
    const ordinary = exportPalette(colors, 'colormap', { kind: 'sequential', scale: { ...scale, min: -7, max: 23 } });
    expect(ordinary).toContain('cb = ax.figure.colorbar(image, ax=ax)');
  });

  it('normalizes MATLAB linear observations before narrow or subnormal CLim can widen the displayed range', () => {
    for (const [min, max] of [[2e16, 2e16 + 24], [-2e16 - 24, -2e16], [-8e-310, 7e-310], [-3e-308, 3e-308]]) {
      const scale = { ...defaultScale('sequential'), min, max };
      const code = exportPalette(colors, 'matlab-map', { kind: 'sequential', scale });
      expect(code).toContain(`studioMap = @(v) (double(v) - (${min})) ./ ${max - min};`);
      expect(code).toContain('imagesc(studioMap(data));');
      expect(code).toContain('clim([0 1]);');
      expect(code).toContain(`cb.TickLabels = {'${min}'`);
      expect(code).toContain(`'${max}'};`);
    }
    for (const [min, max] of [[1000, 1000.04], [-1000.04, -1000], [-2e-306, 2e-306]]) {
      const ordinary = exportPalette(colors, 'matlab-map', { kind: 'sequential', scale: { ...defaultScale('sequential'), min, max } });
      expect(ordinary).toContain(`clim([${min} ${max}]);`);
      expect(ordinary).not.toContain('studioMap');
    }
  });

  it('wraps ill-conditioned cyclic observations before normalizing the MATLAB display while retaining degree labels', () => {
    const scale = { ...defaultScale('cyclic'), min: 2e16, max: 2e16 + 24 };
    const code = exportPalette(colors, 'matlab-map', { kind: 'cyclic', scale });
    expect(code).toContain('studioMap = @(v) (wrapPhase(v) - (20000000000000000)) ./ 24;');
    expect(code).toContain('imagesc(studioMap(data));');
    expect(code).toContain("cb.TickLabels = {'20000000000000000°'");
    expect(code).toContain('function result = wrapPhaseValue');
  });

  it('normalizes subnormal diverging arms before multiplying their half-width coordinate', () => {
    for (const domain of [
      { min: -1e-320, center: 0, max: 1 }, { min: -1, center: 0, max: 1e-320 },
      { min: -1e-320, center: 0, max: 1e308 }, { min: -1e308, center: 0, max: 1e-320 },
      { min: -Number.MIN_VALUE, center: 0, max: 1 }, { min: -1, center: 0, max: Number.MIN_VALUE },
    ]) {
      for (const continuous of [false, true]) {
        const code = exportPalette(colors, 'colormap', { kind: 'diverging', scale: { ...defaultScale('diverging'), ...domain, continuous } });
        expect(code).toContain('class StudioDivergingNorm(Normalize):');
        expect(code).toContain('left = 0.5 * ((data - self.vmin) / (self.vcenter - self.vmin))');
        expect(code).toContain('left = self.vmin + (2 * values) * (self.vcenter - self.vmin)');
        expect(code).toContain('ScalarMappable(norm=Normalize(vmin=0, vmax=1), cmap=cmap)');
      }
    }
  });
  it('isolates physical colorbar inverses when either diverging arm would overflow its half-width slope', () => {
    const domains = [
      { min: -1e308, center: 0, max: 7e307 },
      { min: -7e307, center: 2e307, max: 7e307 },
      { min: -7e307, center: -2e307, max: 7e307 },
      { min: -1e308, center: 0, max: 1 },
    ];
    for (const domain of domains) for (const continuous of [true, false]) {
      const metadata = { kind: 'diverging' as const, scale: { ...defaultScale('diverging'), ...domain, continuous } };
      const code = exportPalette(colors, 'colormap', metadata);
      expect(code).toContain('ScalarMappable(norm=Normalize(vmin=0, vmax=1), cmap=cmap)');
      expect(code).toContain(`cb.set_ticks(${continuous ? 'norm' : 'bar_norm'}(ticks), labels=[str(value) for value in ticks])`);
      expect(code).toContain(continuous ? 'norm = TwoSlopeNorm' : 'norm = BoundaryNorm');
    }
    const ordinary = exportPalette(colors, 'colormap', diverging);
    expect(ordinary).toContain('cb = ax.figure.colorbar(image, ax=ax)');
    const largePositive = exportPalette(colors, 'colormap', { kind: 'diverging', scale: {
      ...defaultScale('diverging'), min: 1e308, center: 1.4e308, max: 1.7e308,
    } });
    expect(largePositive).toContain('cb = ax.figure.colorbar(image, ax=ax)');
  });
  it('formats ggplot physical ticks with round-trip precision and retains cyclic degrees', () => {
    const scale = { ...defaultScale('sequential'), min: 1e16, max: 1e16 + 4 };
    for (const kind of ['sequential', 'diverging', 'cyclic'] as const) {
      const code = exportPalette(colors, 'ggplot', { kind, scale: { ...scale, center: 1e16 + 2 } });
      expect(code).toContain('studio_labels <- function(values) {');
      expect(code).toContain('for (digits in seq_len(17L)) {');
      expect(code).toContain('if (as.numeric(label) == value) return(label)');
      expect(code).toContain('studio_transform <- scales::new_transform("studio",');
      if (kind === 'diverging') {
        expect(code).toContain('transform = function(x) ifelse(x < (10000000000000002)');
        expect(code).toContain('inverse = function(x) ifelse(x < 0.5');
      } else {
        expect(code).toContain('  transform = function(x) (x - (10000000000000000)) / 4,');
        expect(code).toContain('  inverse = function(x) (10000000000000000) + x * 4)');
      }
      expect(code.match(/transform = studio_transform/g)).toHaveLength(2);
      expect(code.match(kind === 'cyclic' ? /labels = function\(x\) paste0\(studio_labels\(x\), "°"\)/g : /labels = studio_labels/g)).toHaveLength(2);
    }
  });
  it('keeps a common lookup palette and piecewise physical coordinates for narrow and asymmetric ggplot domains', () => {
    const scale = { ...defaultScale('diverging'), min: 1e16, center: 1e16 + 2, max: 1e16 + 4 };
    const code = exportPalette(colors, 'ggplot', { kind: 'diverging', scale });
    expect(code).toContain('  to[1] + (x - from[1]) / diff(from) * diff(to)');
    expect(code.match(/rescaler = studio_rescale/g)).toHaveLength(2);
    expect(code).toContain('colour_scale$palette <- studio_palette');
    expect(code).toContain('fill_scale$palette <- studio_palette');
    expect(code).toContain('indices[!is.finite(x)] <- NA_integer_');
    expect(code).toContain('limits = c(10000000000000000, 10000000000000004)');
    expect(code).not.toContain('values <- c(seq(');
    const extreme = { ...scale, min: -1e300, center: 0, max: 1 };
    expect(exportPalette(colors, 'ggplot', { kind: 'diverging', scale: extreme })).toContain('(x - (0)) / 1');
    expect(packageIssue('r', colors.length, 'diverging', extreme)).toBe('');
    expect(packageIssue('python', colors.length, 'diverging', extreme)).toBe('');
    expect(exportPalette(colors, 'colormap', { kind: 'diverging', scale: extreme })).toContain('TwoSlopeNorm');
  });

  it('keeps near logarithmic observations available for stable mapping in each numerical runtime', () => {
    const scale = { ...defaultScale('sequential'), min: 1e12, max: 1e12 + .004, scale: 'log' as const };
    const metadata = { kind: 'sequential' as const, scale };
    const lookup = createScaleLookup(['#FF0000', '#00FF00', '#0000FF'], 'sequential', scale);
    expect(lookup.read('1000000000000.002')).toMatchObject({ color: '#3EFA00' });
    expect(packageIssue('all', 3, 'sequential', scale)).toBe('');
    const python = exportPalette(colors, 'colormap', metadata);
    expect(python).toContain('class StudioLogNorm(Normalize):');
    expect(python).toContain('norm = StudioLogNorm(vmin=1000000000000, vmax=1000000000000.004)');
    expect(python).toContain('ScalarMappable(norm=Normalize(vmin=0, vmax=1), cmap=cmap)');
    expect(python).toContain('cb.set_ticks(norm(ticks), labels=[str(value) for value in ticks])');
    expect(exportPalette(colors, 'matlab-map', metadata)).toContain('studioMap = @(v) studioLogMap(double(v), 1000000000000, 1000000000000.004);');
    expect(exportPalette(colors, 'ggplot', metadata)).toContain('log1p((x - (1000000000000)) / 1000000000000)');
    const discrete = { ...metadata, scale: { ...scale, continuous: false } };
    expect(exportPalette(colors, 'colormap', discrete)).toContain('bar_norm = StudioLogNorm');
    expect(exportPalette(colors, 'colormap', discrete)).toContain('cb.set_ticks(bar_norm(ticks), labels=[str(value) for value in ticks])');
    expect(exportPalette(colors, 'ggplot', discrete)).toContain('bins <- findInterval(values, studio_edges, all.inside = TRUE)');
  });

  it.each(['sequential', 'diverging', 'cyclic'] as const)('uses stable ggplot rescaling for continuous and discrete %s maps', kind => {
    for (const continuous of [false, true]) {
      const code = exportPalette(colors, 'ggplot', { kind, scale: { ...defaultScale(kind), continuous } });
      expect(code).toContain('studio_rescale <- function(x, to = c(0, 1), from = range(x, na.rm = TRUE)) {');
      expect(code.match(/rescaler = studio_rescale/g)).toHaveLength(2);
    }
    expect(exportPalette(colors, 'ggplot', { groups })).not.toContain('studio_rescale');
  });
  it('preserves separate imported series when Seaborn indexes colours by group name', () => {
    const groups = ['Control', ' Control ', '对照'].map((name,i) => ({ id: `ctrl${i}`, name }));
    const work = importWork(JSON.stringify({ colors, groups }), 'qualitative');
    const script = exportPalette(colors,'seaborn',exportMetadata(work));
    expect(script).toContain('groups = ["Control", "Control (2)", "对照"]');
    expect(work.recipe.groups.map(g => g.id)).toEqual(['ctrl0','ctrl1','ctrl2']);
    expect(script).toContain('by_group = dict(zip(groups, palette))');
  });
  it('recovers the editable recipe and its original state with source attribution intact', () => {
    const original = readWork({ kind: 'diverging', paletteId: 'vik', count: 3 }).recipe;
    const work = readWork({ recipe: { ...original, groups, ...diverging, colors }, origin: original });
    const metadata = exportMetadata(work);
    const exported = JSON.parse(exportPalette(['0b66cd', ...colors.slice(1)], 'json', metadata));
    expect(exported.provenance).toMatchObject({ id: 'vik', source: 'Scientific colour maps', original: false });
    expect(exported.schemaVersion).toBe(2);
    expect(readWork(exported)).toEqual(work);
    expect(JSON.parse(exportPalette(colors, 'json', { locks: [true] })).locks).toEqual([true, false, false]);
  });

  it('encodes JASC-PAL and three worksheet columns without ANSI-dependent group names', () => {
    expect(exportPalette(colors, 'jasc')).toBe('JASC-PAL\r\n0100\r\n3\r\n11 102 205\r\n255 255 255\r\n187 34 17\r\n');
    expect(exportPalette(colors, 'origin')).toBe('11\t102\t205\r\n255\t255\t255\r\n187\t34\t17');
    expect(exportFileTypes.jasc.extension).toBe('pal');
  });

  it('loads the ASE header, block boundaries, names and normal RGB values independently', async () => {
    const file = await exportPaletteBlob(colors, 'ase', { groups }).arrayBuffer();
    const data = new DataView(file);
    expect(new TextDecoder().decode(file.slice(0, 4))).toBe('ASEF');
    expect(data.getUint32(4)).toBe(0x00010000);
    expect(data.getUint32(8)).toBe(groups.length);
    let offset = 12;
    for (const [i, group] of groups.entries()) {
      expect(data.getUint16(offset)).toBe(1);
      const end = offset + 6 + data.getUint32(offset + 2);
      const nameEnd = offset + 8 + 2 * data.getUint16(offset + 6);
      expect(new TextDecoder('utf-16be').decode(file.slice(offset + 8, nameEnd))).toBe(`${group.name}\0`);
      expect(new TextDecoder().decode(file.slice(nameEnd, nameEnd + 4))).toBe('RGB ');
      const hex = [4, 8, 12].map(c => Math.round(data.getFloat32(nameEnd + c) * 255).toString(16).padStart(2, '0')).join('');
      expect(`#${hex.toUpperCase()}`).toBe(colors[i]);
      expect(data.getUint16(nameEnd + 16)).toBe(2);
      expect(nameEnd + 18).toBe(end);
      offset = end;
    }
    expect(offset).toBe(file.byteLength);
  });

  it('preserves Chinese CSV labels and quotes special characters without creating extra rows or spreadsheet formulas', async () => {
    const unsafe = [{ name: ' A,"乙"\r\nB', role: '\t=2+2', id: '1' }, { ...groups[1], name: ' @SUM(1)' }];
    const file = await exportPaletteBlob(colors, 'excel', { groups: unsafe }).arrayBuffer();
    expect([...new Uint8Array(file.slice(0, 3))]).toEqual([0xef, 0xbb, 0xbf]);
    const rows = new TextDecoder().decode(file).split('\r\n');
    expect(rows).toHaveLength(4);
    expect(rows[1]).toBe('1,"A,""乙"" B",\'=2+2,#0B66CD,11,102,205');
    expect(rows[2]).toContain("'@SUM(1)");
    expect(exportPalette(colors, 'prism', { groups: unsafe }).split('\r\n').every(row => row.split('\t').length === 7)).toBe(true);
  });

  it('keeps exact asymmetric endpoints and the reference in editable tables and swatches', () => {
    const five = [...colors, '#444444', '#555555'];
    const scale = { ...defaultScale('diverging'), min: -5.123456, center: 0.123456789, max: 12.9876543 };
    for (const format of ['excel','prism','svg'] as const) {
      const output = exportPalette(five, format, { kind: 'diverging', scale });
      for (const value of [scale.min, scale.center, scale.max]) expect(output).toContain(String(value));
    }
  });

  it('retains the zero reference and non-symmetric limits while exporting numerical color maps', () => {
    const code = exportPalette(colors, 'colormap', diverging);
    expect(code).toContain('TwoSlopeNorm(vmin=-5, vcenter=0, vmax=12)');
    const samples = code.match(/#[0-9A-F]{6}/g)!;
    expect(samples).toHaveLength(257);
    expect([samples[0], samples[128], samples[256]]).toEqual(colors);
    const matlab = exportPalette(colors, 'matlab-map', diverging);
    expect(matlab).toContain('interp1([-5 0 12], [0 0.5 1], double(v)');
    expect(matlab).toContain('cb.Ticks = [0 0.5 1]');
    expect(matlab).toContain("cb.TickLabels = {'-5' '0' '12'}");
    expect(exportPalette(colors, 'ggplot', diverging)).toContain('limits = c(-5, 12), breaks = c(-5, 0, 12), transform = studio_transform');
    const log = { kind: 'sequential', scale: { ...defaultScale('sequential'), min: 1, max: 100, scale: 'log' } } as const;
    expect(exportPalette(colors, 'colormap', log)).toContain('LogNorm(vmin=1, vmax=100)');
    expect(exportPalette(colors, 'matlab-map', log)).toContain("'ColorScale', 'log'");
    expect(exportPalette(colors, 'ggplot', log)).toContain('transform = "log10"');
  });

  it('keeps the actual bin thresholds for software even when a normalized boundary would round down', () => {
    const meta = { kind: 'sequential' as const, scale: { ...defaultScale('sequential'), min: .2, max: .5, continuous: false } };
    expect(exportPalette(colors, 'colormap', meta)).toContain('BoundaryNorm([0.2, 0.3, 0.4, 0.5], cmap.N)');
    expect(exportPalette(colors, 'matlab-map', meta)).toContain('edges = [0.2 0.3 0.4 0.5]');
    expect(exportPalette(colors, 'ggplot', meta)).toContain('breaks = c(0.3, 0.4)');
    const scale = { ...diverging.scale, min: -1e6, max: 1, ticks: [-1e6, 0, 1] };
    const code = exportPalette(colors, 'matlab-map', { ...diverging, scale });
    expect(code).toContain('imagesc(studioMap(data))');
    expect(code).toContain('cb.Ticks = [0 0.5 1]');
    expect(code).toContain("cb.TickLabels = {'-1000000' '0' '1'}");
  });

  it.each([true, false])('wraps negative and multi-turn phase data without folding the colorbar (continuous=%s)', continuous => {
    const scale = { ...defaultScale('cyclic'), min: -180, max: 180, continuous };
    const code = exportPalette(colors, 'colormap', {kind:'cyclic', scale});
    expect(code).toContain("_PHASE_MIN = _Decimal('-180')");
    expect(code).toContain("_PHASE_MAX = _Decimal('180')");
    expect(code).toContain('context.prec = 1000');
    expect(code).toContain("_Decimal(str(value)) - _PHASE_MIN");
    expect(code).toContain('values = np.ma.asarray(values, dtype=float)');
    expect(code).toContain('outside = ((phase < (-180)) | (phase >= (180))) & ~mask & np.isfinite(phase)');
    expect(code).toContain('ax.imshow(wrap_phase(data), cmap=cmap, norm=norm)');
    expect(code).toContain('ticks = [-180, -90, 0, 90, 180]');
    const meta = {kind: 'cyclic' as const, scale};
    expect(code).toContain('str(value) + "°"');
    expect(exportPalette(colors, 'legend', meta)).toContain('>-90°</text>');
    expect(exportPalette(colors, 'ggplot', meta)).toContain('labels = function(x) paste0(studio_labels(x), "°")');
    expect(exportPalette(colors, 'ggplot', meta)).toContain('  lower <- -180');
    expect(exportPalette(colors, 'ggplot', meta)).toContain('  upper <- 180');
    expect(exportPalette(colors, 'ggplot', meta)).toContain('period <- signed_subtract(upper_integer, lower_integer)$digits');
    expect(exportPalette(colors, 'ggplot', meta)).toContain('if (value >= lower && value < upper) return(value)');
    expect(exportPalette(colors, 'ggplot', meta)).toContain('wrapped <- signed_add(lower_integer');
    expect(exportPalette(colors, 'matlab-map', meta)).toContain('wrapPhaseValue(value, \'-180\', \'180\')');
    expect(exportPalette(colors, 'matlab-map', meta)).toContain("javaObject('java.math.BigDecimal', candidate)");
    expect(exportPalette(colors, 'matlab-map', meta)).toContain('input.subtract(lower).remainder(period)');
    expect(exportPalette(colors, 'matlab-map', meta)).toContain("cb.TickLabels = {'-180°' '-90°' '0°' '90°' '180°'}");
    for (const format of ['excel', 'prism'] as const) {
      const [head, ...rows] = exportPalette(colors, format, { kind: 'cyclic', scale }).split('\r\n');
      expect(head).toContain('Value (deg)');
      expect(rows.map(row => Number(row.split(/[,\t]/)[1]))).toEqual(continuous ? [-180,-60,60] : [-120,0,120]);
    }
    expect(exportPalette(colors, 'svg', { kind: 'cyclic', scale })).toContain('°');
  });

  it('generates exact cyclic wrapping for Python, MATLAB and base R', () => {
    const meta = { kind: 'cyclic' as const, scale: { ...defaultScale('cyclic'), min: -0.3, max: 0.1, continuous: false } };
    const python = exportPalette(colors, 'colormap', meta);
    const matlab = exportPalette(colors, 'matlab-map', meta);
    const r = exportPalette(colors, 'ggplot', meta);
    expect(python).toContain("_PHASE_MIN = _Decimal('-0.3')");
    expect(python).toContain("_PHASE_MAX = _Decimal('0.1')");
    expect(python).toContain('context.prec = 1000');
    expect(python).toContain('context.prec = 1000\n        period = _PHASE_MAX - _PHASE_MIN');
    expect(matlab).toContain("wrapPhaseValue(value, '-0.3', '0.1')");
    expect(matlab).toContain("javaObject('java.math.BigDecimal', lowerText)");
    expect(matlab).toContain('for digits = 1:17');
    expect(matlab).toContain('if str2double(candidate) == value');
    expect(r).toContain('  lower <- -0.3');
    expect(r).toContain('  upper <- 0.1');
    expect(r).toContain('period <- signed_subtract(upper_integer, lower_integer)$digits');
    expect(r).toContain('  result <- v');
    expect(r).toContain('  storage.mode(result) <- "double"');
    expect(r).toContain('if (value >= lower && value < upper) return(value)');
  });

  it('keeps portable recipes and unique ticks available when adjacent data labels or software bins coincide', () => {
    const scale = { ...defaultScale('sequential'), min: 1e12, max: 1e12 + .0002, scale: 'log' as const };
    const meta = { kind: 'sequential' as const, scale };
    const five = [...colors, '#444444', '#555555'];
    for (const format of ['ase','svg','excel','prism'] as const) {
      expect(() => exportPaletteBlob(five, format, meta)).toThrow(/无法区分/);
    }
    for (const format of ['colormap','ggplot','matlab-map'] as const) expect(() => exportPaletteBlob(five, format, meta)).not.toThrow();
    expect(JSON.parse(exportPalette(five, 'json', meta)).scale).toEqual(scale);
    expect(exportPalette(five, 'legend', meta).match(/<text /g)).toHaveLength(3);
    expect(exportPalette(colors, 'excel', meta)).toContain('1000000000000.0001');
    expect(packageIssue('origin', 5, meta.kind, scale)).toContain('无法区分');
    expect(packageIssue('all', 3, meta.kind, scale)).toBe('');
    expect(packageIssue('all', 3, meta.kind, { ...scale, continuous: false })).toContain('无法区分');
    expect(packageIssue('origin', 3, meta.kind, scale)).toBe('');
  });

  it('exports the ordered palette or a labelled numerical legend as safe SVG', () => {
    const text = exportPalette(colors, 'svg', { name: '图 A & B', groups: [{ ...groups[0], name: '<script>"X"</script>' }] });
    expect(text).toContain('图 A &amp; B');
    expect(text).toContain('&lt;script&gt;&quot;X&quot;&lt;/script&gt;');
    expect(text).not.toContain('<script>');
    const bar = exportPalette(colors, 'legend', diverging);
    expect(bar).toContain('offset="0.5" stop-color="#FFFFFF"');
    expect(bar.match(/>[-\d]+<\/text>/g)).toEqual(['>-5</text>', '>0</text>', '>12</text>']);
    const closed = exportPalette(colors, 'legend', { kind: 'cyclic' });
    expect(closed).toContain('offset="1" stop-color="#0B66CD"');
    expect(exportPalette(colors, 'legend', { groups })).toContain('低剂量 🧪');
  });

  it('reserves export space for wide presentation glyphs and tall labels while retaining ordinary geometry', () => {
    const ordinary = { groups: colors.map((_, index) => ({ id: String(index), name: 'Control', role: 'test' })) };
    expect(exportPalette(colors, 'svg', ordinary)).toContain('width="336" height="112"');
    expect(exportPalette(colors, 'legend', ordinary)).toContain('width="152" height="96"');
    for (const name of ['\uFDFD'.repeat(24), '🧪'.repeat(12), `A${'\u0301'.repeat(21)}`]) {
      const metadata = { groups: colors.map((_, index) => ({ id: String(index), name, role: 'test' })) };
      const swatches = exportPalette(colors, 'svg', metadata);
      const legend = exportPalette(colors, 'legend', metadata);
      const dimensions = (svg: string) => svg.match(/width="([\d.]+)" height="([\d.]+)"/)!.slice(1).map(Number);
      expect(swatches).toContain(name);
      expect(legend).toContain(name);
      expect(dimensions(swatches)[1]).toBeGreaterThan(112);
      expect(dimensions(legend)[1]).toBeGreaterThan(96);
      if (name.startsWith('\uFDFD')) expect(dimensions(swatches)[0]).toBeGreaterThan(24 * 13 * 6 * colors.length);
    }
  });

  it('keeps neighbouring values distinct across numeric swatches, tables, legends and software', () => {
    const five = ['#111111', '#333333', '#555555', '#777777', '#999999'];
    const metadata = { kind: 'sequential' as const, scale: { ...defaultScale('sequential'), min: 1000, max: 1000.04 } };
    const values = ['1000', '1000.01', '1000.02', '1000.03', '1000.04'];
    for (const format of ['excel', 'prism', 'svg'] as const) {
      const text = exportPalette(five, format, metadata);
      for (const value of values) expect(text).toContain(value);
    }
    const narrow = { ...metadata, scale: { ...metadata.scale, min: 1.00000000001, max: 1.00000000009 } };
    const ticks = [1.00000000001, 1.00000000003, 1.00000000005, 1.00000000007, 1.00000000009];
    const legend = exportPalette(five, 'legend', narrow);
    expect(Array.from(legend.matchAll(/<text [^>]*>([^<]+)<\/text>/g), match => Number(match[1]))).toEqual(ticks);
    expect(exportPalette(five, 'colormap', narrow)).toContain(`ticks = [${ticks.join(', ')}]`);
    expect(exportPalette(five, 'matlab-map', narrow)).toContain(`cb.Ticks = [${ticks.map(value => scalePosition(value, 'sequential', narrow.scale)).join(' ')}]`);
    expect(exportPalette(five, 'matlab-map', narrow)).toContain(`cb.TickLabels = {'${ticks.join("' '")}'}`);
    expect(exportPalette(five, 'ggplot', narrow)).toContain(`breaks = c(${ticks.join(', ')})`);
    const ordinary = exportPalette(five.slice(1), 'excel', { kind: 'sequential' });
    const points = ordinary.split('\r\n').slice(1).map(row => Number(row.split(',')[1]));
    for (const [i, value] of points.entries()) expect(value).toBeCloseTo(i * 100 / 3, 12);
  });

  it('rejects malformed colors in downloads and keeps text previews in sync with file contents', async () => {
    for (const { id } of exportOptions) {
      expect(() => exportPaletteBlob(['bad'], id)).toThrow(RangeError);
      const file = exportPaletteBlob(colors, id, { groups });
      if (id !== 'ase') expect(await file.text()).toBe(exportPalette(colors, id, { groups }));
    }
  });
});
