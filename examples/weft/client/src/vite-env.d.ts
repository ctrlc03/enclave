/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_INTERFOLD_ADDRESS: string
  readonly VITE_REGISTRY_ADDRESS: string
  readonly VITE_FEE_TOKEN_ADDRESS: string
  readonly VITE_E3_PROGRAM_ADDRESS: string
  readonly VITE_RPC_URL: string
  readonly VITE_CHAIN_ID: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
