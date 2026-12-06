import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg'],
      manifest: {
        name: 'QuoteFlow — Supplier quote accountability',
        short_name: 'QuoteFlow',
        description: 'Know exactly who owes you a quote.',
        theme_color: '#193d44',
        background_color: '#f5f6f3',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: '/favicon.svg', sizes: '192x192', type: 'image/svg+xml', purpose: 'any' },
          { src: '/favicon.svg', sizes: '512x512', type: 'image/svg+xml', purpose: 'maskable' }
        ]
      }
    })
  ],
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: { '/api': 'http://127.0.0.1:4000' }
  },
  preview: { host: '0.0.0.0', proxy: { '/api': 'http://127.0.0.1:4000' } },
  test: { environment: 'jsdom', setupFiles: './src/testSetup.js' }
});
