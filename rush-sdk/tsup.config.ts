import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['cjs', 'esm'],
  dts: true,
  splitting: false,
  sourcemap: true,
  clean: true,
  external: ['axios', 'axios-retry'],
  treeshake: true,
  minify: process.env.NODE_ENV === 'production',
});
