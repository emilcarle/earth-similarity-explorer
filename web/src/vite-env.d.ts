// Types of the build variables that settings.ts reads, which Vite takes from .env files

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  readonly VITE_RELEASE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
