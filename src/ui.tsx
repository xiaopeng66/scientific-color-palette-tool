import { useEffect, useRef, type ReactNode } from 'react';
import { Icon } from './Icon';

export function MiniStrip({ colors }: { colors: readonly string[] }) {
  return <span className="mini-strip" aria-hidden="true">{colors.map((background, i) => <i key={i} style={{ background }} />)}</span>;
}

export function Modal({ title, close, size = '', canClose = true, notice, children }: { title: string; close: () => void; size?: string; canClose?: boolean; notice?: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = ref.current!;
    const opener = document.activeElement;
    node.showModal?.();
    return () => {
      node.close?.();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  function requestClose() { if (canClose) close(); }
  return <dialog className={`modal ${size}`} aria-label={title} ref={ref} onCancel={e => { if (!canClose) e.preventDefault(); else close(); }}
    onClick={e => { if (e.target === ref.current) requestClose(); }}>
    <div className="modal-inner"><header><h2>{title}</h2><button aria-label="关闭" disabled={!canClose} onClick={requestClose}><Icon name="close"/></button>
      {notice && <p className="dialog-feedback" role="status">{notice}</p>}
    </header>
    <div className="modal-body">{children}</div></div>
  </dialog>;
}

export function download(blob: Blob, name: string) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = name.replace(/[\\/:*?"<>|]/g, '-');
  link.style.position = 'fixed';
  link.style.left = '-10000px';
  link.setAttribute('aria-hidden', 'true');
  document.body.append(link);
  try { link.click(); }
  finally {
    window.setTimeout(() => {
      link.remove();
      URL.revokeObjectURL(url);
    }, 30000);
  }
}
