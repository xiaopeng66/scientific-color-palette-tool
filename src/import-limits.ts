type ImportKind = 'palette' | 'library';

export class ImportEncodingError extends TypeError {
  constructor() {
    super('文件不是有效的 UTF-8 文本，请检查编码后重试。');
    this.name = 'ImportEncodingError';
  }
}

const limits = {
  palette: { bytes: 1024 * 1024, message: '配色内容超过 1 MiB，请缩小文件或仅保留需要的方案。' },
  library: { bytes: 8 * 1024 * 1024, message: '配色库备份超过 8 MiB，请拆分备份后再导入。' },
};

export function validateImportText(text: string, kind: ImportKind) {
  const { bytes, message } = limits[kind];
  if (text.length > bytes || new TextEncoder().encode(text).byteLength > bytes) throw new RangeError(message);
}

export async function readImportFile(file: File, kind: ImportKind) {
  if (file.size > limits[kind].bytes) throw new RangeError(limits[kind].message);
  const bytes = await file.arrayBuffer();
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new ImportEncodingError();
  }
  validateImportText(text, kind);
  return text;
}
