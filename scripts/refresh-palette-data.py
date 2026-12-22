"""The application reads the bundled data offline. Use this script only for maintenance.

Python 3.10+, Matplotlib 3.10.9 and installed npm dependencies are required.
Only wheel data and notices are read. No downloaded package is imported or installed.
"""

import ast
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from importlib.metadata import distribution
from io import BytesIO
import json
from pathlib import Path
from urllib.request import urlopen
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
MAX_WHEEL_BYTES = 64 * 1024 * 1024
WHEELS = {
    'cmcrameri': ('02/77/5b99f4c5c09bf70c5a5b187c99b847843014382c6eca1b1bbe7a174a22ef/cmcrameri-2.0.2-py3-none-any.whl',
                  '8b066c1292e31e77e9e67e937674f87d90f78f809e0acf8b1402b991f42cbb79'),
    'tol_colors': ('b6/71/113f6baf45953f214f7de1a3cc1494fb0289641a93adc42ba78eaec5c513/tol_colors-2.2.0-py3-none-any.whl',
                   'f9a13efbbdc9469ee73a4b497c2e7b2acd7e36ad78cfa5a227c1589826ae74f5'),
    'seaborn': ('83/11/00d3c3dfc25ad54e731d91449895a79e4bf2384dc3ac01809010ba88f6d5/seaborn-0.13.2-py3-none-any.whl',
                '636f8336facf092165e27924f223d3c62ca560b1f2bb5dff7ab7fad265361987'),
}


def download(package):
    filename, checksum = WHEELS[package]
    with urlopen('https://files.pythonhosted.org/packages/' + filename, timeout=30) as response:
        data = response.read(MAX_WHEEL_BYTES + 1)
    if len(data) > MAX_WHEEL_BYTES:
        raise ValueError(f'{package} wheel exceeds 64 MiB limit')
    if sha256(data).hexdigest() != checksum:
        raise ValueError(f'{package} wheel differs from pinned checksum')
    return ZipFile(BytesIO(data))


def packed_rgb(samples):
    return ''.join(f'{round(255 * channel):02X}' for row in samples for channel in row[:3])


def refresh():
    mpl = distribution('matplotlib')
    if mpl.version != '3.10.9':
        raise ValueError('Use matplotlib 3.10.9 to match the source record')
    d3 = ROOT / 'node_modules/d3-scale-chromatic'
    if json.loads((d3 / 'package.json').read_text('utf8'))['version'] != '3.1.1':
        raise ValueError('Use the d3-scale-chromatic version in package-lock.json')
    from matplotlib import colormaps
    with ThreadPoolExecutor(max_workers=3) as pool:
        crameri, tol, seaborn = pool.map(download, WHEELS)
    maps = {}
    for name in ('coolwarm', 'twilight', 'tab20'):
        cmap = colormaps[name]
        maps[name] = packed_rgb(cmap(range(cmap.N)))
    for name in ('batlow', 'lajolla', 'vik', 'roma', 'broc', 'romaO', 'brocO', 'batlowO'):
        source = crameri.read(f'cmcrameri/cmaps/{name}.txt').decode().splitlines()
        maps[name] = packed_rgb([list(map(float, line.split())) for line in source])
    groups = json.loads(tol.read('tol_colors/colors.json'))['colorsets']
    for name in ('bright', 'vibrant', 'muted', 'light', 'high_contrast'):
        maps['tol_' + name] = ''.join(color[1:] for color in groups[name].values())
    palettes = ast.parse(seaborn.read('seaborn/palettes.py'))
    header = next(node.value for node in palettes.body if isinstance(node, ast.Assign)
                  and getattr(node.targets[0], 'id', '') == 'SEABORN_PALETTES')
    for item in header.keywords:
        if item.arg in ('deep', 'muted', 'colorblind', 'pastel', 'dark'):
            maps['seaborn_' + item.arg] = ''.join(color[1:] for color in ast.literal_eval(item.value))
    notices = [
        'Scientific Palette Studio · 科研配色器色库来源与许可 · 色库数据版本 2.0\n'
        'RYP · 2026-12-13\n\n'
        '本地原创色板由项目设计，适用于科研图形的分组、强调、填充和数值映射。'
        '学科标签与使用建议由项目编写，不代表期刊或第三方认证。\n'
        '原始数据版本、署名与变动如下。离散色表按原序截取。色图取样量化为 8 位 sRGB，'
        '周期色图在一圈内均匀采样，显示终点回到起点。编辑后的结果由用户参数生成。\n\n'
        'Okabe–Ito · Color Universal Design, https://jfly.uni-koeln.de/color/\n'
        'Masataka Okabe and Kei Ito. Eight-color table. No separate data license stated on the source page.\n\n'
        'D3 · d3-scale-chromatic 3.1.1, https://d3js.org/d3-scale-chromatic/\n'
        'ColorBrewer 2.0, https://colorbrewer2.org/ · Tableau 10 · Cubehelix (D. A. Green)\n'
        'viridis / plasma / inferno / magma (Matplotlib) · cividis (Nuñez, Anderton & Renslow) via D3.\n'
        'Colors are sampled using the D3 implementations.\n',
        (d3 / 'LICENSE').read_text('utf8').strip(),
        'Matplotlib 3.10.9, https://matplotlib.org/stable/users/explain/colors/colormaps.html\n'
        'coolwarm (Kenneth Moreland) and twilight. Extracted full lookup tables at native '
        'resolution, rounded sRGB to 8-bit values, and wrapped cyclic endpoints.\n'
        'Tableau 20 · tab20 (Matplotlib Development Team, lib/matplotlib/_cm.py, _tab20_data). '
        'All 20 original colors are bundled. The editor offers the first 2 to 12 in source order. '
        'The cited license applies to this Matplotlib distribution. No separate Tableau license is asserted.\n'
        'https://github.com/matplotlib/matplotlib/blob/v3.10.9/lib/matplotlib/_cm.py#L1299-L1320',
        mpl.read_text('LICENSE').split('License agreement for matplotlib versions prior')[0].strip(),
        'Paul Tol · tol_colors/colors.json · colorsets.high_contrast (black, blue, red, yellow, white). '
        'The complete set of five is included in source order.\n'
        'Seaborn · seaborn/palettes.py · SEABORN_PALETTES["dark"] (10 colors, original order).',
    ]
    for name, data in zip(WHEELS, (crameri, tol, seaborn)):
        license_file = next(path for path in data.namelist() if 'LICENSE' in path)
        notices.extend([f'{WHEELS[name][0].split("/")[-1]} · https://pypi.org/project/{name}/\n'
                        f'SHA-256 {WHEELS[name][1]}', data.read(license_file).decode().strip()])
    (ROOT / 'src/palette-data.json').write_text(json.dumps(maps, indent=2) + '\n', encoding='utf8')
    public = ROOT / 'public'
    public.mkdir(exist_ok=True)
    (public / 'palette-sources.txt').write_text('\n\n'.join(notices) + '\n', encoding='utf8')
    print({name: len(table) // 6 for name, table in maps.items()})


if __name__ == '__main__':
    refresh()
