"""Run positive XML equivalence and negative field-mapping checks on exported ZIPs."""

import argparse
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import runpy
import xml.etree.ElementTree as ET
from zipfile import ZipFile, ZIP_DEFLATED

MAX_ARCHIVE_BYTES = 32 * 1024 * 1024


def read_archive_bytes(path):
    if path.stat().st_size > MAX_ARCHIVE_BYTES:
        raise ValueError('ZIP exceeds 32 MiB limit')
    with path.open('rb') as source:
        data = source.read(MAX_ARCHIVE_BYTES + 1)
    if len(data) > MAX_ARCHIVE_BYTES:
        raise ValueError('ZIP exceeds 32 MiB limit')
    return data


def inspect(path, verify):
    data = read_archive_bytes(path)
    verify(data, [])
    with ZipFile(BytesIO(data)) as archive:
        original = {name: archive.read(name) for name in archive.namelist()}
    manifest = json.loads(original['manifest.json'])
    figure = manifest['figures'][0]['path']
    namespace = '{http://www.w3.org/2000/svg}'
    outcomes = {}
    positive = ('equivalent-xml', 'equivalent-ancestor-transforms', 'equivalent-field-matrix')
    variants = (*positive, 'swapped-colors', 'monochrome', 'missing-shape', 'translated-field',
                'translated-shape', 'translated-panel', 'translated-root', 'transformed-axes',
                'scaled-field', 'rotated-shape', 'singular-panel', 'nonfinite-matrix', 'malformed-transform',
                'css-transform', 'nested-viewport')
    for variant in variants:
        payloads = dict(original)
        root = ET.fromstring(payloads[figure])
        panel = next(node for node in root.iter() if node.get('data-panel'))
        shapes = [node for layer in panel if 'data-layer' not in layer.attrib for node in layer.iter()
                  if node.tag in (namespace + 'rect', namespace + 'path')]

        def color_key(node):
            return 'stroke' if node.get('fill') == 'none' else 'fill'

        if variant == 'equivalent-xml':
            for node in root.iter():
                attributes = list(node.attrib.items())
                node.attrib.clear()
                node.attrib.update(reversed(attributes))
            fields = [node for node in panel if 'data-layer' not in node.attrib]
            panel[:] = [*reversed(fields), *[node for node in panel if 'data-layer' in node.attrib]]
            for layer in fields:
                if layer.get('shape-rendering') == 'crispEdges':
                    layer[:] = reversed(list(layer))
        elif variant == 'equivalent-ancestor-transforms':
            outer = ET.Element(namespace + 'g', transform='translate(13 -9) rotate(23 5 9) scale(1.25 0.75) skewX(11) skewY(-7)')
            inner = ET.SubElement(outer, namespace + 'g', transform='skewY(7) skewX(-11) scale(0.8 1.3333333333333333) rotate(-23 5 9) translate(-13 9)')
            root.remove(panel)
            inner.append(panel)
            root.append(outer)
        elif variant == 'equivalent-field-matrix':
            fields = [node for node in panel if 'data-layer' not in node.attrib]
            outer = ET.Element(namespace + 'g', transform='matrix(1 0.1 0.2 1 5 -3)')
            inner = ET.SubElement(outer, namespace + 'g', transform='matrix(1.0204081632653061 -0.10204081632653061 -0.20408163265306123 1.0204081632653061 -5.714285714285714 3.5714285714285716)')
            for field in fields:
                panel.remove(field)
                inner.append(field)
            panel.insert(0, outer)
        elif variant == 'swapped-colors':
            first = shapes[0]
            other = next(node for node in shapes if node.get(color_key(node)) != first.get(color_key(first)))
            initial = first.get(color_key(first))
            first.set(color_key(first), other.get(color_key(other)))
            other.set(color_key(other), initial)
        elif variant == 'monochrome':
            color = shapes[0].get(color_key(shapes[0]))
            for node in shapes:
                node.set(color_key(node), color)
        elif variant == 'missing-shape':
            for parent in panel.iter():
                if shapes[0] in list(parent):
                    parent.remove(shapes[0])
                    break
        elif variant in ('translated-field', 'scaled-field', 'nonfinite-matrix', 'malformed-transform', 'css-transform', 'nested-viewport'):
            fields = [node for node in panel if 'data-layer' not in node.attrib]
            layer = ET.Element(namespace + ('svg' if variant == 'nested-viewport' else 'g'))
            if variant == 'nested-viewport':
                layer.set('viewBox', '0 0 1 1')
            elif variant == 'css-transform':
                layer.set('style', 'transform: translate(1000px, 0px)')
            else:
                layer.set('transform', {'translated-field': 'translate(1000 0)', 'scaled-field': 'scale(1.3)',
                          'nonfinite-matrix': 'matrix(1e309 0 0 1 0 0)', 'malformed-transform': 'translate(12) junk'}[variant])
            for field in fields:
                panel.remove(field)
                layer.append(field)
            panel.insert(0, layer)
        else:
            target, transform = {
                'translated-shape': (shapes[0], 'translate(1000 0)'),
                'translated-panel': (panel, 'translate(1000 0)'),
                'translated-root': (root, 'translate(1000 0)'),
                'transformed-axes': (panel.find("./*[@data-layer='axes']"), 'translate(9 0)'),
                'rotated-shape': (shapes[0], 'rotate(17)'),
                'singular-panel': (panel, 'scale(0)'),
            }[variant]
            target.set('transform', transform)
        payloads[figure] = ET.tostring(root, encoding='utf-8')
        for entry in manifest['files']:
            entry['bytes'] = len(payloads[entry['path']])
            entry['sha256'] = sha256(payloads[entry['path']]).hexdigest()
        payloads['manifest.json'] = json.dumps(manifest).encode()
        buffer = BytesIO()
        with ZipFile(buffer, 'w', compression=ZIP_DEFLATED) as archive:
            for name, content in payloads.items():
                archive.writestr(name, content)
        try:
            verify(buffer.getvalue(), [])
            outcomes[variant] = {'accepted': True}
        except Exception as error:
            outcomes[variant] = {'accepted': False, 'error': str(error)}
        if outcomes[variant]['accepted'] != (variant in positive):
            raise AssertionError(f'{path.name}: {variant}: {outcomes[variant]}')
    return {'file': path.name, 'sha256': sha256(data).hexdigest(), 'baseline': 'accepted', 'mutations': outcomes}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('zip', type=Path, nargs='+')
    parser.add_argument('--report', type=Path)
    args = parser.parse_args()
    validator_path = Path(__file__).with_name('verify-paper-package.py')
    verify = runpy.run_path(str(validator_path))['verify']
    result = {'author': 'RYP', 'validatorSha256': sha256(validator_path.read_bytes()).hexdigest(),
              'scriptSha256': sha256(Path(__file__).read_bytes()).hexdigest(),
              'packages': [inspect(path, verify) for path in args.zip], 'status': 'passed'}
    text = json.dumps(result, ensure_ascii=False, indent=2) + '\n'
    if args.report:
        args.report.write_text(text, encoding='utf-8')
    print(text)


if __name__ == '__main__':
    main()
