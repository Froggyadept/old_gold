import { defineConfig, loadEnv } from 'vite';
import preact from '@preact/preset-vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  const base = env.VITE_BASE || '/old_gold/';

  return {
    base,
    plugins: [
      preact(),
      VitePWA({
        registerType: 'prompt',
        manifest: {
          name: 'Скоп — охотник за винтажем',
          short_name: 'Скоп',
          description: 'Личный PWA-ассистент для оценки винтажа и радиотехники',
          lang: 'ru',
          orientation: 'portrait',
          display: 'standalone',
          background_color: '#0f1115',
          theme_color: '#0f1115',
          start_url: base,
          scope: base,
          icons: [
            {
              src: 'icons/icon.svg',
              sizes: 'any',
              type: 'image/svg+xml',
              purpose: 'any maskable'
            }
          ]
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
          // Новый service worker активируется сразу: иначе баннер «Доступна
          // новая версия» висит и кнопка «Обновить» может не сработать.
          skipWaiting: true,
          clientsClaim: true
        }
      })
    ]
  };
});