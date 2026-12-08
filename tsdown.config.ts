import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['lib/types/index.js', 'lib/types/scan-worker.js'],
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  target: 'es2024',
  fixedExtension: false,
  dts: false,
  clean: false,
  // A fixed name, so an old build's file is replaced and not left in the package.
  outputOptions: { chunkFileNames: 'shared.js' },
})
