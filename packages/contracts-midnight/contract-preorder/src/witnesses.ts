// The PreorderSettlement contract has NO private witnesses — see
// src/managed/compiler/contract-info.json ("witnesses": []). The `settle` circuit
// takes only the two public aggregates (totalToken, totalNight); everything else is
// public ledger state. So the private state is empty and the witness map is empty.
export type PreorderPrivateState = Record<string, never>;

export const witnesses = {};
