/**
 * contract.ts — build the CompiledContract handle once (it's pure, derived from
 * the managed assets) and reuse it for every settle/redeem call construction.
 */

import { CompiledContract, MANAGED_DIR, PreorderContract, witnesses } from "./midnight.ts";

let cached: any = null;

export function getCompiledContract(): any {
  if (cached) return cached;
  cached = CompiledContract.make("contract-preorder", (PreorderContract as any).Contract).pipe(
    CompiledContract.withWitnesses(witnesses as never),
    CompiledContract.withCompiledFileAssets(MANAGED_DIR),
  );
  return cached;
}
