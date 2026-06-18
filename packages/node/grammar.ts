import { Type } from "@sinclair/typebox";
import { builtinGrammars } from "@effectstream/sm/grammar";
import type { GrammarDefinition } from "@effectstream/concise";

export const grammar = {
  // Campaign state read from the on-chain PreorderSettlement contract each block
  // (PrimitiveTypeMidnightGeneric → decoded ledger snapshot).
  "preorder-state": builtinGrammars.midnightGeneric,
  // Shielded nullifier-spend events (Midnight:Nullifier primitive). One input per
  // ZswapInput spend observed on chain → recorded in spent_nullifiers (Phase 4B).
  "midnight-nullifier": [["payload", Type.Any()]],
} as const satisfies GrammarDefinition;
