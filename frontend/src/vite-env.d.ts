/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SENTRY_DSN: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** Version de tesseract.js, injectée par vite.config.ts : dossier des fichiers OCR servis (public/ocr/<version>/). */
declare const __OCR_ASSETS_VERSION__: string
