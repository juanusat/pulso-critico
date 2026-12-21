/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// Puerto 4130 estricto: es el único puerto público del proyecto (Nginx en producción, Vite en desarrollo).
export default defineConfig({
  server: {
    host: '0.0.0.0',
    port: 4130,
    strictPort: true,
    allowedHosts: ['pulsocritico.quartzary.com', 'localhost'],
    proxy: {
      '/api': { target: 'http://127.0.0.1:4131', changeOrigin: true },
      // Medios en Amazon S3 (lectura pública de objetos).
      '/media': {
        target: 'https://pulso-critico-media-prod.s3.us-east-2.amazonaws.com',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/media/, ''),
      },
    },
  },
  build: {
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        manualChunks: (id: string) => (id.includes('node_modules/leaflet') ? 'leaflet' : undefined),
      },
    },
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.ico', 'favicon-16.png', 'favicon-32.png', 'favicon-48.png', 'icons/apple-touch-icon.png'],
      manifest: {
        name: 'Pulso Crítico',
        short_name: 'Pulso Crítico',
        description: 'Reporta y prioriza daños en infraestructura crítica por El Niño en Perú.',
        lang: 'es-PE',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#f8fafc',
        theme_color: '#0d9488',
        categories: ['utilities', 'productivity'],
        icons: [
          { src: '/icons/pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        shortcuts: [
          { name: 'Reportar un daño', url: '/', icons: [{ src: '/icons/pwa-192.png', sizes: '192x192' }] },
          { name: 'Consultar un reporte', url: '/seguimiento' },
        ],
      },
      workbox: {
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//, /^\/media\//],
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest,woff2}'],
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            // Teselas de OpenStreetMap: CacheFirst acotado a 300 entradas.
            urlPattern: /^https:\/\/([abc]\.)?tile\.openstreetmap\.org\/.*/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'osm-tiles',
              expiration: { maxEntries: 300, maxAgeSeconds: 60 * 60 * 24 * 14 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            // Tipografías de Google Fonts: se guardan para que la app se vea igual sin conexión.
            urlPattern: /^https:\/\/fonts\.(googleapis|gstatic)\.com\/.*/,
            handler: 'StaleWhileRevalidate',
            options: { cacheName: 'fonts', expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 365 }, cacheableResponse: { statuses: [0, 200] } },
          },
          {
            urlPattern: ({ url }) => url.pathname === '/api/public/config',
            handler: 'StaleWhileRevalidate',
            options: { cacheName: 'public-config', expiration: { maxEntries: 1 } },
          },
          {
            urlPattern: ({ url }) => url.pathname.startsWith('/media/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'media',
              expiration: { maxEntries: 120, maxAgeSeconds: 60 * 60 * 24 * 7 },
              cacheableResponse: { statuses: [200] },
            },
          },
        ],
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test-setup.ts'],
  },
})

