"""Check a Scientific Palette Studio download in memory, without running its code."""

import argparse
import ast
import csv
from decimal import Decimal
from fractions import Fraction
from hashlib import sha256
from io import BytesIO, StringIO
import json
import math
from pathlib import Path
import re
import struct
import xml.etree.ElementTree as ET
from zipfile import BadZipFile, ZIP_DEFLATED, ZIP_STORED, ZipFile
import zlib


MODES = {'normal': '正常视图', 'grayscale': '灰度', 'protanopia': '红色觉缺失模拟',
         'deuteranopia': '绿色觉缺失模拟', 'tritanopia': '蓝黄色觉缺失模拟'}
SOURCES = {'demo': '演示数据', 'xy': '本机数据'}
MATRICES = {
    'grayscale': [(0.2126, 0.7152, 0.0722)] * 3,
    'protanopia': [(0.152286, 1.052583, -0.204868), (0.114503, 0.786281, 0.099216), (-0.003882, -0.048116, 1.051998)],
    'deuteranopia': [(0.367322, 0.860646, -0.227968), (0.280085, 0.672501, 0.047413), (-0.01182, 0.04294, 0.968881)],
    'tritanopia': [(1.255528, -0.076749, -0.178779), (-0.078411, 0.930809, 0.147602), (0.004733, 0.691367, 0.3039)],
}
SVG = '{http://www.w3.org/2000/svg}'
HEX = re.compile(r'#[0-9A-F]{6}')
MAX_ARCHIVE_BYTES = 32 * 1024 * 1024
MAX_ARCHIVE_ENTRIES = 32
MAX_MEMBER_BYTES = 16 * 1024 * 1024
MAX_TOTAL_UNCOMPRESSED_BYTES = 32 * 1024 * 1024
END_OF_CENTRAL_DIRECTORY = struct.Struct('<4s4H2LH')


class InvalidPackage(Exception):
    pass


def require(condition, message):
    if not condition:
        raise InvalidPackage(message)


def unique_object(pairs):
    result = dict(pairs)
    require(len(result) == len(pairs), 'Duplicate JSON key')
    return result


def expected_files(manifest):
    require(manifest['application'] == 'Scientific Palette Studio' and manifest['version']
            and manifest['colorSpace'] == 'sRGB', 'Invalid package metadata')
    kind = manifest['kind']
    require(kind in ('qualitative', 'sequential', 'diverging', 'cyclic'), 'Unknown palette kind')
    grouped = kind == 'qualitative'
    tools = {'python': 'studio_matplotlib.py', 'r': 'studio_ggplot2.R',
             'matlab': 'studio_colororder.m' if grouped else 'studio_colormap.m',
             'origin': 'studio_origin.pal', 'prism': 'studio_prism.tsv'}
    software = manifest['software']
    require(software == 'all' or software in tools, 'Unknown software selection')
    paths = {'palette.json', 'palette-sources.txt', 'swatches.svg', 'legend.svg',
             'groups.csv' if grouped else 'scale.csv'}
    paths.update(tools.values() if software == 'all' else [tools[software]])
    source, mode, figures = manifest['source'], manifest['previewMode'], manifest['figures']
    require(source in SOURCES and mode in MODES, 'Unknown source or preview mode')
    require(isinstance(figures, list) and len(figures) <= (1 if mode == 'normal' else 2),
            'Invalid figure count')
    for index, figure in enumerate(figures):
        view = 'normal' if index == 0 else mode
        path = f'figure-{source}-{view}.svg'
        require(figure['mode'] == view and figure['path'] == path, 'Invalid figure metadata')
        paths.add(path)
    return paths


def check_archive_directory(data):
    require(len(data) <= MAX_ARCHIVE_BYTES, 'ZIP exceeds 32 MiB limit')
    start = max(0, len(data) - END_OF_CENTRAL_DIRECTORY.size - 65535)
    offset = data.rfind(b'PK\x05\x06', start)
    require(offset >= 0 and offset + END_OF_CENTRAL_DIRECTORY.size <= len(data), 'Invalid ZIP directory')
    signature, disk, directory_disk, disk_entries, entries, directory_bytes, directory_offset, comment_bytes = (
        END_OF_CENTRAL_DIRECTORY.unpack_from(data, offset)
    )
    require(signature == b'PK\x05\x06' and offset + END_OF_CENTRAL_DIRECTORY.size + comment_bytes == len(data),
            'Invalid ZIP directory')
    require(disk == 0 and directory_disk == 0 and disk_entries == entries and entries != 0xFFFF
            and directory_bytes != 0xFFFFFFFF and directory_offset != 0xFFFFFFFF
            and directory_offset + directory_bytes == offset
            and not data[max(0, offset - 20):offset].startswith(b'PK\x06\x07'),
            'Unsupported or invalid ZIP directory')
    require(entries <= MAX_ARCHIVE_ENTRIES, 'ZIP contains too many entries')
    return entries


def read_archive(data, markers):
    expected_entry_count = check_archive_directory(data)
    with ZipFile(BytesIO(data)) as archive:
        entries = archive.infolist()
        require(len(entries) == expected_entry_count, 'Invalid ZIP entry count')
        uncompressed_bytes = 0
        for entry in entries:
            require(entry.compress_type in (ZIP_STORED, ZIP_DEFLATED),
                    f'Unsupported ZIP compression method in {entry.filename}')
            require(not entry.flag_bits & 1, f'Encrypted ZIP entry is not supported: {entry.filename}')
            require(entry.file_size <= MAX_MEMBER_BYTES, f'ZIP entry exceeds 16 MiB: {entry.filename}')
            uncompressed_bytes += entry.file_size
            require(uncompressed_bytes <= MAX_TOTAL_UNCOMPRESSED_BYTES, 'ZIP expands beyond 32 MiB')
        names = [entry.filename for entry in entries]
        require('manifest.json' in names and len(names) == len(set(names)), 'Missing manifest or duplicate ZIP name')
        manifest_bytes = archive.read('manifest.json')
        manifest = json.loads(manifest_bytes, object_pairs_hook=unique_object)
        expected = expected_files(manifest)
        records = manifest['files']
        require(set(names) == expected | {'manifest.json'} and len(records) == len(expected)
                and {item['path'] for item in records} == expected, 'ZIP and manifest file sets differ from export options')
        files = {'manifest.json': manifest_bytes}
        for item in records:
            path = item['path']
            payload = archive.read(path)
            require(len(payload) == item['bytes'], f'Byte count mismatch in {path}')
            require(sha256(payload).hexdigest() == item['sha256'], f'SHA-256 mismatch in {path}')
            if path.endswith('.csv'):
                require(payload.startswith(b'\xef\xbb\xbf'), 'Missing UTF-8 BOM in CSV')
            files[path] = payload
        for marker in markers:
            needle = marker.encode('utf-8')
            require(needle and needle not in archive.comment and all(
                needle not in files[entry.filename] and marker not in entry.filename
                and needle not in entry.comment and needle not in entry.extra for entry in archive.infolist()
            ), 'Forbidden marker detected or empty marker supplied')
        return manifest, {path: payload.decode('utf-8-sig') for path, payload in files.items()}


def spreadsheet_cell(value):
    clean = re.sub(r'[\x00-\x1f]+', ' ', value).strip()
    return "'" + clean if clean.startswith(tuple('=+-@＝＋－＠')) else clean


def scale_number(value):
    # JSON and Python parse long decimal literals as exact integers. All scale
    # coordinates were written as binary64 by JS, just like the CSV/SVG values.
    require(type(value) in (int, float) and math.isfinite(value), 'Invalid scale number')
    return float(value)


def scale_numbers(values):
    require(isinstance(values, list), 'Invalid scale number list')
    return [scale_number(value) for value in values]


def scale_value(position, kind, scale, modern=True):
    low, high, center = scale['min'], scale['max'], scale['center']
    if position == 0 or position == 1:
        return low if position == 0 else high
    if kind == 'diverging':
        if position < .5:
            return low + position * 2 * (center - low)
        return center + (2 * position - 1) * (high - center)
    if scale['scale'] == 'log':
        if modern and high - low <= low:
            return low + low * math.expm1(position * math.log1p((high - low) / low))
        return min(high, max(low, math.exp((1 - position) * math.log(low) + position * math.log(high))))
    return low + position * (high - low)


def scale_fraction(i, count, kind, scale, version):
    if version < (3, 5) or scale['scale'] == 'log':
        return scale_value(i / count, kind, scale, version >= (3, 3))
    low, high = scale['min'], scale['max']
    if kind == 'diverging':
        i *= 2
        if i <= count:
            high = scale['center']
        else:
            low, i = scale['center'], i - count
    # Interpolate the decimal observations, then round the result to binary64.
    return float((Fraction(str(low)) * (count - i) + Fraction(str(high)) * i) / count)


def matches_scale_value(value, expected, scale, position, modern):
    low, high = scale['min'], scale['max']
    if not math.isfinite(value) or not low <= value <= high:
        return False
    if scale['scale'] != 'log' or position in (0, 1):
        return value == expected
    # JS and Python may round log/exp differently. For exp(x), an error in x
    # becomes a relative error in the result. The log1p path uses small deltas.
    tolerance = 4 * math.ulp(expected)
    if not modern or high - low > low:
        log_ulp = max(math.ulp(math.log(low)), math.ulp(math.log(high)))
        tolerance = max(tolerance, expected * (4 * log_ulp))
    return abs(value - expected) <= tolerance


def check_edges(edges, palette, version, tool):
    count = len(palette['colors'])
    kind, scale = palette['kind'], palette['scale']
    modern = version >= (3, 3)
    require(len(edges) == count + 1 and all(a < b for a, b in zip(edges, edges[1:])),
            f'Invalid {tool} bin count or order')
    for index, edge in enumerate(edges):
        position = index / count
        expected = scale_fraction(index, count, kind, scale, version)
        require(matches_scale_value(edge, expected, scale, position, modern), f'{tool} bin boundary mismatch')


def scale_position(value, kind, scale):
    low, high, center = scale['min'], scale['max'], scale['center']
    if value == low or value == high:
        return 0 if value == low else 1
    if kind == 'diverging':
        if value < center:
            return .5 * ((value - low) / (center - low))
        return .5 + .5 * ((value - center) / (high - center))
    if scale['scale'] == 'log':
        if high - low <= low:
            return math.log1p((value - low) / low) / math.log1p((high - low) / low)
        return (math.log(value) - math.log(low)) / (math.log(high) - math.log(low))
    return (value - low) / (high - low)


def check_table(files, palette, version):
    colors, kind, scale = palette['colors'], palette['kind'], palette['scale']
    modern = version >= (3, 3)
    degree_header = kind == 'cyclic' and version >= (3, 4)
    grouped = kind == 'qualitative'
    path = 'groups.csv' if grouped else 'scale.csv'
    rows = list(csv.reader(StringIO(files[path]), strict=True))
    if 'studio_prism.tsv' in files:
        prism = csv.reader(StringIO(files['studio_prism.tsv']), delimiter='\t', strict=True)
        require(list(prism) == rows, 'Prism and CSV tables differ')
    value_header = 'Group' if grouped else 'Value (deg)' if degree_header else 'Value'
    header = ['Index', value_header, 'Role', 'HEX', 'Red', 'Green', 'Blue']
    count = len(colors)
    require(len(rows) == count + 1 and rows[0] == header, f'Invalid table in {path}')
    labels = []
    previous = -math.inf
    for index, color in enumerate(colors):
        row = rows[index + 1]
        require(row[0] == str(index + 1) and row[3:] == [color, *map(str, bytes.fromhex(color[1:]))],
                f'Color mismatch in {path}')
        if grouped:
            group = palette['groups'][index]
            require(row[1:3] == [spreadsheet_cell(group[key]) for key in ('name', 'role')], 'Group mismatch in CSV')
            labels.append(group['name'])
        else:
            cyclic, continuous = kind == 'cyclic', scale['continuous']
            i, n = (index, count if cyclic else count - 1) if continuous else (2 * index + 1, 2 * count)
            position = i / n
            expected = scale_fraction(i, n, kind, scale, version)
            value = float(row[1].removesuffix('°'))
            # Older tables used five significant digits.
            if not modern:
                valid = math.isclose(value, expected, rel_tol=5.01e-5)
            else:
                valid = previous < value and matches_scale_value(value, expected, scale, position, modern)
            previous = value
            require(row[2] == ('Control point' if continuous else 'Bin midpoint')
                    and row[1].endswith('°') == (cyclic and not degree_header) and valid,
                    'Scale value or role mismatch in CSV')
            labels.append(row[1] + ('°' if degree_header else ''))
    return labels


def svg_root(files, path):
    require(re.search(r'<\?xml-stylesheet\b', files[path], re.I) is None,
            f'External SVG stylesheets are unsupported in {path}')
    root = ET.fromstring(files[path])
    require(root.tag == SVG + 'svg' and root.get('viewBox'), f'Invalid SVG in {path}')
    return root


def check_svg_rendering(root, path, palette, mode='normal'):
    allowed = {'svg', 'g', 'defs', 'pattern', 'linearGradient', 'stop', 'title', 'desc',
               'rect', 'circle', 'path', 'text', 'tspan', 'line', 'ellipse', 'polygon', 'polyline'}
    field = palette['chartKind'] in ('heatmap', 'correlation', 'contour', 'temperature', 'stress', 'displacement')
    figure = path.startswith('figure-')
    paper = simulate(palette['settings']['background'], mode)
    ink = readable_text_color(paper)
    patterns = {f"url(#{node.get('id')})": {child.get(key) for child in node.iter() for key in ('fill', 'stroke')}
                for node in root.iter(SVG + 'pattern')}
    footers = {node for node in root if node.tag == SVG + 'text'} if figure else set()
    viewport = list(map(float, root.get('viewBox', '').replace(',', ' ').split()))
    require(len(viewport) == 4 and all(math.isfinite(value) for value in viewport)
            and viewport[:2] == [0, 0] and viewport[2] > 0 and viewport[3] > 0,
            f'Invalid or shifted SVG viewport in {path}')
    dimensions = []
    for key in ('width', 'height'):
        raw = root.get(key, '')
        unit = 'mm' if figure else ''
        require(not unit or raw.endswith(unit), f'Invalid SVG dimensions in {path}')
        value = float(raw[:-len(unit)] if unit else raw)
        require(math.isfinite(value) and value > 0, f'Invisible SVG viewport in {path}')
        dimensions.append(value)
    require(abs(dimensions[1] - viewport[3] * dimensions[0] / viewport[2]) <= (.011 if figure else 1e-9),
            f'SVG viewport aspect ratio mismatch in {path}')
    backgrounds = set(root.findall(SVG + 'rect')) if figure else set()
    if figure:
        require(len(backgrounds) == 1 and len(footers) == 1, f'Unexpected figure background or overlaid content in {path}')
        background = next(iter(backgrounds))
        require([float(background.get(key, '0')) for key in ('x', 'y', 'width', 'height')] == [0, 0, *viewport[2:]],
                f'Figure background geometry mismatch in {path}')
        require(background.get('fill') == paper, f'Figure background color mismatch in {path}')
        require(next((node for node in root if node.tag not in (SVG + 'title', SVG + 'desc', SVG + 'defs')), None) is background,
                f'Figure background overlays content in {path}')
        panels = [node.get('data-panel') for node in root.iter() if 'data-panel' in node.attrib]
        expected_panels = ['multipanel', 'line', 'errorbar'] if palette['chartKind'] == 'multipanel' else [palette['chartKind']]
        require(sorted(panels) == sorted(expected_panels), f'Unexpected figure panel in {path}')
    allowed_layers = {'axes', 'legend', 'category-index', 'legend-index', 'colorbar', 'colorbar-index'}
    painted = {SVG + name for name in ('rect', 'circle', 'path', 'text', 'line', 'ellipse', 'polygon', 'polyline')}
    text_positions = []
    sequences = ['', '5 2', '1 2', '5 2 1 2', '9 2', '2 2', '7 2 2 2', '2 1 1 2', '9 3 1 3', '3 1', '4 1 2 1', '6 2 1 2 1 2']
    selected_style = palette['settings']['lineStyle']
    if selected_style != 'auto':
        sequences = [{'solid': '', 'dashed': '5 2', 'dotted': '1 2', 'dashdot': '5 2 1 2'}[selected_style]]
    elif not palette['redundantEncoding']:
        sequences = ['']
    dash_scale = max(.8, palette['settings']['lineWidth'])
    allowed_dashes = {tuple(math.floor(float(value) * dash_scale * 100 + .5) / 100 for value in sequence.split())
                      for sequence in sequences}

    def visit(node, layer=None, grouped=False, panel=False, definition=False, series=None, panel_kind=None,
              inherited=None, text_position=(0, 0), text_background=None, superscript=False, parent=None):
        inherited = inherited or {'fill': '#000000', 'stroke': 'none', 'stroke-width': '1',
                                  'stroke-dasharray': 'none', 'stroke-dashoffset': '0',
                                  'font-size': 16, 'font-family': '', 'text-anchor': 'start',
                                  'letter-spacing': 'normal', 'word-spacing': 'normal'}
        effective = {key: node.get(key, value) for key, value in inherited.items()}
        raw_size = effective['font-size']
        effective['font-size'] = inherited['font-size'] * float(raw_size[:-1]) / 100 if isinstance(raw_size, str) and raw_size.endswith('%') else float(raw_size)
        require(node.tag.startswith(SVG) and node.tag[len(SVG):] in allowed,
                f'Unsupported SVG rendering element in {path}')
        layer = node.get('data-layer', layer)
        require(layer is None or layer in allowed_layers, f'Unsupported SVG layer in {path}')
        require('data-layer' not in node.attrib or node.tag == SVG + 'g', f'Invalid SVG layer container in {path}')
        grouped = grouped or 'data-group' in node.attrib
        if 'data-group' in node.attrib:
            index = int(node.get('data-group-index', '-1'))
            require(0 <= index < len(palette['colors']), f'Invalid SVG series ownership in {path}')
            series = simulate(palette['colors'][index], mode)
        panel = panel or 'data-panel' in node.attrib
        panel_kind = node.get('data-panel', panel_kind)
        definition = definition or node.tag in (SVG + 'defs', SVG + 'pattern')
        if figure and panel_kind == 'correlation' and layer is None:
            cell = next((child for child in node if child.tag == SVG + 'rect'), None)
            if cell is not None:
                text_background = cell.get('fill')
        if figure and node.tag in painted:
            require(panel or layer or definition or node in backgrounds or node in footers,
                    f'Unexpected overlaid SVG drawing in {path}')
            if panel and not field and not grouped and layer is None:
                reference = palette['chartKind'] in ('prediction', 'residual', 'cv', 'dsc') and node.tag == SVG + 'path'
                require((palette['chartKind'] == 'multipanel' and node.tag == SVG + 'text')
                        or (reference and node.get('stroke-dasharray') == '3 2'
                            and float(node.get('stroke-width', 'nan')) == palette['settings']['axisWidth']
                            and float(node.get('stroke-opacity', 'nan')) == .6),
                        f'Unexpected drawing outside a bound series in {path}')
            if layer == 'axes':
                require(node.tag in (SVG + 'path', SVG + 'text')
                        and (node.tag == SVG + 'text' or node.get('fill') in (None, 'none')),
                        f'Unexpected painted axes content in {path}')
                if node.tag == SVG + 'path':
                    require(node.get('stroke') == ink and float(node.get('stroke-width', 'nan')) in (palette['settings']['axisWidth'], .35),
                            f'Unexpected axes stroke in {path}')
            if grouped:
                require(node.tag in (SVG + 'rect', SVG + 'circle', SVG + 'path'),
                        f'Unsupported drawing inside a bound series in {path}')
                paints = {series, ink, paper, readable_text_color(series), 'none'}
                for key in ('fill', 'stroke'):
                    value = node.get(key)
                    require(value is None or value in paints or (key == 'fill' and series in patterns.get(value, set())),
                            f'SVG series paint ownership mismatch in {path}')
                if panel_kind not in ('bar', 'errorbar', 'boxplot', 'violin'):
                    size = palette['settings']['pointSize']
                    if node.tag == SVG + 'rect':
                        require(all(0 < float(node.get(key, 'nan')) <= size * 1.5 for key in ('width', 'height')),
                                f'Invalid series rectangle marker geometry in {path}')
                    elif node.tag == SVG + 'circle':
                        require(0 < float(node.get('r', 'nan')) <= size * .75, f'Invalid series circle marker geometry in {path}')
                    elif node.tag == SVG + 'path' and node.get('fill') != 'none':
                        marker = node.get('d', '')
                        if 'transform' in node.attrib:
                            require(marker in ('M0,-1.35L1.15,0L0,1.35L-1.15,0Z',
                                    'M-.43,-1.2H.43V-.43H1.2V.43H.43V1.2H-.43V.43H-1.2V-.43H-.43Z',
                                    'M0,-1.3L1.24,.94H-1.24Z'), f'Invalid filled series marker in {path}')
                        else:
                            relative = re.sub(r'M[-+\d.eE]+,[-+\d.eE]+', '', marker)
                            values = [float(value) for value in re.findall(r'[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?', relative)]
                            require(not re.search(r'[A-DF-Z]', relative) and values and all(abs(value) <= size * 2 for value in values),
                                    f'Invalid filled series marker geometry in {path}')
                    elif node.tag == SVG + 'path':
                        require(node.get('stroke') == series
                                and float(node.get('stroke-width', 'nan')) == palette['settings']['lineWidth'],
                                f'Invalid series line geometry in {path}')
                    if node.get('fill') != 'none':
                        width = float(node.get('stroke-width', 'nan'))
                        require(math.isfinite(width) and 0 < width <= .95,
                                f'Invalid series marker stroke in {path}')
                if node.get('fill') == paper and paper != series:
                    size = palette['settings']['pointSize']
                    if node.tag == SVG + 'rect':
                        require(max(float(node.get(key, 'nan')) for key in ('width', 'height')) <= size * 1.5,
                                f'Unexpected series background rectangle in {path}')
                    elif node.tag == SVG + 'circle':
                        require(float(node.get('r', 'nan')) <= size * .75, f'Unexpected series background circle in {path}')
                    elif node.tag == SVG + 'path':
                        marker = node.get('d', '')
                        if 'transform' in node.attrib:
                            require(marker in ('M0,-1.35L1.15,0L0,1.35L-1.15,0Z',
                                    'M-.43,-1.2H.43V-.43H1.2V.43H.43V1.2H-.43V.43H-1.2V-.43H-.43Z',
                                    'M0,-1.3L1.24,.94H-1.24Z'), f'Unexpected series background marker in {path}')
                        else:
                            relative = re.sub(r'M[-+\d.eE]+,[-+\d.eE]+', '', marker)
                            values = [float(value) for value in re.findall(r'[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?', relative)]
                            require(not re.search(r'[A-DF-Z]', relative) and values and all(abs(value) <= size * 2 for value in values),
                                    f'Unexpected series background marker size in {path}')
        require(not node.get('style', '').strip(), f'Inline SVG CSS is unsupported in {path}')
        require(node.get('visibility', 'visible').strip() == 'visible'
                and node.get('display', 'inline').strip() == 'inline', f'Hidden SVG content in {path}')
        for key in ('clip-path', 'mask', 'filter'):
            require(node.get(key, 'none').strip() == 'none', f'Unsupported SVG {key} in {path}')
        require(not any(key.startswith('on') or key.rsplit('}', 1)[-1] == 'href' for key in node.attrib),
                f'Active or referenced SVG content is unsupported in {path}')
        require(not any(key in node.attrib for key in ('color-interpolation', 'mix-blend-mode', 'paint-order')),
                f'Unsupported SVG paint operation in {path}')
        core = grouped or (field and panel and layer is None and not definition)
        if node.tag in (SVG + 'text', SVG + 'tspan'):
            if 'baseline-shift' in node.attrib:
                require(figure and layer == 'axes' and node.tag == SVG + 'tspan' and not superscript
                        and node.get('baseline-shift') == 'super' and node.get('font-size') == '72%'
                        and len(node) == 0 and re.fullmatch(r'−?\d+', node.text or '') is not None,
                        f'Unsupported SVG scientific exponent in {path}')
                superscript = True
            require(not any(key in node.attrib for key in ('dx', 'dy', 'rotate', 'textLength', 'lengthAdjust')),
                    f'Unsupported SVG text positioning in {path}')
            text_position = tuple(float(node.get(key, value)) for key, value in zip(('x', 'y'), text_position))
            require(all(math.isfinite(value) for value in text_position), f'Invalid SVG text position in {path}')
            if ''.join(node.itertext()).strip():
                expected_ink = readable_text_color(text_background) if figure and text_background else ink if figure else '#1E293B'
                require(effective['fill'] == expected_ink and effective['stroke'] == 'none',
                        f'SVG text paint mismatch in {path}')
                require(effective['letter-spacing'] in ('normal', '0') and effective['word-spacing'] in ('normal', '0')
                        and effective['text-anchor'] in ('start', 'middle', 'end'), f'SVG text layout mismatch in {path}')
                size = effective['font-size']
                if figure:
                    font = palette['settings']['fontSize']
                    minimum = min(5.25, .5 * font)
                    require((minimum * .72 if superscript else minimum) <= size <= font
                            and (not superscript or minimum <= inherited['font-size'] <= font),
                            f'SVG figure text size mismatch in {path}')
                    require(effective['font-family'] == palette['settings']['fontFamily'] + ', Microsoft YaHei, PingFang SC, sans-serif',
                            f'SVG figure font mismatch in {path}')
                else:
                    anchor = 'middle' if path == 'legend.svg' and palette['kind'] != 'qualitative' else 'start'
                    require(size == 13 and effective['text-anchor'] == anchor
                            and effective['font-family'] in ('Arial, Microsoft YaHei, sans-serif', 'monospace'),
                            f'SVG swatch or legend typography mismatch in {path}')
                text_positions.append((node, text_position, size, effective['text-anchor'],
                                       minimum * (.72 if superscript else 1) if figure else 13,
                                       (parent, inherited['font-size'], minimum) if superscript else None))
        if core and node.tag in painted and effective['stroke'] != 'none':
            require('pathLength' not in node.attrib and float(effective['stroke-dashoffset']) == 0,
                    f'Unsupported SVG stroke placement in {path}')
            raw_dash = effective['stroke-dasharray'].strip()
            dash = () if raw_dash in ('', 'none') else tuple(map(float, raw_dash.replace(',', ' ').split()))
            permitted = allowed_dashes if grouped and panel_kind not in ('bar', 'errorbar', 'boxplot', 'violin') and node.get('fill') == 'none' else {()}
            require(dash in permitted, f'SVG core line pattern mismatch in {path}')
            if field and panel_kind == 'contour' and node.get('fill') == 'none':
                require(float(effective['stroke-width']) == palette['settings']['lineWidth'],
                        f'SVG contour line width mismatch in {path}')
        if 'font-size' in node.attrib:
            raw_size = node.get('font-size')
            size = float(raw_size[:-1] if raw_size.endswith('%') else raw_size)
            require(math.isfinite(size) and size > 0, f'Invisible SVG text in {path}')
        require(all(node.get(key, default).strip() == default for key, default in
                    (('font-style', 'normal'), ('font-stretch', 'normal'), ('font-variant', 'normal'),
                     ('writing-mode', 'horizontal-tb'), ('direction', 'ltr')))
                and node.get('baseline-shift', 'super') == 'super', f'Unsupported SVG typography in {path}')
        if core and node.get('fill') == 'none' and node.get('stroke', 'none') != 'none':
            stroke = float(node.get('stroke-width', '1'))
            require(math.isfinite(stroke) and stroke > 0, f'Invisible SVG stroke in {path}')
        for key in ('opacity', 'fill-opacity', 'stroke-opacity', 'stop-opacity'):
            if key not in node.attrib:
                continue
            value = float(node.get(key))
            valid = value == 1
            if key == 'opacity':
                valid = valid or (node in footers and value == .75)
                valid = valid or (layer == 'colorbar' and node.tag == SVG + 'path' and value == .7)
            elif key == 'fill-opacity':
                valid = valid or ((grouped or layer == 'legend') and node.tag in (SVG + 'rect', SVG + 'path') and value == .5
                                  and palette['chartKind'] in ('bar', 'errorbar', 'multipanel')
                                  and palette['settings']['barFill'] == 'soft')
            elif key == 'stroke-opacity':
                valid = valid or (not core and node.tag in (SVG + 'path', SVG + 'rect')
                                  and value in (.15, .32, .5, .6, .62))
            require(valid, f'Unexpected SVG {key} in {path}')
        for child in node:
            visit(child, layer, grouped, panel, definition, series, panel_kind, effective, text_position, text_background, superscript, node)

    visit(root)
    matrices = svg_matrices(root, path)
    for node, point, size, anchor, minimum_size, exponent_parent in text_positions:
        effective_size = size * svg_minimum_scale(matrices[node])
        require(math.isfinite(effective_size) and effective_size + 1e-9 >= minimum_size,
                f'SVG transformed text size mismatch in {path}')
        if exponent_parent is not None:
            parent_node, parent_size, parent_minimum = exponent_parent
            effective_parent_size = parent_size * svg_minimum_scale(matrices[parent_node])
            require(math.isfinite(effective_parent_size) and effective_parent_size + 1e-9 >= parent_minimum,
                    f'SVG transformed exponent parent size mismatch in {path}')
        horizontal, vertical = affine_point(matrices[node], point)
        require(-.01 <= horizontal <= viewport[2] + .01 and -.01 <= vertical <= viewport[3] + .01,
                f'SVG text outside viewport in {path}')
        offsets = {'start': (0, 1), 'middle': (-.5, .5), 'end': (-1, 0)}[anchor]
        endpoints = [affine_point(matrices[node], (point[0] + offset * size, point[1])) for offset in offsets]
        visible_start, visible_end = 0, 1
        for first, last, limit in zip(endpoints[0], endpoints[1], viewport[2:]):
            if first == last:
                require(0 < first < limit, f'SVG text advance outside viewport in {path}')
            else:
                crossings = (-first / (last - first), (limit - first) / (last - first))
                visible_start = max(visible_start, min(crossings))
                visible_end = min(visible_end, max(crossings))
        require(visible_start < visible_end, f'SVG text advance outside viewport in {path}')
    identity = (1, 0, 0, 1, 0, 0)
    if figure:
        for name in allowed_layers:
            count = sum(node.get('data-layer') == name for node in root.iter())
            require(count <= (2 if name == 'axes' and palette['chartKind'] == 'multipanel' else 1),
                    f'Repeated SVG layer in {path}')
        require(all(all(abs(actual - expected) <= 1e-9 for actual, expected in zip(matrix, identity))
                    for node, matrix in matrices.items() if 'data-panel' in node.attrib or 'data-group' in node.attrib),
                f'Figure panel or series transform changes rendering in {path}')
        require(all(matrix[0] * matrix[3] - matrix[1] * matrix[2] != 0
                    for node, matrix in matrices.items() if node.tag in painted), f'Invisible SVG transform in {path}')
        for group in [node for node in root.iter() if 'data-group' in node.attrib]:
            size = palette['settings']['pointSize']
            for node in group.iter():
                if node.tag in painted:
                    matrix = matrices[node]
                    require(max(abs(value) for value in matrix[:4]) <= max(1, size / 2) + 1e-9,
                            f'Series marker transform changes size in {path}')
        for panel in [node for node in root.iter() if 'data-panel' in node.attrib]:
            if panel.get('data-panel') not in ('bar', 'errorbar', 'boxplot', 'violin'):
                continue
            axes = panel.find("./*[@data-layer='axes']")
            if axes is None:
                continue
            outlines = [node for node in axes if node.tag == SVG + 'path' and node.get('fill') == 'none']
            if not outlines:
                continue
            bounds = re.fullmatch(r'M([^,]+),([^V]+)V([^H]+)H(.+)', outlines[0].get('d', ''))
            if bounds is None:
                continue
            left, top, bottom, right = map(float, bounds.groups())
            for group in panel.findall('./*[@data-group]'):
                for node in group.iter(SVG + 'rect'):
                    x, y, width, height = [float(node.get(key, 'nan')) for key in ('x', 'y', 'width', 'height')]
                    require(left - .02 <= x < x + width <= right + .02 and top - .02 <= y <= y + height <= bottom + .02,
                            f'Series rectangle outside plot bounds in {path}')
                    require(width <= (right - left) / len(palette['colors']), f'Series rectangle exceeds group width in {path}')
    if not figure:
        require(all(all(abs(actual - expected) <= 1e-9 for actual, expected in zip(matrix, identity))
                    for node, matrix in matrices.items() if node.tag in (SVG + 'rect', SVG + 'path', SVG + 'text')),
                f'Swatch or legend transform changes rendering in {path}')


def gradient_samples(root, path):
    stops = list(root.iter(SVG + 'stop'))
    require(len(stops) == 257 and all(float(stop.get('offset', 'nan')) == index / 256
                                      for index, stop in enumerate(stops)), f'Gradient offsets mismatch in {path}')
    return [stop.get('stop-color') for stop in stops]


def simulate(color, mode):
    if mode == 'normal':
        return color
    channels = [channel / 255 for channel in bytes.fromhex(color[1:])]
    linear = [value / 12.92 if value <= .04045 else ((value + .055) / 1.055) ** 2.4 for value in channels]
    output = []
    for weights in MATRICES[mode]:
        value = min(1, max(0, sum(weight * channel for weight, channel in zip(weights, linear))))
        encoded = 12.92 * value if value <= .0031308 else 1.055 * value ** (1 / 2.4) - .055
        output.append(int(encoded * 255 + .5))
    return '#' + bytes(output).hex().upper()


def readable_text_color(background):
    def luminance(color):
        values = [channel / 255 for channel in bytes.fromhex(color[1:])]
        return sum(weight * (value / 12.92 if value <= .04045 else ((value + .055) / 1.055) ** 2.4)
                   for value, weight in zip(values, (.2126, .7152, .0722)))

    paper = luminance(background)
    dark = (max(paper, luminance('#18313D')) + .05) / (min(paper, luminance('#18313D')) + .05)
    light = (1.05) / (paper + .05)
    return '#000000' if max(dark, light) < 4.5 else '#18313D' if dark >= light else '#FFFFFF'


def reference_field(kind, angular):
    if kind == 'correlation':
        targets = [18, 27, 21, 33, 24, 29]
        observations = []
        for group, target in enumerate(targets):
            raw = [(math.sin(1.31 * i + group) + math.cos(.72 * i + group / 2) * .55
                    + (3.8 if group % 3 == 1 and i == 17 else 0)) * (2.6 + group % 3 * .5)
                   for i in range(18)]
            offset = target - sum(raw) / len(raw)
            values = [value + offset for value in raw]
            average = sum(values) / len(values)
            observations.append([value - average for value in values])
        return [[max(-1, min(1, sum(x * y for x, y in zip(a, b))
                    / math.sqrt(sum(x * x for x in a) * sum(y * y for y in b))))
                 for b in observations] for a in observations]
    columns, rows = (60, 36) if kind == 'stress' else (20, 11) if kind == 'heatmap' and not angular else (56, 32)
    values = []
    for row in range(rows):
        output = []
        y = 1 - (row + .5) / rows
        for column in range(columns):
            x = (column + .5) / columns
            dx, dy = (x - .5) * (10 / 6), y - .5
            hill = lambda cx, cy, radius: math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / radius ** 2)
            if angular:
                value = (math.atan2(dy, dx) / (2 * math.pi) + 1) % 1
            elif kind == 'temperature':
                value = .68 * (1 - x) + .43 * hill(.34, .65, .28) + .31 * hill(.71, .28, .18)
            elif kind == 'stress':
                radius = math.hypot(dx, dy)
                value = None if radius < .16 else 1 + (1 - 2 * math.cos(2 * math.atan2(dy, dx))) * (.16 / radius) ** 2
            elif kind == 'displacement':
                value = math.sin(x * math.pi * 2) * math.sin(y * math.pi) * (.5 + x)
            else:
                value = 1.12 * hill(.32, .69, .31) - .83 * hill(.63, .28, .29) + .59 * hill(.9, .59, .22) + .18 * math.sin(5.4 * x + 8.1 * y)
            output.append(value)
        values.append(output)
    if angular:
        return values
    finite = [value for row in values for value in row if value is not None]
    low, span = min(finite), max(finite) - min(finite) or 1
    return [[None if value is None else (value - low) / span for value in row] for row in values]


def reference_contours(grid, level, angular):
    segments = []
    for row in range(len(grid) - 1):
        for column in range(len(grid[0]) - 1):
            heights = [grid[row][column], grid[row][column + 1], grid[row + 1][column + 1], grid[row + 1][column]]
            if None in heights or (angular and max(heights) - min(heights) > .5):
                continue
            corners = [(column, row), (column + 1, row), (column + 1, row + 1), (column, row + 1)]
            crossings = []
            for index, (x, y) in enumerate(corners):
                other = (index + 1) % 4
                if (heights[index] > level) == (heights[other] > level):
                    continue
                part = (level - heights[index]) / (heights[other] - heights[index])
                ox, oy = corners[other]
                crossings.append((x + (ox - x) * part + .5, y + (oy - y) * part + .5))
            if len(crossings) == 2:
                segments.append(crossings)
            elif len(crossings) == 4:
                if (sum(heights) / 4 > level) != (heights[0] > level):
                    crossings = crossings[1:] + crossings[:1]
                segments.extend([crossings[:2], crossings[2:]])
    return segments


def svg_minimum_scale(matrix):
    magnitude = max(abs(value) for value in matrix[:4])
    if magnitude == 0:
        return 0.0
    first, second, third, fourth = (value / magnitude for value in matrix[:4])
    maximum = (math.hypot(first + fourth, second - third)
               + math.hypot(first - fourth, second + third)) / 2
    determinant = Fraction(matrix[0]) * Fraction(matrix[3]) - Fraction(matrix[1]) * Fraction(matrix[2])
    value = abs(determinant) / Fraction(maximum) / Fraction(magnitude)
    try:
        return float(value)
    except OverflowError:
        return math.inf


def affine_product(parent, child, path):
    pa, pb, pc, pd, pe, pf = parent
    ca, cb, cc, cd, ce, cf = child
    result = (pa * ca + pc * cb, pb * ca + pd * cb,
              pa * cc + pc * cd, pb * cc + pd * cd,
              pa * ce + pc * cf + pe, pb * ce + pd * cf + pf)
    require(all(math.isfinite(value) for value in result), f'Non-finite SVG transform in {path}')
    return result


def svg_transform(value, path):
    result = (1, 0, 0, 1, 0, 0)
    number = r'[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?'
    commands = list(re.finditer(r'([A-Za-z]+)\s*\(([^()]*)\)', value))
    end = 0
    for command in commands:
        require(re.fullmatch(r'[\s,]*', value[end:command.start()]) is not None,
                f'Invalid SVG transform in {path}')
        end = command.end()
        raw = command[2]
        numbers = list(re.finditer(number, raw))
        previous = 0
        for index, match in enumerate(numbers):
            separator = raw[previous:match.start()]
            require(re.fullmatch(r'\s*,?\s*', separator) is not None
                    and (index != 0 or ',' not in separator) and (index == 0 or separator),
                    f'Invalid SVG transform arguments in {path}')
            previous = match.end()
        require(raw[previous:].strip() == '', f'Invalid SVG transform arguments in {path}')
        arguments = [float(match[0]) for match in numbers]
        require(all(math.isfinite(argument) for argument in arguments), f'Non-finite SVG transform in {path}')
        name = command[1]
        if name == 'matrix' and len(arguments) == 6:
            matrix = tuple(arguments)
        elif name == 'translate' and len(arguments) in (1, 2):
            matrix = (1, 0, 0, 1, arguments[0], arguments[1] if len(arguments) == 2 else 0)
        elif name == 'scale' and len(arguments) in (1, 2):
            matrix = (arguments[0], 0, 0, arguments[-1], 0, 0)
        elif name == 'rotate' and len(arguments) in (1, 3):
            angle = math.radians(arguments[0])
            cosine, sine = math.cos(angle), math.sin(angle)
            matrix = (cosine, sine, -sine, cosine, 0, 0)
            if len(arguments) == 3:
                center_x, center_y = arguments[1:]
                matrix = affine_product((1, 0, 0, 1, center_x, center_y),
                                        affine_product(matrix, (1, 0, 0, 1, -center_x, -center_y), path), path)
        elif name in ('skewX', 'skewY') and len(arguments) == 1:
            tangent = math.tan(math.radians(arguments[0]))
            matrix = (1, 0, tangent, 1, 0, 0) if name == 'skewX' else (1, tangent, 0, 1, 0, 0)
        else:
            raise InvalidPackage(f'Unsupported or invalid SVG transform in {path}')
        result = affine_product(result, matrix, path)
    require(value[end:].strip() == '', f'Invalid SVG transform in {path}')
    return result


def svg_matrices(root, path):
    matrices = {}

    def visit(node, parent):
        require(node is root or node.tag != SVG + 'svg', f'Nested SVG viewport is unsupported in {path}')
        require(node.tag != SVG + 'style' and re.search(r'(?:^|;)\s*(?:transform(?:-origin|-box)?|translate|rotate|scale)\s*:',
                node.get('style', ''), re.I) is None, f'CSS SVG transforms are unsupported in {path}')
        matrix = affine_product(parent, svg_transform(node.get('transform', ''), path), path)
        matrices[node] = matrix
        for child in node:
            visit(child, matrix)

    visit(root, (1, 0, 0, 1, 0, 0))
    return matrices


def affine_point(matrix, point):
    horizontal, vertical = point
    return (matrix[0] * horizontal + matrix[2] * vertical + matrix[4],
            matrix[1] * horizontal + matrix[3] * vertical + matrix[5])


def affine_inverse(matrix, path):
    determinant = matrix[0] * matrix[3] - matrix[1] * matrix[2]
    require(math.isfinite(determinant) and determinant != 0, f'Degenerate field axes in {path}')
    result = (matrix[3] / determinant, -matrix[1] / determinant,
              -matrix[2] / determinant, matrix[0] / determinant,
              (matrix[2] * matrix[5] - matrix[3] * matrix[4]) / determinant,
              (matrix[1] * matrix[4] - matrix[0] * matrix[5]) / determinant)
    require(all(math.isfinite(value) for value in result), f'Non-finite inverse SVG transform in {path}')
    return result


def check_field_mapping(root, panel, palette, samples, version, path):
    kind, scale = palette['kind'], palette['scale']
    chart = palette['chartKind']
    angular = kind == 'cyclic'
    grid = reference_field(chart, angular)
    rows, columns = len(grid), len(grid[0])
    axes = panel.find("./*[@data-layer='axes']")
    require(axes is not None, f'Missing field axes in {path}')
    outline_node = next((node for node in axes if node.tag == SVG + 'path'), None)
    outline = outline_node.get('d', '') if outline_node is not None else ''
    bounds = re.fullmatch(r'M([^,]+),([^H]+)H([^V]+)V([^H]+)H([^Z]+)Z', outline)
    require(bounds is not None, f'Invalid field bounds in {path}')
    left, top, right, bottom, close = map(float, bounds.groups())
    require(all(math.isfinite(value) for value in (left, top, right, bottom))
            and left == close and left < right and top < bottom, f'Invalid field bounds in {path}')
    matrices = svg_matrices(root, path)
    axis_matrix = matrices[outline_node]
    axis_inverse = affine_inverse(axis_matrix, path)
    viewport = list(map(float, root.get('viewBox', '').replace(',', ' ').split()))
    require(len(viewport) == 4 and all(math.isfinite(value) for value in viewport)
            and viewport[2] > 0 and viewport[3] > 0, f'Invalid field viewport in {path}')
    axis_corners = [affine_point(axis_matrix, point) for point in
                    ((left, top), (right, top), (right, bottom), (left, bottom))]
    require(all(viewport[0] - .01000001 <= horizontal <= viewport[0] + viewport[2] + .01000001
                and viewport[1] - .01000001 <= vertical <= viewport[1] + viewport[3] + .01000001
                for horizontal, vertical in axis_corners), f'Field axes outside viewport in {path}')
    dx, dy = (right - left) / columns, (bottom - top) / rows
    layers = [layer for layer in panel if 'data-layer' not in layer.attrib]
    shapes = [node for layer in layers for node in layer.iter() if node.tag in (SVG + 'rect', SVG + 'path')]
    edges = [scale_fraction(index, len(palette['colors']), kind, scale, version)
             for index in range(1, len(palette['colors']))] if not scale['continuous'] else []

    def color_at(value):
        if scale['continuous']:
            position = min(1, max(0, scale_position(value, kind, scale)))
            index = min(len(samples) - 1, math.floor(position * len(samples)))
        else:
            index = next((i for i, edge in enumerate(edges) if value < edge), len(samples) - 1)
        return samples[index]

    def physical(fraction):
        span = scale['max'] - scale['min']
        return scale['min'] + fraction * span if fraction <= .5 else scale['max'] - (1 - fraction) * span

    def near(observed, expected):
        return math.isfinite(observed) and abs(observed - expected) <= .01000001

    if chart == 'contour':
        levels = sorted({scale_fraction(index, 12, 'sequential', {**scale, 'scale': 'linear'}, version)
                         for index in range(1, 12)} - {scale['min'], scale['max']})
        require(len(shapes) == len(levels), f'Contour count mismatch in {path}')
        observed_levels = set()
        for shape in shapes:
            value = float(shape.findtext(SVG + 'title', 'nan'))
            require(value in levels and value not in observed_levels and shape.get('fill') == 'none'
                    and shape.get('stroke') == color_at(value), f'Contour value or color mismatch in {path}')
            observed_levels.add(value)
            raw = shape.get('d', '')
            pattern = r'M([^,ML]+),([^ML]+)L([^,ML]+),([^ML]+)'
            entries = list(re.finditer(pattern, raw))
            require(''.join(entry[0] for entry in entries) == raw, f'Invalid contour path in {path}')
            relative_matrix = affine_product(axis_inverse, matrices[shape], path)
            actual = sorted((tuple(coordinate for point in (tuple(map(float, entry.groups()[:2])),
                             tuple(map(float, entry.groups()[2:]))) for coordinate in affine_point(relative_matrix, point))
                             for entry in entries), key=lambda segment: tuple(round(coordinate * 100) for coordinate in segment))
            ref = reference_contours(grid, (value - scale['min']) / (scale['max'] - scale['min']), angular)
            expected = sorted(tuple(math.floor(coordinate * 100 + .5) / 100 for point in (a, b) for coordinate in
                              (left + point[0] * dx, top + point[1] * dy)) for a, b in ref)
            require(len(actual) == len(expected) and all(all(near(a, b) for a, b in zip(observed, reference))
                    for observed, reference in zip(actual, expected)), f'Contour position mismatch in {path}')
        return

    cells = {}
    for shape in shapes:
        relative_matrix = affine_product(axis_inverse, matrices[shape], path)
        if shape.tag == SVG + 'rect':
            x, y, width, height = (float(shape.get(key, 'nan')) for key in ('x', 'y', 'width', 'height'))
            rectangles = [(x, y, x + width, y + height)]
        else:
            raw = shape.get('d', '')
            pattern = r'M([^,MHVZ]+),([^MHVZ]+)H([^MHVZ]+)V([^MHVZ]+)H([^MHVZ]+)Z'
            entries = list(re.finditer(pattern, raw))
            require(''.join(entry[0] for entry in entries) == raw, f'Invalid field cell path in {path}')
            rectangles = []
            for entry in entries:
                x, y, right_edge, bottom_edge, close_edge = map(float, entry.groups())
                require(x == close_edge, f'Open field cell in {path}')
                rectangles.append((x, y, right_edge, bottom_edge))
        for x, y, right_edge, bottom_edge in rectangles:
            corners = [affine_point(relative_matrix, point) for point in
                       ((x, y), (right_edge, y), (right_edge, bottom_edge), (x, bottom_edge))]
            local_x = (corners[0][0] + corners[2][0]) / 2
            local_y = (corners[0][1] + corners[2][1]) / 2
            require(math.isfinite(local_x) and math.isfinite(local_y), f'Non-finite field cell in {path}')
            column, row = round((local_x - left) / dx - .5), round((local_y - top) / dy - .5)
            key = row, column
            require(0 <= row < rows and 0 <= column < columns and key not in cells
                    and grid[row][column] is not None, f'Duplicate or unexpected field cell in {path}')
            expected_corners = ((left + column * dx, top + row * dy), (left + (column + 1) * dx, top + row * dy),
                                (left + (column + 1) * dx, top + (row + 1) * dy), (left + column * dx, top + (row + 1) * dy))
            require(all(near(actual, expected) for observed, reference in zip(corners, expected_corners)
                        for actual, expected in zip(observed, reference)),
                    f'Field cell geometry mismatch in {path}')
            value = grid[row][column] if chart == 'correlation' else physical(grid[row][column])
            require(shape.get('fill') == color_at(value), f'Field position-to-color mismatch at row {row + 1}, column {column + 1} in {path}')
            cells[key] = True
    require(len(cells) == sum(value is not None for row in grid for value in row), f'Missing field cells in {path}')


def check_figures(files, manifest, palette, samples):
    colors = palette['colors']
    for figure in manifest['figures']:
        path, mode = figure['path'], figure['mode']
        root = svg_root(files, path)
        check_svg_rendering(root, path, palette, mode)
        title = root.findtext(SVG + 'title', '')
        panel = next((node for node in root.iter(SVG + 'g') if node.get('data-panel') == palette['chartKind']), None)
        require(SOURCES[manifest['source']] in title and title.endswith(MODES[mode])
                and f' · {len(colors)} 色 · ' in title and root.find(SVG + 'desc') is not None
                and panel is not None and root.get('width', '').endswith('mm')
                and float(root.get('width')[:-2]) == palette['settings']['widthMm'],
                f'Chart source, mode or content mismatch in {path}')
        if palette['chartKind'] not in ('heatmap', 'correlation', 'contour', 'temperature', 'stress', 'displacement'):
            # A legend may still contain correct colors even when the plotted groups are wrong.
            patterns = {f"url(#{node.get('id')})": node for node in root.iter(SVG + 'pattern')}
            groups = panel.findall('.//*[@data-group]')
            count = len(colors) * (2 if palette['chartKind'] == 'multipanel' else 1)
            require(len(groups) == count, f'Series count mismatch in {path}')
            for i, group in enumerate(groups):
                index = i % len(colors)
                actual = {node.get(key) for node in group.iter() for key in ('fill', 'stroke')}
                for key in actual.intersection(patterns):
                    actual.update(node.get(attr) for node in patterns[key].iter() for attr in ('fill', 'stroke'))
                require(group.get('data-group') == palette['groups'][index]['id']
                        and group.get('data-group-index') == str(index)
                        and simulate(colors[index], mode) in actual, f'Series color or binding mismatch in {path}')
        else:
            expected = [simulate(color, mode) for color in samples]
            bar = panel.find(".//*[@data-layer='colorbar']")
            require((bar is not None) == palette['settings']['showColorbar'], f'Colorbar visibility mismatch in {path}')
            if bar is not None:
                steps = gradient_samples(bar, path) if palette['scale']['continuous'] else []
                bins = [node.get('fill') for node in bar.iter(SVG + 'rect') if node.get('fill') != 'none']
                require((steps or bins) == expected, f'Colorbar mismatch in {path}')
            field = [node.get('stroke') if node.get('fill') == 'none' else node.get('fill')
                     for layer in panel if 'data-layer' not in layer.attrib for node in layer.iter()
                     if node.tag in (SVG + 'rect', SVG + 'path')]
            require(field and set(field) <= set(expected), f'Field color mismatch in {path}')
            version = tuple(map(int, manifest['version'].split('.')[:2]))
            if version >= (3, 5):
                check_field_mapping(root, panel, palette, expected, version, path)


def check_ticks(actual, kind, scale, version):
    expected = scale['ticks'] or sorted({scale_fraction(index, 4, kind, scale, version) for index in range(5)})
    require(len(actual) == len(expected) and all(type(v) in (int, float) and math.isfinite(v)
            and scale['min'] <= v <= scale['max'] for v in actual)
            and all(x < y for x, y in zip(actual, actual[1:])), 'Invalid tick count, order or range')
    for i, (value, ref) in enumerate(zip(actual, expected)):
        if (scale['ticks'] or i in (0, len(expected) - 1) or (kind == 'diverging' and ref == scale['center'])
                or (version >= (3, 5) and scale['scale'] != 'log')):
            require(value == ref, 'Explicit tick or endpoint mismatch')
        else:
            gap = min(ref - expected[i - 1], expected[i + 1] - ref)
            require(abs(value - ref) <= min(abs(ref) * 5.01e-10, gap * .011), 'Automatic tick mismatch')


def tick_labels(labels, kind, version):
    degrees = kind == 'cyclic' and version >= (3, 5)
    require(all(label.endswith('°') == degrees for label in labels), 'Tick unit mismatch')
    return [float(label.removesuffix('°')) for label in labels]


def check_geometry(root, ticks, kind, scale, count):
    rects = list(root.iter(SVG + 'rect'))
    marks = list(root.iter(SVG + 'path'))
    texts = list(root.iter(SVG + 'text'))
    width = max(420, 60 * len(ticks))
    left = (float(root.attrib['viewBox'].split()[2]) - width) / 2
    require(left > 0 and len(rects) == count and len(marks) == len(ticks), 'Legend geometry mismatch')
    for i, rect in enumerate(rects):
        require(abs(float(rect.attrib['x']) - (left + width * i / count)) < 1e-9
                and abs(float(rect.attrib['width']) - width / count) < 1e-9
                and float(rect.attrib['y']) == 7 and float(rect.attrib['height']) == 24,
                'Legend interval position or width mismatch')
    for value, mark, label in zip(ticks, marks, texts):
        x = left + width * scale_position(value, kind, scale)
        path = re.fullmatch(r'M(\S+) 31v5', mark.attrib['d'])
        require(path and abs(float(path[1]) - x) < 1e-8 and abs(float(label.attrib['x']) - x) < 1e-8
                and label.get('text-anchor') == 'middle', 'Legend tick position mismatch')


def check_svg(files, palette, labels, version):
    colors, kind = palette['colors'], palette['kind']
    samples = colors
    for path in ('swatches.svg', 'legend.svg'):
        root = svg_root(files, path)
        check_svg_rendering(root, path, palette)
        fills = [node.get('fill') for node in root.iter(SVG + 'rect')]
        text = [node.text for node in root.iter(SVG + 'text')]
        if path == 'swatches.svg':
            require(fills == colors and text[::2] == labels and text[1::2] == colors, 'Swatch mismatch')
        elif kind == 'qualitative':
            require(fills == colors and text == labels, 'Group legend mismatch')
        else:
            scale = palette['scale']
            ticks = tick_labels(text, kind, version)
            check_ticks(ticks, kind, scale, version)
            if version >= (3, 5):
                check_geometry(root, ticks, kind, scale, 1 if scale['continuous'] else len(colors))
            if scale['continuous']:
                samples = gradient_samples(root, path)
                require(all(HEX.fullmatch(color) for color in samples)
                        and samples[0] == colors[0] and samples[-1] == colors[0 if kind == 'cyclic' else -1]
                        and fills == ['url(#palette-scale)'], 'Continuous legend mismatch')
            else:
                require(fills == colors, 'Discrete legend mismatch')
    return samples


def rgb_rows(colors):
    return [' '.join(map(str, bytes.fromhex(color[1:]))) for color in colors]


def check_matplotlib(code, palette, samples, version, legend_ticks):
    # Inspect assignments without importing or evaluating the downloaded module.
    modern = version >= (3, 3)
    tree = ast.parse(code)
    assignments = [node for node in tree.body if isinstance(node, ast.Assign)]

    def assigned(name):
        values = [node.value for node in assignments if any(isinstance(t, ast.Name) and t.id == name
                                                           for t in node.targets)]
        require(len(values) == 1, f'Missing or repeated Matplotlib {name}')
        return values[0]

    def matches(node, source):
        expected = ast.parse(source, mode='eval').body
        if isinstance(getattr(node, 'ctx', None), ast.Store):
            expected.ctx = ast.Store()
        return ast.dump(node) == ast.dump(expected)

    require(ast.literal_eval(assigned('palette')) == samples, 'Matplotlib palette mismatch')
    kind = palette['kind']
    if kind == 'qualitative':
        require(any(matches(node.targets[0], 'mpl.rcParams["axes.prop_cycle"]')
                    and matches(node.value, 'cycler(color=palette)') for node in assignments),
                'Matplotlib color cycle mismatch')
        if modern:
            require(ast.literal_eval(assigned('groups')) == [g['name'] for g in palette['groups']]
                    and matches(assigned('by_group'), 'dict(zip(groups, palette))'), 'Matplotlib group mismatch')
        return

    scale = palette['scale']
    low, high = scale['min'], scale['max']
    bounds = {'vmin': low, 'vmax': high}
    if kind == 'diverging':
        bounds['vcenter'] = scale['center']

    def limits_match(call):
        return (not call.args and len(call.keywords) == len(bounds)
                and {kw.arg: scale_number(ast.literal_eval(kw.value)) for kw in call.keywords} == bounds)

    norm = assigned('norm')
    explicit_edges = not scale['continuous'] and (kind == 'cyclic' or version >= (3, 4))
    close_log = version >= (3, 7) and scale['scale'] == 'log' and high - low <= low
    magnitude = max(abs(low), abs(high))
    maximum = float.fromhex('0x1.fffffffffffffp+1023')
    tiny_arm = version >= (3, 8) and kind == 'diverging' and min(scale['center'] - low, high - scale['center']) <= .5 / maximum
    inverse_overflow = version >= (3, 8) and kind == 'diverging' and max(scale['center'] - low, high - scale['center']) > maximum / 2
    precision = math.sqrt(float.fromhex('0x1p-52')) if version >= (3, 9) else 1e-15
    normalized_bar = version >= (3, 7) and (close_log or tiny_arm or inverse_overflow or high - low <= magnitude * precision or magnitude < 2.2250738585072014e-287)
    physical_norm = ('StudioDivergingNorm' if tiny_arm else 'TwoSlopeNorm') if kind == 'diverging' else 'StudioLogNorm' if close_log else 'LogNorm' if scale['scale'] == 'log' else 'Normalize'
    expected_norm = 'BoundaryNorm' if explicit_edges else physical_norm
    require(isinstance(norm, ast.Call) and matches(norm.func, expected_norm), 'Matplotlib normalization mismatch')
    if explicit_edges:
        require(not norm.keywords and len(norm.args) == 2 and matches(norm.args[1], 'cmap.N'),
                'Matplotlib bin definition mismatch')
        check_edges(scale_numbers(ast.literal_eval(norm.args[0])), palette, version, 'Matplotlib')
        if kind == 'cyclic':
            require(any(isinstance(node, ast.Expr) and matches(node.value, 'cmap.set_over(palette[0])')
                        for node in tree.body), 'Matplotlib phase seam mismatch')
    else:
        require(limits_match(norm), 'Matplotlib limits mismatch')
    ticks = scale_numbers(ast.literal_eval(assigned('ticks')))
    require(ticks == legend_ticks, 'Matplotlib ticks differ from SVG legend')
    cmap = ('LinearSegmentedColormap.from_list("studio", palette, N=257)' if scale['continuous']
            else 'ListedColormap(palette, name="studio")')
    require(matches(assigned('cmap'), cmap), 'Matplotlib colormap mismatch')
    if close_log:
        classes = [node for node in tree.body if isinstance(node, ast.ClassDef) and node.name == 'StudioLogNorm']
        require(len(classes) == 1 and sha256(ast.dump(classes[0]).encode('utf-8')).hexdigest()
                == '33ac416f3dc5bba3808dce7b8cd7e46c599d7f155536eec379eff55851877fa8',
                'Matplotlib stable log mapping, mask or inverse mismatch')
        require(any(isinstance(node, ast.ImportFrom) and node.module == 'matplotlib.colors'
                    and any(alias.name == 'Normalize' and not alias.asname for alias in node.names)
                    for node in tree.body) and any(isinstance(node, ast.Import)
                    and any(alias.name == 'numpy' and alias.asname == 'np' for alias in node.names) for node in tree.body),
                'Matplotlib stable log imports missing')
    if tiny_arm:
        classes = [node for node in tree.body if isinstance(node, ast.ClassDef) and node.name == 'StudioDivergingNorm']
        require(len(classes) == 1 and sha256(ast.dump(classes[0]).encode('utf-8')).hexdigest()
                == '5bee47082fbb095b221acda2dfa1980a04513b321a80b1e320fa5474aeb2df78',
                'Matplotlib stable diverging mapping, mask or inverse mismatch')
        imports = {(node.module, alias.name) for node in tree.body if isinstance(node, ast.ImportFrom) and not node.level
                   for alias in node.names if not alias.asname}
        require(('matplotlib.colors', 'Normalize') in imports and any(isinstance(node, ast.Import)
                and any(alias.name == 'numpy' and alias.asname == 'np' for alias in node.names) for node in tree.body),
                'Matplotlib stable diverging imports missing')
    if version >= (3, 4):
        # BoundaryNorm classifies the data. Its default colorbar interpolates
        # inside each bin and can move a log tick or an asymmetric center.
        target = 'image'
        if explicit_edges and (physical_norm != 'Normalize' or normalized_bar):
            imports = {(node.module, alias.name) for node in tree.body if isinstance(node, ast.ImportFrom)
                       and not node.level for alias in node.names if not alias.asname}
            require({('matplotlib.cm', 'ScalarMappable'), ('matplotlib.colors', 'Normalize' if close_log or tiny_arm else physical_norm)} <= imports,
                    'Matplotlib colorbar import mismatch')
            bar = assigned('bar_norm')
            require(isinstance(bar, ast.Call) and matches(bar.func, physical_norm) and limits_match(bar),
                    'Matplotlib colorbar normalization or limits mismatch')
            target = 'ScalarMappable(norm=bar_norm, cmap=cmap)'
        tick_values = 'ticks'
        if normalized_bar:
            require(any(isinstance(node, ast.ImportFrom) and node.module == 'matplotlib.cm'
                        and any(alias.name == 'ScalarMappable' and not alias.asname for alias in node.names)
                        for node in tree.body) and any(isinstance(node, ast.ImportFrom) and node.module == 'matplotlib.colors'
                        and any(alias.name == 'Normalize' and not alias.asname for alias in node.names)
                        for node in tree.body), 'Matplotlib stable colorbar imports missing')
            target = 'ScalarMappable(norm=Normalize(vmin=0, vmax=1), cmap=cmap)'
            tick_values = 'bar_norm(ticks)' if explicit_edges else 'norm(ticks)'
        helpers = [node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == 'add_colorbar']
        unit = ' + "°"' if kind == 'cyclic' and version >= (3, 5) else ''
        expected = ast.parse(f'''def add_colorbar(image, ax):
    cb = ax.figure.colorbar({target}, ax=ax)
    cb.set_ticks({tick_values}, labels=[str(value){unit} for value in ticks])
    return cb''').body[0]
        require(len(helpers) == 1 and ast.dump(helpers[0]) == ast.dump(expected),
                'Matplotlib colorbar mapping or tick labels mismatch')
    if modern and kind == 'cyclic':
        wraps = [node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == 'wrap_phase']
        require(len(wraps) == 1, 'Missing Matplotlib phase wrapping')
        body = [node for node in wraps[0].body if not (isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant))]
        if version >= (3, 5):
            def normalized(node):
                for child in ast.walk(node):
                    if isinstance(child, ast.Constant) and type(child.value) in (int, float):
                        child.value = float(child.value)
                return ast.dump(node)

            expected = ast.parse(f'''def wrap_phase(values):
    values = np.ma.asarray(values, dtype=float)
    phase = np.array(values.data, dtype=float, copy=True)
    mask = np.ma.getmaskarray(values)
    outside = ((phase < ({low})) | (phase >= ({high}))) & ~mask & np.isfinite(phase)
    for index in np.flatnonzero(outside.reshape(-1)):
        phase.reshape(-1)[index] = _wrap_phase_value(phase.reshape(-1)[index])
    phase[~np.isfinite(phase) & ~mask] = np.nan
    phase = np.where(phase >= ({high}), ({low}), phase)
    return np.ma.array(phase, mask=mask, copy=False)''').body[0]
            require(normalized(ast.Module(body=body, type_ignores=[]))
                    == normalized(ast.Module(body=expected.body, type_ignores=[])),
                    'Invalid Matplotlib phase input normalization or wrapping')
            for name, limit in [('MIN', low), ('MAX', high)]:
                value = assigned('_PHASE_' + name)
                require(isinstance(value, ast.Call) and matches(value.func, '_Decimal')
                        and len(value.args) == 1 and not value.keywords
                        and isinstance(value.args[0], ast.Constant) and isinstance(value.args[0].value, str)
                        and Decimal(value.args[0].value) == Decimal(str(limit)),
                        'Matplotlib decimal phase limits mismatch')
            helpers = [node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == '_wrap_phase_value']
            expected = ast.parse(f'''def _wrap_phase_value(value):
    with _localcontext() as context:
        context.prec = 1000
        period = _PHASE_MAX - _PHASE_MIN
        phase = (_Decimal(str(value)) - _PHASE_MIN) % period
        if phase < 0:
            phase += period
        result = float(_PHASE_MIN + phase)
    return {low} if result >= {high} else result''').body[0]
            require(len(helpers) == 1 and normalized(helpers[0]) == normalized(expected),
                    'Matplotlib exact phase arithmetic missing')
            imports = {(node.module, alias.name, alias.asname) for node in tree.body
                       if isinstance(node, ast.ImportFrom) and not node.level for alias in node.names}
            require({('decimal', 'Decimal', '_Decimal'), ('decimal', 'localcontext', '_localcontext')} <= imports
                    and any(isinstance(node, ast.Import) and any(alias.name == 'numpy' and alias.asname == 'np'
                            for alias in node.names) for node in tree.body), 'Matplotlib phase imports mismatch')
        else:
            require(len(body) == 1 and isinstance(body[0], ast.Return), 'Invalid Matplotlib phase wrapping')
            expr = body[0].value
            require(isinstance(expr, ast.BinOp) and isinstance(expr.op, ast.Add) and scale_number(ast.literal_eval(expr.right)) == low
                    and isinstance(expr.left, ast.Call) and matches(expr.left.func, 'np.remainder')
                    and len(expr.left.args) == 2 and scale_number(ast.literal_eval(expr.left.args[1])) == high - low,
                    'Matplotlib phase period mismatch')
            offset = expr.left.args[0]
            require(isinstance(offset, ast.BinOp) and isinstance(offset.op, ast.Sub) and scale_number(ast.literal_eval(offset.right)) == low
                    and matches(offset.left, 'np.asanyarray(values, dtype=float)'), 'Matplotlib phase origin mismatch')


def check_ggplot_current(code, palette, ticks, version):
    scale, kind = palette['scale'], palette['kind']
    low, high, center = scale['min'], scale['max'], scale['center']
    continuous, count = scale['continuous'], len(palette['colors'])
    stable = not continuous or scale['scale'] != 'log' or high - low <= low

    def numbers(raw):
        return scale_numbers(json.loads('[' + raw + ']'))

    def pinned_block(pattern, expected, description):
        matches = re.findall(pattern, code, re.M | re.S)
        require(len(matches) == 1 and sha256(matches[0].encode('utf-8')).hexdigest() == expected, description)

    pinned_block(r'^studio_rescale <- function.*?^\}',
                 '77cf684229e89239b2dccb491602a05625ff6ea0887ef781932ea85ee091eb0d',
                 'ggplot2 stable rescaler mismatch')
    pinned_block(r'^studio_labels <- function.*?^\}',
                 '0d8d260a3cbf0c476518a8cc1540135570985af8694a160873511579b3a9c55a',
                 'ggplot2 physical labels mismatch')
    if continuous:
        pinned_block(r'^studio_palette <- local\(\{.*?^\}\)',
                     '07e26e08de0a6e82b24577545bd70621bd5dc5a8f2370dc0194fdb8d18af1756',
                     'ggplot2 lookup or nonfinite handling mismatch')
        require(code.splitlines().count('colour_scale$palette <- studio_palette') == 1
                and code.splitlines().count('fill_scale$palette <- studio_palette') == 1,
                'ggplot2 lookup channel binding mismatch')
        if stable:
            require(code.splitlines().count('studio_transform <- scales::new_transform("studio",') == 1,
                    'ggplot2 physical transform missing or repeated')
            if kind == 'diverging':
                forward = re.findall(r'^  transform = function\(x\) ifelse\(x < \(([^)]+)\), 0\.5 \* \(\(x - \(([^)]+)\)\) / (\S+)\), 0\.5 \+ 0\.5 \* \(\(x - \(([^)]+)\)\) / (\S+)\)\),$', code, re.M)
                inverse = re.findall(r'^  inverse = function\(x\) ifelse\(x < 0\.5, \(([^)]+)\) \+ x \* 2 \* (\S+), \(([^)]+)\) \+ \(2 \* x - 1\) \* (\S+)\)\)$', code, re.M)
                require(len(forward) == len(inverse) == 1
                        and list(map(float, forward[0])) == [center, low, center - low, center, high - center]
                        and list(map(float, inverse[0])) == [low, center - low, center, high - center],
                        'ggplot2 diverging transform or inverse mismatch')
            elif scale['scale'] == 'log':
                forward = re.findall(r'^  transform = function\(x\) log1p\(\(x - \(([^)]+)\)\) / (\S+)\) / log1p\((\S+) / (\S+)\),$', code, re.M)
                inverse = re.findall(r'^  inverse = function\(x\) ifelse\(x == 0, (\S+), ifelse\(x == 1, (\S+), \(([^)]+)\) \+ (\S+) \* expm1\(x \* log1p\((\S+) / (\S+)\)\)\)\)\)$', code, re.M)
                require(len(forward) == len(inverse) == 1
                        and list(map(float, forward[0])) == [low, low, high - low, low]
                        and list(map(float, inverse[0])) == [low, high, low, low, high - low, low],
                        'ggplot2 stable log transform or inverse mismatch')
            else:
                forward = re.findall(r'^  transform = function\(x\) \(x - \(([^)]+)\)\) / (\S+),$', code, re.M)
                inverse = re.findall(r'^  inverse = function\(x\) \(([^)]+)\) \+ x \* (\S+)\)$', code, re.M)
                require(len(forward) == len(inverse) == 1 and list(map(float, forward[0])) == [low, high - low]
                        and list(map(float, inverse[0])) == [low, high - low],
                        'ggplot2 linear transform or inverse mismatch')
    else:
        blocks = re.findall(r'^studio_transform <- local\(\{\n(.*?)^\}\)$', code, re.M | re.S)
        vectors = re.findall(r'^studio_edges <- c\(([^)]*)\)$', code, re.M)
        require(len(blocks) == len(vectors) == 1, 'ggplot2 physical bin transform missing or repeated')
        check_edges(numbers(vectors[0]), palette, version, 'ggplot2')
        block = re.sub(r'^studio_edges <- c\([^)]*\)$', 'studio_edges <- c(<EDGES>)', blocks[0], flags=re.M)
        block = block.replace(f'length.out = {count + 1}', 'length.out = <COUNT+1>')
        block = block.replace(f') / {count}', ') / <COUNT>').replace(f'bins / {count}', 'bins / <COUNT>')
        require(sha256(block.encode('utf-8')).hexdigest()
                == '9d728f35dfe12b3367d2a6cd01284d634dec07963b54418a73ecf80a09f9ef04',
                'ggplot2 physical bin classification or inverse mismatch')
        raw_edges = re.findall(r'^edges <- c\(([^)]*)\)$', code, re.M)
        require(len(raw_edges) == 1 and numbers(raw_edges[0]) == numbers(vectors[0])
                and code.splitlines().count('edges <- studio_transform$transform(edges)') == 1
                and code.splitlines().count('edges <- (edges - min(edges)) / diff(range(edges))') == 1
                and code.splitlines().count('positions <- c(0, (head(edges, -1) + tail(edges, -1)) / 2, 1)') == 1,
                'ggplot2 bin palette positions mismatch')
    params = ', labels = function(x) paste0(studio_labels(x), "°")' if kind == 'cyclic' else ''
    if not stable:
        params += ', transform = "log10"'
    if not continuous:
        params += ', values = positions, nice.breaks = FALSE, right = FALSE, show.limits = TRUE'
    if stable:
        params += ', transform = studio_transform'
    if kind != 'cyclic':
        params += ', labels = studio_labels'
    params += ', rescaler = studio_rescale'
    lines = re.findall(r'^(colour|fill)_scale <- scale_\1_(\w+)\(colours = palette, '
                       r'limits = c\(([^)]*)\), breaks = c\(([^)]*)\)(.*)\)$', code, re.M)
    require(sorted(line[0] for line in lines) == ['colour', 'fill'], 'Missing or repeated ggplot2 scales')
    expected_breaks = ticks if continuous else numbers(vectors[0])[1:-1]
    for _, name, limits, raw, suffix in lines:
        require(name == ('gradientn' if continuous else 'stepsn') and numbers(limits) == [low, high]
                and numbers(raw) == expected_breaks and suffix == params,
                'ggplot2 physical limits, breaks or channel parameters mismatch')


def check_ggplot_scale(code, palette, ticks, version):
    scale, kind = palette['scale'], palette['kind']
    low, high = scale['min'], scale['max']
    logarithmic = scale['scale'] == 'log'
    style = 'gradientn' if scale['continuous'] else 'stepsn'

    def numbers(raw):
        return scale_numbers(json.loads('[' + raw + ']'))

    if kind == 'cyclic':
        if version >= (3, 5):
            lines = code.splitlines()
            start = lines.index('wrap_phase <- function(v) {')
            end = lines.index('}', start)
            function = lines[start:end + 1]
            require('  wrap_one <- function(value) {' in function
                    and '    if (value >= lower && value < upper) return(value)' in function
                    and '    period <- signed_subtract(upper_integer, lower_integer)$digits' in function
                    and '    part <- remainder(offset$digits, period)' in function
                    and '  if (length(indices) > 0L) result[indices] <- vapply(v[indices], wrap_one, numeric(1L))' in function
                    and '  result' in function, 'ggplot2 exact phase arithmetic missing')
            parsed = re.findall(r'(?m)^  (lower|upper) <- ([^\n]+)$', '\n'.join(function))
            require([name for name, _ in parsed] == ['lower', 'upper']
                    and [Decimal(value) for _, value in parsed] == [Decimal(str(low)), Decimal(str(high))],
                    'ggplot2 phase limits mismatch')
            template = re.sub(r'^  (?:lower|upper) <- .*\n', '', '\n'.join(function), flags=re.M)
            require(sha256(template.encode('utf-8')).hexdigest()
                    == '020e7e5d5b084b98e4cd43fb000f908b18a7e70ed76c84f67813c6ed81e08d9c',
                    'ggplot2 phase wrapping structure mismatch')
        else:
            pattern = r'^wrap_phase <- function\(v\) \(v - \(([^)]+)\)\) %% (\S+) \+ \(([^)]+)\)'
            wraps = re.findall(pattern + '$', code, re.M)
            require(len(wraps) == 1 and list(map(float, wraps[0])) == [low, high - low, low],
                    'ggplot2 phase period or origin mismatch')
    if version >= (3, 7):
        check_ggplot_current(code, palette, ticks, version)
        return
    params_expected = ', transform = "log10"' if logarithmic else ''
    if kind == 'cyclic' and version >= (3, 5):
        params_expected += ', labels = function(x) paste0(studio_labels(x), "°")' if version >= (3, 6) else ', labels = function(x) paste0(x, "°")'
    if not scale['continuous']:
        params_expected += ', values = positions, nice.breaks = FALSE, right = FALSE, show.limits = TRUE'
    elif kind == 'diverging':
        params_expected += ', values = positions'
        if version >= (3, 6):
            values = re.findall(r'^center_position <- (\S+)$', code, re.M)
            center = (scale['center'] - low) / (high - low)
            require(len(values) == 1 and float(values[0]) == center
                    and 'positions <- c(seq(0, center_position, length.out = 129), seq(center_position, 1, length.out = 129)[-1])'
                    in code.splitlines(), 'ggplot2 diverging center or mapping mismatch')
            positions = [center * index / 128 if index <= 128 else center + (1 - center) * (index - 128) / 128
                         for index in range(257)]
            require(all(first < second for first, second in zip(positions, positions[1:])),
                    'ggplot2 diverging sample positions coincide')
        else:
            values = re.findall(r'^values <- c\(seq\(([^,]+), ([^,]+), length.out = 129\), '
                                r'seq\(([^,]+), ([^,]+), length.out = 129\)\[-1\]\)$', code, re.M)
            require(len(values) == 1 and list(map(float, values[0])) == [low, scale['center'], scale['center'], high]
                    and 'positions <- (values - min(values)) / diff(range(values))' in code.splitlines(),
                    'ggplot2 diverging center or mapping mismatch')
    if version >= (3, 6):
        if not logarithmic:
            params_expected += ', transform = studio_transform'
            transformed = re.findall(r'^  transform = function\(x\) \(x - \(([^)]+)\)\) / (\S+),$', code, re.M)
            inverted = re.findall(r'^  inverse = function\(x\) \(([^)]+)\) \+ x \* (\S+)\)$', code, re.M)
            require(code.splitlines().count('studio_transform <- scales::new_transform("studio",') == 1
                    and len(transformed) == len(inverted) == 1
                    and list(map(float, transformed[0])) == [low, high - low]
                    and list(map(float, inverted[0])) == [low, high - low],
                    'ggplot2 physical transform or inverse mismatch')
        if kind != 'cyclic':
            params_expected += ', labels = studio_labels'
        params_expected += ', rescaler = studio_rescale'
        require(code.splitlines().count('studio_rescale <- function(x, to = c(0, 1), from = range(x, na.rm = TRUE)) {') == 1
                and 'studio_rescale <- function(x, to = c(0, 1), from = range(x, na.rm = TRUE)) {\n'
                '  to[1] + (x - from[1]) / diff(from) * diff(to)\n}' in code,
                'ggplot2 stable rescaling missing')
        formatter = ('studio_labels <- function(values) {\n'
                     '  vapply(values, function(value) {\n'
                     '    if (!is.finite(value)) return(as.character(value))\n'
                     '    for (digits in seq_len(17L)) {\n'
                     '      label <- sprintf(paste0("%.", digits, "g"), value)\n'
                     '      if (as.numeric(label) == value) return(label)\n'
                     '    }\n'
                     '    sprintf("%.17g", value)\n'
                     '  }, character(1L))\n'
                     '}')
        require(code.splitlines().count('studio_labels <- function(values) {') == 1 and formatter in code,
                'ggplot2 physical tick formatting missing')
    lines = re.findall(r'^(colour|fill)_scale <- scale_\1_(\w+)\(colours = palette, '
                       r'limits = c\(([^)]*)\), breaks = c\(([^)]*)\)(.*)\)$', code, re.M)
    require(sorted(line[0] for line in lines) == ['colour', 'fill'], 'Missing or repeated ggplot2 scales')
    breaks = numbers(lines[0][3])
    for _, name, limits, raw, params in lines:
        require(name == style and numbers(limits) == [low, high] and numbers(raw) == breaks
                and params == params_expected, 'ggplot2 limits, breaks or interval parameters mismatch')
    if scale['continuous']:
        require(breaks == ticks, 'ggplot2 ticks differ from SVG legend')
        return

    edges = [low, *breaks, high]
    raw_edges = re.findall(r'^edges <- c\(([^)]*)\)$', code, re.M)
    require(len(raw_edges) == 1 and numbers(raw_edges[0]) == edges
            and code.splitlines().count('edges <- log10(edges)') == int(logarithmic)
            and 'edges <- (edges - min(edges)) / diff(range(edges))' in code.splitlines()
            and 'positions <- c(0, (head(edges, -1) + tail(edges, -1)) / 2, 1)' in code.splitlines(),
            'ggplot2 edges or midpoints differ from breaks')
    check_edges(edges, palette, version, 'ggplot2')


def check_matlab_scale(code, palette, ticks, version):
    kind, scale = palette['kind'], palette['scale']
    low, high, center = scale['min'], scale['max'], scale['center']
    current = version >= (3, 4)
    asymmetric = kind == 'diverging' and center - low != high - center
    close_log = version >= (3, 7) and scale['scale'] == 'log' and high - low <= low
    magnitude = max(abs(low), abs(high))
    sample_count = 257 if scale['continuous'] else len(palette['colors'])
    normalized_linear = version >= (3, 9) and scale['scale'] == 'linear' and (high - low <= magnitude * math.sqrt(float.fromhex('0x1p-52')) or high - low <= sample_count / float.fromhex('0x1.fffffffffffffp+1023'))
    mapped = current and (asymmetric or not scale['continuous'] or close_log or normalized_linear)
    statements = code.splitlines()

    def vector(pattern, what):
        entries = re.findall(pattern, code, re.M)
        require(len(entries) == 1, f'Missing or repeated MATLAB {what}')
        return list(map(float, entries[0].split()))

    if kind == 'cyclic':
        arg = r'double\(v\)' if current else 'v'
        expression = r'mod\(' + arg + r' - \(([^)]+)\), (\S+)\) \+ \(([^)]+)\)'
        if version >= (3, 5):
            wrap = re.findall(r'^wrapPhase = @\(v\) arrayfun\(@\(value\) wrapPhaseValue\(value, \'([^\']+)\', \'([^\']+)\'\), double\(v\)\);$', code, re.M)
            helper = re.findall(r'^function result = wrapPhaseValue\(value, lowerText, upperText\)\n(.*?)\nend\Z', code, re.M | re.S)
            expected = '''lowerValue = str2double(lowerText);
upperValue = str2double(upperText);
if ~isfinite(value) || (value >= lowerValue && value < upperValue)
    result = value;
    return;
end
lower = javaObject('java.math.BigDecimal', lowerText);
upper = javaObject('java.math.BigDecimal', upperText);
period = upper.subtract(lower);
for digits = 1:17
    candidate = sprintf(['%.' num2str(digits) 'g'], value);
    if str2double(candidate) == value
        break;
    end
end
input = javaObject('java.math.BigDecimal', candidate);
phase = input.subtract(lower).remainder(period);
if phase.signum() < 0
    phase = phase.add(period);
end
wrapped = lower.add(phase).doubleValue();
result = wrapped;
if wrapped >= upperValue
    result = lowerValue;
end'''
            require(len(wrap) == 1 and [Decimal(value) for value in wrap[0]] == [Decimal(str(low)), Decimal(str(high))]
                    and helper == [expected],
                    'MATLAB exact phase arithmetic missing')
        else:
            wraps = re.findall(r'^wrapPhase = @\(v\) ' + expression + r';$', code, re.M)
            require(len(wraps) == 1 and list(map(float, wraps[0])) == [low, high - low, low],
                    'MATLAB phase period or origin mismatch')
        if current and not mapped:
            require('imagesc(wrapPhase(data));' in statements, 'Missing MATLAB phase mapping')

    limits = vector(r'^clim\(\[([^]]+)\]\);$', 'limits')
    positions = vector(r'^cb\.Ticks = \[([^]]+)\];$', 'ticks')
    mode = 'linear' if mapped else scale['scale']
    require(limits == ([0, 1] if mapped else [low, high]) and f"set(gca, 'ColorScale', '{mode}');" in statements,
            'MATLAB limits or scale mismatch')
    if mapped or version >= (3, 5):
        labels = re.findall(r"^cb\.TickLabels = \{('[^']+'(?: '[^']+')*)\};$", code, re.M)
        require(len(labels) == 1 and tick_labels(labels[0][1:-1].split("' '"), kind, version) == ticks,
                'MATLAB physical tick labels mismatch')
    if mapped:
        expected = [scale_position(tick, kind, scale) for tick in ticks]
        # Allow for different log implementations, but do not merge adjacent ticks.
        require(len(positions) == len(expected) and all(a < b for a, b in zip(positions, positions[1:]))
                and all(0 <= value <= 1 and (value == ref or (scale['scale'] == 'log' and 0 < ref < 1
                        and math.isclose(value, ref, rel_tol=0, abs_tol=2e-12)))
                        for value, ref in zip(positions, expected)), 'MATLAB transformed tick position mismatch')
        require('imagesc(studioMap(data));' in statements, 'Missing MATLAB data mapping')
        if scale['continuous'] and close_log:
            mappings = re.findall(r'^studioMap = @\(v\) studioLogMap\(double\(v\), ([^,]+), ([^)]+)\);$', code, re.M)
            helpers = re.findall(r'^function result = studioLogMap.*\Z', code, re.M | re.S)
            require(len(mappings) == len(helpers) == 1 and list(map(float, mappings[0])) == [low, high]
                    and sha256(helpers[0].encode('utf-8')).hexdigest()
                    == '7304d9055a03b770171995634deb96e5f26decdb97264b20f21b79b5e3e7c0e0',
                    'MATLAB stable log mapping or nonfinite handling mismatch')
        elif scale['continuous'] and kind == 'diverging':
            knots = vector(r"^studioMap = @\(v\) interp1\(\[([^]]+)\], \[0 0\.5 1\], double\(v\), 'linear', 'extrap'\);$",
                           'diverging mapping')
            require(knots == [low, center, high], 'MATLAB diverging center mismatch')
        elif scale['continuous']:
            arg = r'wrapPhase\(v\)' if kind == 'cyclic' else r'double\(v\)'
            mappings = re.findall(r'^studioMap = @\(v\) \(' + arg + r' - \(([^)]+)\)\) ./ (\S+);$', code, re.M)
            require(normalized_linear and len(mappings) == 1 and list(map(float, mappings[0])) == [low, high - low],
                    'MATLAB normalized linear mapping mismatch')
        else:
            edges = vector(r'^edges = \[([^]]+)\];$', 'edges')
            check_edges(edges, palette, version, 'MATLAB')
            arg = 'wrapPhase(v)' if kind == 'cyclic' else 'double(v)'
            require(f'studioMap = @(v) (discretize({arg}, [-Inf edges(2:end-1) Inf]) - 0.5) ./ size(palette, 1);'
                    in statements, 'MATLAB bin mapping mismatch')
    else:
        require(positions == ticks, 'MATLAB ticks mismatch')
        if asymmetric:
            # 3.3 and earlier resample the palette on a 1025-point grid in physical units.
            grid = re.findall(r'^x = linspace\(([^,]+), ([^,]+), 1025\);$', code, re.M)
            knots = vector(r'^t = interp1\(\[([^]]+)\], \[0 0\.5 1\], x\);$', 'diverging mapping')
            sample = ("palette = interp1(linspace(0, 1, size(palette, 1)), palette, t(:), 'linear');"
                      if scale['continuous'] else 'palette = palette(min(size(palette, 1), 1 + floor(t * size(palette, 1))), :);')
            require(len(grid) == 1 and list(map(float, grid[0])) == [low, high] and sample in statements
                    and knots == [low, center, high], 'MATLAB diverging center or mapping mismatch')


def check_software(files, palette, samples, version):
    grouped = palette['kind'] == 'qualitative'
    if not grouped:
        ticks = tick_labels([n.text for n in svg_root(files, 'legend.svg').iter(SVG + 'text')], palette['kind'], version)
    if 'studio_origin.pal' in files:
        colors = palette['colors']
        require(files['studio_origin.pal'].splitlines() == ['JASC-PAL', '0100', str(len(colors)), *rgb_rows(colors)],
                'Origin palette mismatch')
    if 'studio_matplotlib.py' in files:
        check_matplotlib(files['studio_matplotlib.py'], palette, samples, version, [] if grouped else ticks)
    if 'studio_ggplot2.R' in files:
        code = files['studio_ggplot2.R']
        expected = samples if grouped or palette['scale']['continuous'] else [samples[0], *samples, samples[-1]]
        match = re.search(r'^palette <- (?:setNames\()?c\(([^)]*)\)', code, re.M)
        require(match and json.loads('[' + match[1] + ']') == expected and 'scale_colour_' in code
                and 'scale_fill_' in code, 'ggplot2 palette mismatch')
        if grouped:
            names = re.search(r'^groups <- make.unique\(c\((.*?)\)\)$', code, re.M | re.S)
            require(names and json.loads('[' + names[1] + ']') == [g['name'] for g in palette['groups']]
                    and code.count('values = palette, limits = groups)') == 2, 'ggplot2 groups mismatch')
        else:
            check_ggplot_scale(code, palette, ticks, version)
    matlab = 'studio_colororder.m' if grouped else 'studio_colormap.m'
    if matlab in files:
        code = files[matlab]
        match = re.search(r'(?:colororder\(|palette = )\[([^]]*)\] / 255', code)
        require(match and [row.strip() for row in match[1].split(';')] == rgb_rows(samples)
                and (grouped or 'colormap(gca, palette)' in code), 'MATLAB palette mismatch')
        if not grouped:
            check_matlab_scale(code, palette, ticks, version)


def verify(data, markers):
    require(len(data) <= MAX_ARCHIVE_BYTES, 'ZIP exceeds 32 MiB limit')
    manifest, files = read_archive(data, markers)
    palette = json.loads(files['palette.json'], object_pairs_hook=unique_object)
    colors, kind = palette['colors'], palette['kind']
    minimum = 3 if kind in ('diverging', 'cyclic') else 2
    require(isinstance(colors, list) and minimum <= len(colors) <= 12 and all(HEX.fullmatch(color) for color in colors),
            'Invalid sRGB palette')
    for key in ('name', 'kind', 'chartKind', 'colors', 'schemaVersion', 'algorithmVersion',
                'groups' if kind == 'qualitative' else 'scale'):
        require(manifest[key] == palette[key], f'Manifest and palette differ on {key}')
    require('origin' not in palette and 'sourceOrigin' not in palette and palette['adjustmentBase'] == colors
            and all(value == 0 for value in palette['adjustments'].values()), 'Unexpected editing history')
    require(manifest.get('provenance') == palette.get('provenance') and palette['source'] in files['palette-sources.txt'],
            'Inconsistent source metadata')
    require(len(palette['groups']) == len(colors), 'Group count mismatch')
    if kind != 'qualitative':
        scale = palette['scale']
        for key in ('min', 'max', 'center'):
            scale[key] = scale_number(scale[key])
        scale['ticks'] = scale_numbers(scale['ticks'])
    version = tuple(map(int, manifest['version'].split('.')[:2]))
    labels = check_table(files, palette, version)
    samples = check_svg(files, palette, labels, version)
    check_figures(files, manifest, palette, samples)
    check_software(files, palette, samples, version)
    return {'crc': 'ok', 'payloads': len(manifest['files']), 'payloadBytes': sum(item['bytes'] for item in manifest['files']),
            'sha256Verified': len(manifest['files']), 'kind': kind, 'colors': len(colors), 'software': manifest['software'],
            'source': manifest['source'], 'previewMode': manifest['previewMode'],
            'figures': [figure['path'] for figure in manifest['figures']], 'forbiddenMarkersChecked': len(markers)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('zip', type=Path, help='Downloaded paper package (.zip; maximum 32 MiB)')
    parser.add_argument('--forbid', action='append', default=[], metavar='TEXT',
                        help='Fail on a literal UTF-8 marker in the package. Repeat to check more markers.')
    args = parser.parse_args()
    result = {'ok': False}
    try:
        require(args.zip.stat().st_size <= MAX_ARCHIVE_BYTES, 'ZIP exceeds 32 MiB limit')
        with args.zip.open('rb') as source:
            data = source.read(MAX_ARCHIVE_BYTES + 1)
        require(len(data) <= MAX_ARCHIVE_BYTES, 'ZIP exceeds 32 MiB limit')
        result.update(zipSha256=sha256(data).hexdigest(), zipBytes=len(data))
        result.update(verify(data, args.forbid), ok=True)
    except InvalidPackage as error:
        result['error'] = str(error)
    except (BadZipFile, EOFError, zlib.error, RuntimeError):
        result['error'] = 'Invalid ZIP or CRC check failed'
    except OSError:
        result['error'] = 'Unable to read ZIP'
    except (ValueError, TypeError, LookupError, AttributeError, ArithmeticError, SyntaxError, csv.Error, ET.ParseError):
        result['error'] = 'Invalid package metadata or payload format'
    print(json.dumps(result, separators=(',', ':')))
    return 0 if result['ok'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
