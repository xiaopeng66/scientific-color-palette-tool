import react from '@vitejs/plugin-react';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';
import { inlineSingleFile } from './scripts/inline-single-file.ts';

export default defineConfig(({ mode }) => {
  const standalone = mode === 'standalone';
  return {
    base: standalone ? './' : loadEnv(mode, '.', 'PAGES_').PAGES_BASE_PATH || '/',
    plugins: [react(), ...(standalone ? [inlineSingleFile()] : [])],
    resolve: {
      alias: standalone ? [{
        find: './palette-optimizer.worker.ts?worker',
        replacement: './palette-optimizer.worker.ts?worker&inline',
      }] : [],
    },
    // Keep the framework cacheable across changes to palettes and export code.
    build: {
      outDir: standalone ? 'dist/standalone' : 'dist',
      emptyOutDir: true,
      copyPublicDir: !standalone,
      cssCodeSplit: !standalone,
      ...(standalone ? { assetsInlineLimit: () => true } : {}),
      modulePreload: standalone ? false : undefined,
      rolldownOptions: {
        output: {
          codeSplitting: standalone ? false : {
            groups: [{ name: 'react', test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/ }],
          },
        },
      },
    },
    // The public attribution page also supplies the verbatim text in paper packages.
    assetsInclude: ['**/palette-sources.txt'],
    test: {
      // Vitest resolves root URLs as filesystem paths on Windows.
      alias: { '/palette-sources.txt?raw': '/public/palette-sources.txt?raw' },
      environment: 'node',
      include: ['tests/**/*.test.ts'],
    },
  };
});
