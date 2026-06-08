import { builtinGrammars } from "@effectstream/sm/grammar";
import type { GrammarDefinition } from "@effectstream/concise";

export const grammar = {
  // Campaign state read from the on-chain PreorderSettlement contract each block
  // (PrimitiveTypeMidnightGeneric → decoded ledger snapshot).
  "preorder-state": builtinGrammars.midnightGeneric,
} as const satisfies GrammarDefinition;
