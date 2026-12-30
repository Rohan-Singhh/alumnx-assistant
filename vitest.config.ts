import path from 'node:path';
import { defineConfig } from 'vitest/config';
export default defineConfig({
  resolve: { alias: { '@': path.resolve(import.meta.dirname) } },
  test: {
    globalSetup: 'tests/global-setup.ts',
    include: ['tests/**/*.test.ts'],
    testTimeout: 20_000,
    fileParallelism: false,
  },
});
