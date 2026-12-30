import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, '../shared/src'),
      '@cii/shared': path.resolve(__dirname, '../shared/src')
    }
  },
  test: {
    globals: true,
    root: path.resolve(__dirname, '..'),
    include: ['tests/**/*.test.ts', 'shared/**/*.test.ts'],
    exclude: ['**/e2e/**', '**/node_modules/**', '**/playwright/**']
  }
});
