import { afterEach, describe, expect, it, vi } from 'vitest';
import { optimizeAsync } from '../src/optimize-async';
import type { EngineInput } from '../src/studio-engine';

const fixedInput = (): EngineInput => ({
  kind: 'qualitative', colors: ['#123456', '#ABCDEF'], locks: [true, true], anchorIndex: 0,
  background: '#FFFFFF', chartKind: 'line',
});

afterEach(() => vi.unstubAllGlobals());

describe('asynchronous optimizer request ownership', () => {
  it.each(['missing', 'startup failure'] as const)('keeps the original request when the worker is %s', async reason => {
    vi.stubGlobal('Worker', reason === 'missing' ? undefined : class {
      constructor() { throw new Error('synthetic worker startup failure'); }
    });
    const input = fixedInput();
    const result = optimizeAsync(input, 'paper');
    (input.colors as string[])[0] = '#FF0000';
    expect((await result).colors).toEqual(['#123456', '#ABCDEF']);
  });

  it('rejects cancellation during local module loading even when every color is locked', async () => {
    vi.stubGlobal('Worker', undefined);
    const controller = new AbortController();
    const result = optimizeAsync(fixedInput(), 'paper', controller.signal);
    controller.abort();
    await expect(result).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('honors cancellation raised while the worker starts instead of posting a stale request', async () => {
    const controller = new AbortController();
    const post = vi.fn();
    const terminate = vi.fn();
    vi.stubGlobal('Worker', class {
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror = null;
      onmessageerror = null;
      constructor() { controller.abort(); }
      terminate = terminate;
      postMessage = () => {
        post();
        queueMicrotask(() => this.onmessage?.({ data: { colors: ['#FF0000', '#ABCDEF'], applied: true } } as MessageEvent));
      };
    });
    await expect(optimizeAsync(fixedInput(), 'paper', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(post).not.toHaveBeenCalled();
    expect(terminate).toHaveBeenCalledOnce();
  });

  it.each(['error', 'messageerror', 'post failure'] as const)('uses the same snapshot for a %s fallback', async failure => {
    let started: { onerror: ((event: ErrorEvent) => void) | null; onmessageerror: (() => void) | null };
    vi.stubGlobal('Worker', class {
      onmessage = null;
      onerror: ((event: ErrorEvent) => void) | null = null;
      onmessageerror: (() => void) | null = null;
      constructor() { started = this; }
      terminate() {}
      postMessage() { if (failure === 'post failure') throw new Error('synthetic post failure'); }
    });
    const input = fixedInput();
    const result = optimizeAsync(input, 'paper');
    (input.colors as string[])[0] = '#FF0000';
    if (failure === 'error') started!.onerror?.({ preventDefault() {} } as ErrorEvent);
    if (failure === 'messageerror') started!.onmessageerror?.();
    expect((await result).colors).toEqual(['#123456', '#ABCDEF']);
  });
});
