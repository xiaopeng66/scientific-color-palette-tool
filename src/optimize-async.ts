import OptimizerWorker from './palette-optimizer.worker.ts?worker';
import type { EngineInput } from './studio-engine';
import type { OptimizationResult, OptimizeGoal } from './palette-optimizer';
export type { OptimizationResult, OptimizeGoal } from './palette-optimizer';

/** One worker per request: cancellation frees the complete search and its colour cache. */
export function optimizeAsync(input: EngineInput, goal: OptimizeGoal, signal?: AbortSignal): Promise<OptimizationResult> {
  const aborted = () => new DOMException('已取消本次配色检验。', 'AbortError');
  if (signal?.aborted) return Promise.reject(aborted());
  const request = structuredClone(input);
  const local = () => import('./palette-optimizer').then(async module => {
    if (signal?.aborted) throw aborted();
    const result = await module.optimizePalette(request, goal, signal);
    if (signal?.aborted) throw aborted();
    return result;
  });
  if (typeof Worker === 'undefined') return local();
  let worker: Worker;
  try {
    worker = new OptimizerWorker();
  } catch {
    return local();
  }
  return new Promise((resolve, reject) => {
    let active = true;
    const dispose = () => {
      if (!active) return false;
      active = false;
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      worker.terminate();
      signal?.removeEventListener('abort', abort);
      return true;
    };
    const abort = () => { if (dispose()) reject(aborted()); };
    signal?.addEventListener('abort', abort, { once: true });
    worker.onmessage = ({ data }: MessageEvent<OptimizationResult | null>) => { if (dispose()) resolve(data ?? local()); };
    worker.onerror = event => { event.preventDefault(); if (dispose()) resolve(local()); };
    worker.onmessageerror = () => { if (dispose()) resolve(local()); };
    if (signal?.aborted) abort();
    else try { worker.postMessage({ input: request, goal }); }
    catch { if (dispose()) resolve(local()); }
  });
}
