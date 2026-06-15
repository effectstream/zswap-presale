// The ZSwapPresale contract authenticates the intermediary + owner by proof-of-knowledge of a
// secret (NOT ownPublicKey, which is an unconstrained witness). Each role's secret is supplied as a
// private witness; the contract stores only persistentHash([authSalt, secret]) and recomputes it.
//
// The deployer supplies BOTH secrets (the constructor computes both commitments). At call time the
// intermediary supplies its secret (for `exchange` before 90%) and the owner supplies its secret
// (for `withdraw`). `cancel` and post-90% `exchange` need no secret — the zero default suffices.

export type PreorderPrivateState = {
  intermediarySecret: Uint8Array;
  ownerSecret: Uint8Array;
};

const ZERO32 = new Uint8Array(32);

type WitnessCtx = { privateState: PreorderPrivateState };

/** Build the witness map for a given pair of role secrets (pass ZERO32 for a role you don't hold). */
export function createWitnesses(intermediarySecret: Uint8Array, ownerSecret: Uint8Array) {
  return {
    intermediary_secret(context: WitnessCtx): [PreorderPrivateState, Uint8Array] {
      return [context.privateState, intermediarySecret];
    },
    owner_secret(context: WitnessCtx): [PreorderPrivateState, Uint8Array] {
      return [context.privateState, ownerSecret];
    },
  };
}

/** Default witnesses (zero secrets) — used by callers that don't authenticate (cancel, post-90%
 *  exchange). Deploy / intermediary / owner build their own via createWitnesses(...). */
export const witnesses = createWitnesses(ZERO32, ZERO32);
