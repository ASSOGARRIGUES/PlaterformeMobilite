import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync, writeFileSync } from 'node:fs';
import { BRAND_COLOR } from './src/brandColor';


const envAvailableKeys = [
  'BASE_URL',
  'VERSION',
  'VITE_SENTRY_DSN',
];

type processEnvKeys = typeof envAvailableKeys[number];

type processEnvType = {
  [key in processEnvKeys]: any;
};

// Version de tesseract.js : dossier des fichiers OCR (public/ocr/<version>/, scripts/copy-ocr-assets.mjs)
const OCR_ASSETS_VERSION = JSON.parse(readFileSync(new URL('./node_modules/tesseract.js/package.json', import.meta.url), 'utf8')).version

// Écrit la couleur de l'application à la place de %BRAND_COLOR% dans index.html et public/offline.html
const brandColorPlugin = (): Plugin => {
  const fill = (html: string) => html.replaceAll('%BRAND_COLOR%', BRAND_COLOR)
  return {
    name: 'brand-color',
    transformIndexHtml: { order: 'pre', handler: fill },
    // offline.html est dans public/ : Vite le sert et le copie tel quel
    configureServer(server) {
      server.middlewares.use('/offline.html', (_req, res) => {
        res.setHeader('Content-Type', 'text/html')
        res.end(fill(readFileSync(`${server.config.publicDir}/offline.html`, 'utf8')))
      })
    },
    writeBundle({ dir }) {
      const file = `${dir}/offline.html`
      writeFileSync(file, fill(readFileSync(file, 'utf8')))
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const processEnv = {} as processEnvType;
  envAvailableKeys.forEach(key => processEnv[key as processEnvKeys] = env[key]);
  // Build de préprod : nom et couleur distincts pour ne pas confondre les deux PWA installées
  const isPreprod = env.VITE_PREPROD === 'true';

  return {
    // Le moteur cherche ses fichiers à côté de lui : la copie pré-assemblée de Vite les perdrait
    optimizeDeps: { exclude: ['onnxruntime-web'] },
    build: {
      sourcemap: "hidden",
      rollupOptions: {
        output: {
          manualChunks: {
            react: ['react', 'react-dom', 'react-router-dom'],
            mantine: [
              '@mantine/core',
              '@mantine/dates',
              '@mantine/dropzone',
              '@mantine/form',
              '@mantine/hooks',
              '@mantine/modals',
              '@mantine/notifications',
              '@mantine/charts',
            ],
            recharts: ['recharts'],
            // Lecture du PV (story 4.2) : chargé à la demande seulement (import() dans usePvReader)
            pvreader: ['pdfjs-dist/legacy/build/pdf.mjs'],
            // OCR : chargé encore plus tard, à la première lecture d'une photo ou d'un PDF scanné
            ocr: ['tesseract.js'],
            // Lecture de plaque (story 9.3) : moteur ONNX, chargé à la demande (loadPlateEngine)
            plateruntime: ['onnxruntime-web/wasm'],
          },
        },
      },
    },
    define: {
      'process.env': processEnv,
      __OCR_ASSETS_VERSION__: JSON.stringify(OCR_ASSETS_VERSION),
    },
    plugins: [
      react(),
      brandColorPlugin(),
      VitePWA({
        strategies: 'injectManifest',
        srcDir: 'src',
        filename: 'sw.ts',
        // Jamais de mise à jour en pleine saisie : la page la déclenche quand rien n'est ouvert ni en attente (src/index.tsx)
        registerType: 'prompt',
        devOptions: {
          enabled: true,
          type: 'module',
        },
        includeAssets: ['favicon.ico', 'favicon.png'],
        manifest: {
          name: isPreprod ? 'Plateforme Mobilité (préprod)' : 'Plateforme Mobilité',
          short_name: isPreprod ? 'Mobilité PRÉPROD' : 'Mobilité',
          description: 'Gestion de flotte véhicules — module garage',
          theme_color: isPreprod ? '#e8590c' : BRAND_COLOR,
          background_color: '#ffffff',
          display: 'standalone',
          orientation: 'portrait',
          scope: '/',
          start_url: '/',
          icons: [
            {
              src: '/favicon.png',
              sizes: '192x192',
              type: 'image/png',
            },
            {
              src: '/favicon.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any maskable',
            },
          ],
        },
        // Service worker écrit à la main (story 6.1) : envoi des contrôles hors ligne, notification, mise à jour sur demande
        injectManifest: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg}'],
          // Lecture du PV (story 4.2) : jamais précachée pour tout le monde à l'installation (cache à la première lecture, src/sw.ts)
          globIgnores: ['**/ocr/**', '**/ocr-*.js', '**/pvreader-*.js', '**/pvReaderEngine-*.js', '**/plateruntime-*.js', '**/plateEngine-*.js'],
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024, // 5 Mo
        },
      }),
      sentryVitePlugin({
        org: "simtech-gl",
        project: "garrigues_mobilite",
        authToken: process.env.SENTRY_AUTH_TOKEN,
      }),
    ],
  }
});
