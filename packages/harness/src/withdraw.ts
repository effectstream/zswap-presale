/**
 * withdraw.ts — owner `withdraw` execution (drain the NIGHT vault to the owner).
 *
 * Same guaranteed-only construction as exchange/cancel, only the circuitId
 * ("withdraw") and args ([recipient]) change, and there are NO buyer legs (the
 * contract's sendShielded sends the whole vault to `recipient`, the owner's raw
 * 32-byte coin public key). The owner gate is a proof-of-knowledge of the owner
 * secret, so the CompiledContract + private state carry the REAL owner secret
 * (the master is the owner in this test). Pre-flight: released mode (nightMode==1)
 * + locked sale (status==1).
 */

import { store, type WalletRecord, type WithdrawRecord } from "./store.ts";
import { emit } from "./events.ts";
import { getCompiledContract } from "./contract.ts";
import { createWitnesses } from "@midnight-preorder/contract-preorder";
import {
  PRIVATE_STATE_ID,
  readOnChainCampaign,
  submitToNode,
  waitForDust,
  sleep,
  cpkBytes,
  ContractCallPrototype,
  LedgerContractState,
  Intent,
  Transaction,
  communicationCommitmentRandomness,
  createUnprovenCallTx,
  type UnprovenOffer,
} from "./midnight.ts";
import { getMaster, getMasterProviders } from "./wallet-manager.ts";

const VERIFY_TIMEOUT_MS = 180_000;
const ZERO32 = new Uint8Array(32);

export interface WithdrawResult {
  totalNight: bigint;
  blockHash: string;
}

/** Drain the NIGHT vault to the owner (= master in this test). */
export async function withdraw(): Promise<WithdrawResult> {
  const master = await getMaster();
  const providers = await getMasterProviders();
  const contractAddress = store.contractAddress;
  if (!store.secrets) throw new Error("withdraw: no deploy secrets on store (redeploy first)");

  // Pre-flight: released mode + sale locked.
  const before = await readOnChainCampaign(providers, contractAddress);
  if (!before) throw new Error("could not read on-chain campaign");
  if (before.nightMode !== 1) throw new Error(`withdraw: nightMode is ${before.nightMode} (NIGHT is locked, pump.fun mode)`);
  if (before.status !== 1) throw new Error(`withdraw: sale status is ${before.status} (not locked yet)`);
  const totalNight = before.nightReceived;
  emit("withdraw", `withdrawing ${totalNight} NIGHT from the vault to the owner…`);

  // ── Build the withdraw() call GUARANTEED-ONLY (same shape as exchange) ──
  // The private state MUST carry the real owner secret so `owner_secret()` returns
  // the secret whose persistentHash([authSalt, secret]) == ownerAuth (the gate).
  providers.privateStateProvider.setContractAddress(contractAddress);
  await providers.privateStateProvider.set(PRIVATE_STATE_ID, {
    intermediarySecret: ZERO32,
    ownerSecret: store.secrets.ownerSecret,
  });

  const recipient = cpkBytes(master.handle);
  // The owner (= master here) is the prover, so its own key is in the default resolver;
  // supply the mapping explicitly anyway so the vault→owner sendShielded output encrypts.
  const encMap = new Map<any, any>([[master.handle.coinPublicKey, master.handle.encryptionPublicKey]]);
  const compiledContract = getCompiledContract(createWitnesses(ZERO32, store.secrets.ownerSecret));
  const withdrawData: any = await createUnprovenCallTx(providers, {
    compiledContract,
    circuitId: "withdraw",
    contractAddress,
    privateStateId: PRIVATE_STATE_ID,
    args: [recipient],
    additionalCoinEncPublicKeyMappings: encMap,
  } as any);

  const builtTx: any = withdrawData.private.unprovenTx;
  const partitioned: any[] = withdrawData.public.partitionedTranscript ?? [];
  const withdrawTranscript = partitioned[0] ?? partitioned[1];
  if (!withdrawTranscript) throw new Error("withdraw produced no transcript");

  const onChainState = await providers.publicDataProvider.queryContractState(contractAddress);
  if (!onChainState) throw new Error("could not query contract state for op lookup");
  const ledgerContractState = LedgerContractState.deserialize(onChainState.serialize());
  const withdrawOp = ledgerContractState.operation("withdraw");
  if (!withdrawOp) throw new Error("withdraw operation not found on contract state");

  const callTtl = new Date(Date.now() + 60 * 60_000);
  const withdrawProto = new ContractCallPrototype(
    contractAddress,
    "withdraw",
    withdrawOp,
    withdrawTranscript, // guaranteed
    undefined,
    withdrawData.private.privateTranscriptOutputs,
    withdrawData.private.input,
    withdrawData.private.output,
    communicationCommitmentRandomness(),
    "withdraw",
  );
  const withdrawGuaranteedOffer: UnprovenOffer | undefined = builtTx.guaranteedOffer;
  const withdrawIntent = Intent.new(callTtl).addCall(withdrawProto);
  const withdrawUnproven: any = Transaction.fromParts(
    "undeployed",
    withdrawGuaranteedOffer,
    undefined,
    withdrawIntent,
  );

  // No buyer legs — the contract's sendShielded sends the whole vault to recipient.

  // ── Prove, balance (DUST only), sign, finalize, submit ──
  emit("withdraw", "proving withdraw tx…");
  const merged = await providers.proofProvider.proveTx(withdrawUnproven);
  emit("withdraw", "withdraw tx proven; balancing (DUST only) + submitting…");

  await waitForDust(master.handle.result.wallet);

  const ttl = new Date(Date.now() + 10 * 60_000);
  const bound = merged.bind();
  const recipe = await (master.handle.result.wallet as any).balanceFinalizedTransaction(
    bound,
    { shieldedSecretKeys: master.handle.result.zswapSecretKeys, dustSecretKey: master.handle.result.dustSecretKey },
    { ttl, tokenKindsToBalance: ["dust"] },
  );
  const signedRecipe = await (master.handle.result.wallet as any).signRecipe(recipe, (payload: Uint8Array) =>
    master.handle.result.unshieldedKeystore.signData(payload),
  );
  const finalized = await (master.handle.result.wallet as any).finalizeRecipe(signedRecipe);
  const blockHash = await submitToNode(finalized);
  emit("withdraw", `WITHDRAW IN BLOCK ${blockHash}`, { blockHash });

  // Verify nightReceived drained to 0.
  const applied = await waitForApply(providers, contractAddress);
  emit("withdraw", `APPLIED: nightReceived ${before.nightReceived}→${applied.nightReceived}`, { blockHash });

  const wr: WithdrawRecord = {
    id: store.nextWithdrawId(),
    totalNight,
    blockHash,
    at: new Date().toISOString(),
  };
  store.withdrawals.push(wr);
  store.campaign = applied;
  return { totalNight, blockHash };
}

async function waitForApply(providers: any, contractAddress: string) {
  const start = Date.now();
  let applied = await readOnChainCampaign(providers, contractAddress);
  while (Date.now() - start < VERIFY_TIMEOUT_MS) {
    applied = await readOnChainCampaign(providers, contractAddress);
    if (applied && applied.nightReceived === 0n) return applied;
    await sleep(3_000);
  }
  throw new Error(`withdraw did NOT apply: nightReceived=${applied?.nightReceived ?? "null"} != 0`);
}
