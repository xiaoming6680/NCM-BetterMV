import { defineConfig } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

// PluginMarket compares every installed manifest. Use SemVer build metadata so a
// dev build compares equal to its release, and emit the very same version for both consumers.
const manifest = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, 'plugin/manifest.json'), 'utf8'));
if (process.env.BMV_DEV_BUILD === '1') manifest.version += '+dev';
if (!/^\d+\.\d+\.\d+(?:\+dev)?$/.test(manifest.version)) throw new Error('Invalid BetterMV version: ' + manifest.version);

// The BetterNCM plugin: one classic script (IIFE) for NetEase's Chromium 91, three.js bundled in.
export default defineConfig({
  publicDir: false,
  define: { __VERSION__: JSON.stringify(manifest.version) },
  plugins: [{
    name: 'better-mv-manifest',
    generateBundle(_, bundle) {
      this.emitFile({ type: 'asset', fileName: 'manifest.json', source: JSON.stringify(manifest, null, 2) + '\n' });
      // Append after minification, which strips even license comments from the script.
      const script = bundle['bettermv.js'];
      if (script?.type === 'chunk') {
        const license = fs.readFileSync(path.resolve(import.meta.dirname, 'node_modules/js-md5/LICENSE.txt'), 'utf8');
        script.code += '\n/*! js-md5\n' + license + '\n*/\n';
      }
    },
  }],
  build: {
    target: 'chrome91',
    outDir: 'dist/plugin',
    emptyOutDir: true,
    minify: true,
    sourcemap: false,
    lib: { entry: 'src/plugin/main.ts', formats: ['iife'], name: 'BetterMV', fileName: () => 'bettermv.js' },
  },
});
