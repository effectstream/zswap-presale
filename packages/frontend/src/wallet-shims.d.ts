// CommonJS vite plugin with no bundled types.
// (The @effectstream/wallets/midnight-local boundary is handled via a tsconfig
// `paths` stub instead, since an ambient declaration can't override a resolvable module.)
declare module "vite-plugin-node-stdlib-browser";
