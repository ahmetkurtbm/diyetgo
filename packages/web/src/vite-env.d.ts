/// <reference types="vite-plugin-pwa/react" />

interface ImportMetaEnv {
  /** Veri modu: `demo` (localStorage) veya `api` (yerel Express API). Varsayılan: `demo`. */
  readonly VITE_DATA_MODE?: 'demo' | 'api'
  /** Hizmeti veren; üçü de doluysa yasal metinler gösterilir ve onay istenir. */
  readonly VITE_OPERATOR_NAME?: string
  readonly VITE_OPERATOR_ADDRESS?: string
  readonly VITE_OPERATOR_EMAIL?: string
}

/** Uygulamanın derlendiği an (ISO); Ayarlar'da sürüm bilgisi olarak gösterilir. */
declare const __BUILD_TIME__: string

interface ImportMeta {
  readonly env: ImportMetaEnv
}
