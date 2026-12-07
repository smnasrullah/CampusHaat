import react from '@vitejs/plugin-react';
import { loadEnv } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false, // components/Pwa.tsx registers it
      manifest: {
        id: '/',
        name: 'CampusHaat',
        short_name: 'CampusHaat',
        description: 'ক্যাম্পাসের বই, যন্ত্রপাতি ও কাজ',
        lang: 'bn',
        start_url: '/',
        display: 'standalone',
        background_color: '#f8f6f1',
        theme_color: '#076a55',
        icons: [
          { src: '/pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/pwa-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        importScripts: ['push-sw.js'], // browser push (lib/push.ts)
        // the offline shell: the app and its everyday fonts. The role consoles are fetched when a role opens them.
        globPatterns: ['**/*.{html,js,css,svg}', 'assets/inter-latin-{400,600}-*.woff2', 'assets/hind-siliguri-{bengali,latin}-{400,600}-*.woff2'],
        globIgnores: ['push-sw.js', 'assets/Admin*', 'assets/DeliveryPages*', 'assets/ShopPages*', 'assets/ChartImpl*', 'assets/CommandPalette*'], // the chart library and the palette load when first wanted
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//, /^\/(sitemap\.xml|robots\.txt)$/],
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            // ONLY public reference data. Nothing that depends on who is signed in is ever stored.
            urlPattern: ({ url, sameOrigin }) => sameOrigin && /^\/api\/v1\/(areas|institutions|categories)(\/|$)/.test(url.pathname),
            handler: 'StaleWhileRevalidate',
            method: 'GET',
            options: { cacheName: 'ch-reference', expiration: { maxEntries: 120, maxAgeSeconds: 30 * 24 * 3600 }, cacheableResponse: { statuses: [200] } },
          },
        ],
      },
    }),
  ],
  resolve: { alias: { '@': new URL('./src', import.meta.url).pathname } },
  server: {
    port: 5173,
    proxy: {
      // built by the API (routers/public.py), served at the root where search engines look
      '^/(sitemap\\.xml|robots\\.txt)$': { target: loadEnv(mode, '.', 'VITE_').VITE_API_TARGET || 'http://127.0.0.1:8000', rewrite: (p) => `/api/v1/public${p}` },
      // 127.0.0.1, not localhost: Node may resolve localhost to ::1 while the API listens on IPv4 only.
      // VITE_API_TARGET points at another API (the browser tests, a second instance).
      '/api': { target: loadEnv(mode, '.', 'VITE_').VITE_API_TARGET || 'http://127.0.0.1:8000', changeOrigin: true, ws: true },
    },
  },
  build: { sourcemap: false, target: 'es2022' },
  // 15 s, not the 5 s default: ~500 jsdom tests run in parallel and the heavy ones (sign-up, palette, tables) timed out at random on a busy machine
  test: { environment: 'node', include: ['src/**/*.test.{ts,tsx}'], css: { include: [/index\.css/] }, testTimeout: 15_000, hookTimeout: 15_000 },
}));
