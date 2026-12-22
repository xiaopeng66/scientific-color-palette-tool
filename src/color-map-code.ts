import type { PaletteKind } from './palette-library';
import { scaleColors, scaleFraction, scalePosition, scaleTicks } from './scale';
import type { ScaleSettings } from './studio-types';
import { phaseR } from './phase-r';

export function rgbChannels(color: string): [number, number, number] {
  return [1, 3, 5].map(offset => Number.parseInt(color.slice(offset, offset + 2), 16)) as [number, number, number];
}

function literals(strings: string[]) {
  return wrapArray(strings.map(s => JSON.stringify(s)), ', ');
}

function wrapArray(values: string[], separator: string) {
  if (values.length <= 8) return values.join(separator);
  const rows = [];
  for (let i = 0; i < values.length; i += 8) rows.push(values.slice(i, i + 8).join(separator));
  return `\n    ${rows.join(`${separator.trimEnd()}\n    `)}\n`;
}

function edges(count: number, kind: PaletteKind, s: ScaleSettings) {
  return Array.from({ length: count + 1 }, (_, i) => scaleFraction(i, count, kind, s));
}

export function matplotlibCode(colors: string[], kind: PaletteKind, s: ScaleSettings) {
  const continuous = kind !== 'qualitative' && s.continuous;
  const samples = continuous ? scaleColors(colors, kind, s) : colors;
  const cmap = continuous ? 'LinearSegmentedColormap' : 'ListedColormap';
  const closeLog = s.scale === 'log' && s.max - s.min <= s.min;
  const magnitude = Math.max(Math.abs(s.min), Math.abs(s.max));
  const tinyArm = kind === 'diverging' && Math.min(s.center - s.min, s.max - s.center) <= .5 / Number.MAX_VALUE;
  const inverseOverflow = kind === 'diverging' && Math.max(s.center - s.min, s.max - s.center) > Number.MAX_VALUE / 2;
  const normalizedBar = kind !== 'qualitative' && (closeLog || tinyArm || inverseOverflow || s.max - s.min <= magnitude * Math.sqrt(Number.EPSILON) || magnitude < 2.2250738585072014e-287);
  const physicalNorm = kind === 'diverging' ? tinyArm ? 'StudioDivergingNorm' : 'TwoSlopeNorm' : closeLog ? 'StudioLogNorm' : s.scale === 'log' ? 'LogNorm' : 'Normalize';
  const bounds = `vmin=${s.min}, ${kind === 'diverging' ? `vcenter=${s.center}, ` : ''}vmax=${s.max}`;
  // BoundaryNorm puts ticks linearly inside each bin, even across an asymmetric centre.
  const separateBar = !continuous && kind !== 'qualitative' && (physicalNorm !== 'Normalize' || normalizedBar);
  const norm = continuous ? physicalNorm : 'BoundaryNorm';
  let limits = bounds;
  if (!continuous) {
    const bins = kind === 'qualitative' ? Array.from({ length: colors.length + 1 }, (_, i) => i - .5) : edges(colors.length, kind, s);
    limits = `[${bins.join(', ')}], cmap.N`;
  }
  return [
    ...(kind === 'cyclic' ? ['from decimal import Decimal as _Decimal, localcontext as _localcontext'] : []),
    ...(kind === 'cyclic' || closeLog || tinyArm ? ['import numpy as np'] : []),
    ...(separateBar || normalizedBar ? ['from matplotlib.cm import ScalarMappable'] : []),
    `from matplotlib.colors import ${[...new Set([cmap, (closeLog || tinyArm) && continuous ? 'Normalize' : norm, ...(separateBar ? [closeLog || tinyArm ? 'Normalize' : physicalNorm] : []), ...(normalizedBar ? ['Normalize'] : [])])].join(', ')}`,
    '',
    ...(closeLog ? [stablePythonLog, ''] : []),
    ...(tinyArm ? [stablePythonDiverging, ''] : []),
    `palette = [${literals(samples)}]`,
    continuous ? `cmap = ${cmap}.from_list("studio", palette, N=${samples.length})` : `cmap = ${cmap}(palette, name="studio")`,
    ...(kind === 'cyclic' && !continuous ? ['cmap.set_over(palette[0])'] : []),
    `norm = ${norm}(${limits})`,
    ...(separateBar ? [`bar_norm = ${physicalNorm}(${bounds})`] : []),
    `ticks = [${(kind === 'qualitative' ? colors.map((_, i) => i) : scaleTicks(kind, s)).join(', ')}]`,
    ...(kind === 'cyclic' ? [
      '',
      `_PHASE_MIN = _Decimal('${s.min}')`,
      `_PHASE_MAX = _Decimal('${s.max}')`,
      '',
      'def _wrap_phase_value(value):',
      '    with _localcontext() as context:',
      '        context.prec = 1000',
      '        period = _PHASE_MAX - _PHASE_MIN',
      '        phase = (_Decimal(str(value)) - _PHASE_MIN) % period',
      '        if phase < 0:',
      '            phase += period',
      '        result = float(_PHASE_MIN + phase)',
      `    return ${s.min} if result >= ${s.max} else result`,
      '',
      'def wrap_phase(values):',
      '    """Map phase data to [min, max). Keep the colorbar endpoints unwrapped."""',
      '    values = np.ma.asarray(values, dtype=float)',
      '    phase = np.array(values.data, dtype=float, copy=True)',
      '    mask = np.ma.getmaskarray(values)',
      `    outside = ((phase < (${s.min})) | (phase >= (${s.max}))) & ~mask & np.isfinite(phase)`,
      '    for index in np.flatnonzero(outside.reshape(-1)):',
      '        phase.reshape(-1)[index] = _wrap_phase_value(phase.reshape(-1)[index])',
      '    phase[~np.isfinite(phase) & ~mask] = np.nan',
      `    phase = np.where(phase >= (${s.max}), (${s.min}), phase)`,
      '    return np.ma.array(phase, mask=mask, copy=False)',
    ] : []),
    '',
    'def add_colorbar(image, ax):',
    `    cb = ax.figure.colorbar(${normalizedBar ? 'ScalarMappable(norm=Normalize(vmin=0, vmax=1), cmap=cmap)' : separateBar ? 'ScalarMappable(norm=bar_norm, cmap=cmap)' : 'image'}, ax=ax)`,
    `    cb.set_ticks(${normalizedBar ? `${separateBar ? 'bar_norm' : 'norm'}(ticks)` : 'ticks'}, labels=[str(value)${kind === 'cyclic' ? ' + "°"' : ''} for value in ticks])`,
    '    return cb',
    '',
    `# image = ax.imshow(${kind === 'cyclic' ? 'wrap_phase(data)' : 'data'}, cmap=cmap, norm=norm)`,
    '# cb = add_colorbar(image, ax)',
  ].join('\n');
}

const stablePythonLog = [
  'class StudioLogNorm(Normalize):',
  '    def __call__(self, value, clip=None):',
  '        values, scalar = self.process_value(value)',
  '        data = values.data',
  '        mask = np.ma.getmaskarray(values) | (data <= 0) | ~np.isfinite(data)',
  '        with np.errstate(divide="ignore", invalid="ignore", over="ignore"):',
  '            delta = (data - self.vmin) / self.vmin',
  '            numerator = np.where(delta <= 1, np.log1p(delta), np.log(data) - np.log(self.vmin))',
  '            result = numerator / np.log1p((self.vmax - self.vmin) / self.vmin)',
  '        result = np.ma.array(result, mask=mask)',
  '        if self.clip if clip is None else clip:',
  '            result = np.ma.clip(result, 0, 1)',
  '        return result[0] if scalar else result',
  '',
  '    def inverse(self, value):',
  '        values = np.ma.asarray(value, dtype=float)',
  '        with np.errstate(over="ignore", invalid="ignore"):',
  '            result = self.vmin + self.vmin * np.expm1(values * np.log1p((self.vmax - self.vmin) / self.vmin))',
  '        return np.ma.where(values == 0, self.vmin, np.ma.where(values == 1, self.vmax, result))',
].join('\n');

const stablePythonDiverging = [
  'class StudioDivergingNorm(Normalize):',
  '    def __init__(self, vcenter, vmin=None, vmax=None):',
  '        super().__init__(vmin=vmin, vmax=vmax)',
  '        self.vcenter = vcenter',
  '',
  '    def __call__(self, value, clip=None):',
  '        values, scalar = self.process_value(value)',
  '        data = values.data',
  '        with np.errstate(divide="ignore", invalid="ignore", over="ignore"):',
  '            left = 0.5 * ((data - self.vmin) / (self.vcenter - self.vmin))',
  '            right = 0.5 + 0.5 * ((data - self.vcenter) / (self.vmax - self.vcenter))',
  '            result = np.where(data < self.vcenter, left, right)',
  '        result = np.where(data < self.vmin, -np.inf, np.where(data > self.vmax, np.inf, result))',
  '        result = np.ma.array(result, mask=np.ma.getmaskarray(values))',
  '        return result[0] if scalar else result',
  '',
  '    def inverse(self, value):',
  '        values = np.ma.asarray(value, dtype=float)',
  '        with np.errstate(over="ignore", invalid="ignore"):',
  '            left = self.vmin + (2 * values) * (self.vcenter - self.vmin)',
  '            right = self.vcenter + (2 * values - 1) * (self.vmax - self.vcenter)',
  '            result = np.ma.where(values < 0.5, left, right)',
  '        return np.ma.where(values < 0, -np.inf, np.ma.where(values > 1, np.inf, result))',
].join('\n');

export function matlabCode(colors: string[], kind: PaletteKind, s: ScaleSettings) {
  const samples = kind === 'qualitative' || !s.continuous ? colors : scaleColors(colors, kind, s);
  const code = [`palette = [${wrapArray(samples.map(color => rgbChannels(color).join(' ')), '; ')}] / 255;`];
  if (kind === 'qualitative') {
    return code.concat('colormap(gca, palette);', "set(gca, 'ColorScale', 'linear');", `clim([0.5 ${colors.length + .5}]);`).join('\n');
  }
  const ticks = scaleTicks(kind, s);
  const labels = `cb.TickLabels = {${ticks.map(value => `'${value}${kind === 'cyclic' ? '°' : ''}'`).join(' ')}};`;
  if (kind === 'cyclic') {
    code.unshift(`wrapPhase = @(v) arrayfun(@(value) wrapPhaseValue(value, '${s.min}', '${s.max}'), double(v));`);
  }
  // A finite, linearly sampled LUT cannot resolve an arbitrarily short arm.
  // Transform observations, never the physical labels printed on the colorbar.
  const closeLog = s.scale === 'log' && s.max - s.min <= s.min;
  const magnitude = Math.max(Math.abs(s.min), Math.abs(s.max));
  const normalizedLinear = s.scale === 'linear' && (s.max - s.min <= magnitude * Math.sqrt(Number.EPSILON) || s.max - s.min <= samples.length / Number.MAX_VALUE);
  if (!s.continuous || closeLog || normalizedLinear || (kind === 'diverging' && s.center - s.min !== s.max - s.center)) {
    code.unshift('% Define data as the original numeric matrix before running this script.');
    if (closeLog && s.continuous) {
      code.push(`studioMap = @(v) studioLogMap(double(v), ${s.min}, ${s.max});`);
    } else if (s.continuous && kind === 'diverging') {
      code.push(`studioMap = @(v) interp1([${s.min} ${s.center} ${s.max}], [0 0.5 1], double(v), 'linear', 'extrap');`);
    } else if (s.continuous) {
      code.push(`studioMap = @(v) (${kind === 'cyclic' ? 'wrapPhase(v)' : 'double(v)'} - (${s.min})) ./ ${s.max - s.min};`);
    } else {
      const input = kind === 'cyclic' ? 'wrapPhase(v)' : 'double(v)';
      code.push(`edges = [${edges(colors.length, kind, s).join(' ')}];`,
        `studioMap = @(v) (discretize(${input}, [-Inf edges(2:end-1) Inf]) - 0.5) ./ size(palette, 1);`);
    }
    const output = code.concat('imagesc(studioMap(data));', 'colormap(gca, palette);', "set(gca, 'ColorScale', 'linear');",
      'clim([0 1]);', 'cb = colorbar;', `cb.Ticks = [${ticks.map(value => scalePosition(value, kind, s)).join(' ')}];`,
      labels).join('\n');
    return kind === 'cyclic' ? `${output}\n\n${matlabPhaseHelper}` : closeLog && s.continuous ? `${output}\n\n${matlabLogHelper}` : output;
  }
  if (kind === 'cyclic') code.push('imagesc(wrapPhase(data));');
  const output = code.concat('colormap(gca, palette);', `clim([${s.min} ${s.max}]);`, `set(gca, 'ColorScale', '${s.scale}');`,
    'cb = colorbar;', `cb.Ticks = [${ticks.join(' ')}];`, labels).join('\n');
  return kind === 'cyclic' ? `${output}\n\n${matlabPhaseHelper}` : output;
}

const matlabLogHelper = [
  'function result = studioLogMap(values, lower, upper)',
  'result = NaN(size(values));',
  'valid = isfinite(values) & values > 0;',
  'input = values(valid);',
  'delta = (input - lower) ./ lower;',
  'numerator = log1p(delta);',
  'far = delta > 1 | delta < -0.5;',
  'numerator(far) = log(input(far)) - log(lower);',
  'result(valid) = numerator ./ log1p((upper - lower) ./ lower);',
  'end',
].join('\n');

const matlabPhaseHelper = [
  'function result = wrapPhaseValue(value, lowerText, upperText)',
  'lowerValue = str2double(lowerText);',
  'upperValue = str2double(upperText);',
  'if ~isfinite(value) || (value >= lowerValue && value < upperValue)',
  '    result = value;',
  '    return;',
  'end',
  "lower = javaObject('java.math.BigDecimal', lowerText);",
  "upper = javaObject('java.math.BigDecimal', upperText);",
  'period = upper.subtract(lower);',
  'for digits = 1:17',
  "    candidate = sprintf(['%.' num2str(digits) 'g'], value);",
  '    if str2double(candidate) == value',
  '        break;',
  '    end',
  'end',
  "input = javaObject('java.math.BigDecimal', candidate);",
  'phase = input.subtract(lower).remainder(period);',
  'if phase.signum() < 0',
  '    phase = phase.add(period);',
  'end',
  'wrapped = lower.add(phase).doubleValue();',
  'result = wrapped;',
  'if wrapped >= upperValue',
  '    result = lowerValue;',
  'end',
  'end',
].join('\n');

export function ggplotCode(colors: string[], labels: string[], kind: PaletteKind, s: ScaleSettings) {
  if (kind === 'qualitative') {
    return [
      'library(ggplot2)',
      `groups <- make.unique(c(${literals(labels)}))`,
      `palette <- setNames(c(${literals(colors)}), groups)`,
      'colour_scale <- scale_colour_manual(values = palette, limits = groups)',
      'fill_scale <- scale_fill_manual(values = palette, limits = groups)',
    ].join('\n');
  }
  const code = ['library(ggplot2)',
    'studio_rescale <- function(x, to = c(0, 1), from = range(x, na.rm = TRUE)) {',
    '  to[1] + (x - from[1]) / diff(from) * diff(to)',
    '}',
    'studio_labels <- function(values) {',
    '  vapply(values, function(value) {',
    '    if (!is.finite(value)) return(as.character(value))',
    '    for (digits in seq_len(17L)) {',
    '      label <- sprintf(paste0("%.", digits, "g"), value)',
    '      if (as.numeric(label) == value) return(label)',
    '    }',
    '    sprintf("%.17g", value)',
    '  }, character(1L))',
    '}'];
  if (!s.continuous) {
    code.push('studio_transform <- local({',
      `studio_edges <- c(${edges(colors.length, kind, s).join(', ')})`,
      `studio_coordinates <- seq(0, 1, length.out = ${colors.length + 1})`,
      'scales::new_transform("studio_bins",',
      '  transform = function(x) {',
      '    result <- as.numeric(x)',
      '    inside <- which(is.finite(x) & x >= studio_edges[1] & x <= tail(studio_edges, 1))',
      '    values <- x[inside]',
      '    bins <- findInterval(values, studio_edges, all.inside = TRUE)',
      '    lower <- studio_edges[bins]',
      '    upper <- studio_edges[bins + 1L]',
      `    position <- ((bins - 1L) + (values - lower) / (upper - lower)) / ${colors.length}`,
      `    right <- bins / ${colors.length}`,
      `    position <- pmax((bins - 1L) / ${colors.length}, pmin(right - right * .Machine$double.eps, position))`,
      '    position[values == tail(studio_edges, 1)] <- 1',
      '    result[inside] <- position',
      '    result[is.finite(x) & x < studio_edges[1]] <- -1',
      '    result[is.finite(x) & x > tail(studio_edges, 1)] <- 2',
      '    result',
      '  },',
      '  inverse = function(x) {',
      '    result <- as.numeric(x)',
      '    finite <- which(is.finite(x))',
      '    values <- x[finite]',
      '    bins <- findInterval(values, studio_coordinates, all.inside = TRUE)',
      '    fraction <- (values - studio_coordinates[bins]) / (studio_coordinates[bins + 1L] - studio_coordinates[bins])',
      '    lower <- studio_edges[bins]',
      '    upper <- studio_edges[bins + 1L]',
      '    result[finite] <- ifelse(fraction <= 0.5, lower + fraction * (upper - lower), upper - (1 - fraction) * (upper - lower))',
      '    result',
      '  })',
      '})');
  } else if (s.scale !== 'log') {
    code.push('studio_transform <- scales::new_transform("studio",',
      ...(kind === 'diverging' ? [
        `  transform = function(x) ifelse(x < (${s.center}), 0.5 * ((x - (${s.min})) / ${s.center - s.min}), 0.5 + 0.5 * ((x - (${s.center})) / ${s.max - s.center})),`,
        `  inverse = function(x) ifelse(x < 0.5, (${s.min}) + x * 2 * ${s.center - s.min}, (${s.center}) + (2 * x - 1) * ${s.max - s.center}))`,
      ] : [
        `  transform = function(x) (x - (${s.min})) / ${s.max - s.min},`,
        `  inverse = function(x) (${s.min}) + x * ${s.max - s.min})`,
      ]));
  } else if (s.max - s.min <= s.min) {
    code.push('studio_transform <- scales::new_transform("studio",',
      `  transform = function(x) log1p((x - (${s.min})) / ${s.min}) / log1p(${s.max - s.min} / ${s.min}),`,
      `  inverse = function(x) ifelse(x == 0, ${s.min}, ifelse(x == 1, ${s.max}, (${s.min}) + ${s.min} * expm1(x * log1p(${s.max - s.min} / ${s.min})))))`);
  }
  if (kind === 'cyclic') {
    code.push(...phaseR(s.min, s.max).split('\n'),
      '# Use aes(fill = wrap_phase(phase)) to map each period to [min, max).');
  }
  const scale = s.continuous ? 'gradientn' : 'stepsn';
  const ticks = s.continuous ? scaleTicks(kind, s) : edges(colors.length, kind, s).slice(1, -1);
  const params = ['colours = palette', `limits = c(${s.min}, ${s.max})`, `breaks = c(${ticks.join(', ')})`];
  if (kind === 'cyclic') params.push('labels = function(x) paste0(studio_labels(x), "°")');
  const stableTransform = !s.continuous || s.scale !== 'log' || s.max - s.min <= s.min;
  if (!stableTransform) params.push('transform = "log10"');
  if (s.continuous) {
    const samples = scaleColors(colors, kind, s);
    code.push(`palette <- c(${literals(samples)})`);
  } else {
    // ggplot2 samples the palette at the midpoint of each transformed bin.
    code.push(`palette <- c(${literals([colors[0], ...colors, colors[colors.length - 1]])})`,
      `edges <- c(${[s.min, ...ticks, s.max].join(', ')})`,
      ...(stableTransform ? ['edges <- studio_transform$transform(edges)'] : ['edges <- log10(edges)']),
      'edges <- (edges - min(edges)) / diff(range(edges))',
      'positions <- c(0, (head(edges, -1) + tail(edges, -1)) / 2, 1)');
    params.push('values = positions', 'nice.breaks = FALSE', 'right = FALSE', 'show.limits = TRUE');
  }
  if (stableTransform) params.push('transform = studio_transform');
  if (kind !== 'cyclic') params.push('labels = studio_labels');
  return code.concat(`colour_scale <- scale_colour_${scale}(${params.join(', ')}, rescaler = studio_rescale)`,
    `fill_scale <- scale_fill_${scale}(${params.join(', ')}, rescaler = studio_rescale)`,
    ...(s.continuous ? [
      'studio_palette <- local({',
      '  colors <- palette',
      '  function(x) {',
      '    indices <- pmin(length(colors), 1L + floor(pmax(0, pmin(1, x)) * length(colors)))',
      '    indices[!is.finite(x)] <- NA_integer_',
      '    colors[indices]',
      '  }',
      '})',
      'colour_scale$palette <- studio_palette',
      'fill_scale$palette <- studio_palette',
    ] : [])).join('\n');
}
