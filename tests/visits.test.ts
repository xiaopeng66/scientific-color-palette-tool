import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { disableVisits, scheduleVisit, visitsDisabled } from '../src/visits';

const path = '/scientific-color-palette-tool/';
const official = 'https://xiaopeng66.github.io';
const endpoint = 'https://welfare-hit.1847531284.workers.dev/palette';
const request = vi.fn<typeof fetch>();
const stored = new Map<string, string>();
const storage = {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => stored.set(key, value),
  removeItem: (key: string) => stored.delete(key),
};
const readEvent = (index: number) => JSON.parse(String(request.mock.calls[index][1]?.body));

beforeEach(() => {
  vi.stubGlobal('location', new URL(`${official}${path}?title=private#data`));
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', Object.assign(new EventTarget(), {
    readyState: 'complete', visibilityState: 'visible', referrer: 'https://www.bilibili.com/video/123/?secret=123',
  }));
  vi.stubGlobal('fetch', request.mockReset().mockResolvedValue(new Response(null, { status: 204 })));
  stored.clear();
  disableVisits(false);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('online page views', () => {
  it('counts only the first visible load, without document URLs, cookies or application data', () => {
    stored.set('welfare-vid', 'another-site-id');
    stored.set('experiment', 'private');
    Object.assign(document, { readyState: 'loading', visibilityState: 'hidden' });
    scheduleVisit();
    expect(request).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('load'));
    expect(request).not.toHaveBeenCalled();
    Object.assign(document, { visibilityState: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('load'));
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(endpoint, expect.objectContaining({
      method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
      headers: { 'X-Palette-View': '1', 'Content-Type': 'application/json' },
    }));
    expect(readEvent(0)).toEqual({ k: 'view', r: 'https://www.bilibili.com', v: expect.stringMatching(/^[a-f0-9-]{36}$/) });
    expect(stored.get('welfare-vid')).toBe('another-site-id');
  });

  it.each([`file:///index.html`, `http://localhost:4174${path}`, `https://other.example${path}`,
    `${official}/ai-welfare-daily/`, `${official}${path}standalone/`, `${official}${path}unrelated`])(
    'never tracks %s', url => {
      vi.stubGlobal('location', new URL(url));
      scheduleVisit();
      expect(request).not.toHaveBeenCalled();
      expect(stored.size).toBe(0);
    });

  it('reuses the dedicated ID for 90 days and replaces malformed values', () => {
    vi.useFakeTimers();
    scheduleVisit();
    vi.stubGlobal('location', new URL(`${official}${path}index.html`));
    scheduleVisit();
    expect(readEvent(1).v).toBe(readEvent(0).v);
    vi.setSystemTime(Date.now() + 90 * 86400000);
    scheduleVisit();
    expect(readEvent(2).v).not.toBe(readEvent(0).v);
    stored.set([...stored.keys()][0], `${Date.now()}:experiment-name`);
    scheduleVisit();
    expect(readEvent(3).v).toMatch(/^[a-f0-9-]{36}$/);
  });

  it.each([{ doNotTrack: '1' }, { globalPrivacyControl: true }])('honors %s before reading a visitor ID', signal => {
    vi.stubGlobal('navigator', signal);
    scheduleVisit();
    expect(request).not.toHaveBeenCalled();
    expect(stored.size).toBe(0);
  });

  it('forgets the ID on opt-out and permits a fresh ID when re-enabled', () => {
    scheduleVisit();
    expect(disableVisits(true)).toBe(true);
    expect([...stored.values()]).toEqual(['off']);
    scheduleVisit();
    expect(request).toHaveBeenCalledTimes(1);
    disableVisits(false);
    scheduleVisit();
    expect(readEvent(1).v).not.toBe(readEvent(0).v);
  });

  it('does not depend on storage, referrers or network availability', async () => {
    vi.stubGlobal('localStorage', { getItem() { throw new Error('blocked'); } });
    Object.assign(document, { referrer: 'file:///secret.txt' });
    request.mockRejectedValue(new Error('offline'));
    scheduleVisit();
    await Promise.resolve();
    expect(readEvent(0)).toEqual({ k: 'view', v: '', r: '' });
    expect(disableVisits(true)).toBe(false);
    expect(visitsDisabled()).toBe(true);
    scheduleVisit();
    expect(request).toHaveBeenCalledTimes(1);
  });
});
