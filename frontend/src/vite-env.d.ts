/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL: string;
  /** Public contact address shown on the privacy and terms pages. */
  readonly VITE_CONTACT_EMAIL?: string;
  /** Public site origin: link previews, and the only host that loads analytics. */
  readonly VITE_SITE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
