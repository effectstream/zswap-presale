// Compile the presale CompiledContract — shared by the browser (assets via
// FetchZkConfigProvider, path "./") and Node (assets from the managed/ dir).

import { CompiledContract } from "@midnight-ntwrk/compact-js";
import * as PreorderContract from "@midnight-preorder/contract-preorder/contract";
import { witnesses as defaultWitnesses } from "@midnight-preorder/contract-preorder";

// Re-export the witness builders so callers don't reach into the contract package.
export { witnesses, createWitnesses } from "@midnight-preorder/contract-preorder";

/**
 * Build the CompiledContract. Pass per-deploy witnesses (operator secrets) on the
 * write path; the default zero-secret witnesses suffice for gate-free/post-90% buys
 * and for read/join. `assetsPath` is "./" in the browser (FetchZkConfigProvider serves
 * the keys) or the managed/ directory on Node.
 */
export function compilePresaleContract(witnesses: unknown = defaultWitnesses, assetsPath = "./") {
  return CompiledContract.make(
    "contract-preorder",
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (PreorderContract as any).Contract,
  ).pipe(
    CompiledContract.withWitnesses(witnesses as never),
    CompiledContract.withCompiledFileAssets(assetsPath),
  );
}
