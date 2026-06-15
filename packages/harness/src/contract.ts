/**
 * contract.ts — build a CompiledContract handle from the managed assets.
 *
 * The presale gate (exchange before 90%, withdraw) is a proof-of-knowledge of a
 * role secret supplied by the `intermediary_secret()` / `owner_secret()` witness.
 * So the CompiledContract MUST be built with the witness map that returns the REAL
 * secret for the role being exercised — a zero/wrong secret makes the in-circuit
 * `authHash(secret) == storedAuth` assert fail.
 *
 * `cancel` (and post-90% exchange) need no secret, so the default zero-secret
 * `witnesses` suffices. We cache that default contract; callers that authenticate
 * pass their own witness map (createWitnesses(realSecret, …)) and get a fresh
 * (uncached) contract.
 */

import { CompiledContract, MANAGED_DIR, PreorderContract, witnesses } from "./midnight.ts";

let cachedDefault: any = null;

/** Build a CompiledContract with the given witness map (defaults to the zero-secret map). */
export function getCompiledContract(ws: any = witnesses): any {
  if (ws === witnesses && cachedDefault) return cachedDefault;
  const contract = CompiledContract.make("contract-preorder", (PreorderContract as any).Contract).pipe(
    CompiledContract.withWitnesses(ws as never),
    CompiledContract.withCompiledFileAssets(MANAGED_DIR),
  );
  if (ws === witnesses) cachedDefault = contract;
  return contract;
}
