import type { Plugin } from 'vite';

function readText(source: string | Uint8Array): string {
  return typeof source === 'string' ? source : new TextDecoder().decode(source);
}

function assetName(reference: string): string {
  return decodeURIComponent(reference.split(/[?#]/, 1)[0]).replace(/^\.\//, '').replace(/^\/+/, '');
}

export function inlineSingleFile(): Plugin {
  return {
    name: 'inline-single-file',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const htmlFile = bundle['index.html'];
        if (!htmlFile || htmlFile.type !== 'asset') throw new Error('单文件构建缺少 index.html。');

        let html = readText(htmlFile.source);
        const scriptPattern = /<script\b(?=[^>]*\btype="module")(?=[^>]*\bsrc="([^"]+)")[^>]*>\s*<\/script>/gi;
        const externalScripts = [...html.matchAll(scriptPattern)];
        const scriptReferences = [...new Set(externalScripts.map(match => assetName(match[1])))];
        const scriptFile = scriptReferences.length === 1 ? bundle[scriptReferences[0]] : undefined;
        if (!scriptFile || scriptFile.type !== 'chunk' || !scriptFile.isEntry) throw new Error('单文件构建未能定位入口脚本。');
        if (scriptFile.imports.length || scriptFile.dynamicImports.length) throw new Error('单文件构建仍依赖外部代码分块。');
        if (/__VITE_(?:PRELOAD|ASSET|PUBLIC_ASSET)__/.test(scriptFile.code)) throw new Error('单文件构建仍有未完成的资源替换。');
        const inlinedFiles = new Set([htmlFile.fileName, scriptFile.fileName]);

        html = html.replace(/<link\b(?=[^>]*\brel="stylesheet")[^>]*>/gi, tag => {
          const reference = tag.match(/\bhref="([^"]+)"/i)?.[1];
          const stylesheetFile = reference ? bundle[assetName(reference)] : undefined;
          if (!stylesheetFile || stylesheetFile.type !== 'asset') throw new Error('单文件构建未能定位样式表。');
          const stylesheet = readText(stylesheetFile.source).replace(/<\/style/gi, '<\\/style');
          inlinedFiles.add(stylesheetFile.fileName);
          return `<style>${stylesheet}</style>`;
        });
        html = html.replace(/<link\b(?=[^>]*\brel="modulepreload")[^>]*>/gi, '');
        const remainingHtml = html.replace(scriptPattern, '');
        if (/<script\b[^>]*\bsrc=|<link\b[^>]*\brel="stylesheet"/i.test(remainingHtml)) {
          throw new Error('单文件构建仍含外部脚本或样式表。');
        }
        const remainingFiles = Object.keys(bundle).filter(fileName => !inlinedFiles.has(fileName));
        if (remainingFiles.length) throw new Error(`单文件构建仍包含未内嵌资源：${remainingFiles.join(' ')}`);

        const inlineScript = `<script type="module">${scriptFile.code.replace(/<\/script/gi, '<\\/script')}</script>`;
        let inlined = false;
        htmlFile.source = html.replace(scriptPattern, () => {
          if (inlined) return '';
          inlined = true;
          return inlineScript;
        });
        for (const fileName of Object.keys(bundle)) {
          if (fileName !== htmlFile.fileName) delete bundle[fileName];
        }
      },
    },
  };
}
