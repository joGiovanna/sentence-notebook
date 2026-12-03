import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: {
    host: '127.0.0.1',
    watch: {
      ignored: ['**/test-results/**', '**/playwright-report/**', '**/.seaharness/**'],
    },
  },
  preview: { host: '127.0.0.1' },
});
