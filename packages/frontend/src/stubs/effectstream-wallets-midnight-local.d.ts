// Typecheck-only stub for `@effectstream/wallets/midnight-local`. The real package
// ships raw .ts source (with its own lint issues) that `tsc` would deep-check; this
// stub (wired via tsconfig `paths`) keeps the typecheck clean. Vite/esbuild resolves
// the REAL module at build/runtime — there is no vite-tsconfig-paths plugin — so this
// only affects `tsc --noEmit`.
export const MidnightLocalConnector: any;
export type MidnightLocalApi = any;
export type MidnightLocalConnectArgs = any;
export type MidnightLocalNetworkUrls = any;
