import { vi } from 'vitest';

export function installBrowserLock() {
  const locks = { request: async (_name: string, _options: LockOptions, callback: () => unknown) => callback() };
  vi.stubGlobal('navigator', Object.create(navigator, { locks: { value: locks } }));
}
