// The real, chain-backed PresaleClient. BUYER actions are client-side + on-chain:
//   - getState reads the campaign from the sync-node/indexer (/sync) + the connected
//     buyer wallet's live balance;
//   - buy builds + proves + submits the exchange in the browser (gate-free / post-90%).
// OPERATOR actions (deploy, seed, the manual "Start 90% flow" batch, withdraw, cancel)
// are driven by the HARNESS — the operator *is* the harness/intermediary until the
// zswap state-machine service (valid-zswap ingestion + auto-trigger) is built. So the
// 90% trigger stays a manual operator button, and it works in chain mode by delegating
// to the harness API.

import { api, subscribeEvents as harnessSubscribe } from "../api";
import type { Campaign, CampaignStatus, HarnessState, NightMode } from "../types";
import type { PresaleClient } from "./PresaleClient";
import { listCampaigns, trackContract } from "./syncApi";

const SYNC_BASE = "/sync";

function num(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}
function statusCode(v: unknown): CampaignStatus {
  if (v === 0 || v === 1) return v;
  if (typeof v === "string" && v.toLowerCase() === "locked") return 1;
  return 0; // "open" / anything else
}
function nightModeCode(v: unknown): NightMode {
  if (v === 1) return 1;
  if (typeof v === "string" && v.toLowerCase() === "released") return 1;
  return 0; // 0 / "locked" / pump.fun
}

/** Map a sync-node `campaign` row (snake_case, see packages/database) to the UI Campaign. */
function mapCampaign(row: Record<string, unknown> | null | undefined): Campaign | null {
  if (!row) return null;
  const name = typeof row.token_name === "string" && row.token_name.trim() !== "" ? row.token_name : undefined;
  return {
    price: num(row.price),
    targetTokens: num(row.target_tokens),
    threshold90: num(row.threshold90),
    tokensSold: num(row.tokens_sold),
    nightReceived: num(row.night_received),
    status: statusCode(row.status),
    exchangeCount: num(row.exchange_count),
    cancelCount: num(row.cancel_count),
    nightMode: nightModeCode(row.night_mode),
    tokenName: name,
    vaultValue: num(row.vault_value),
  };
}

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T | null> {
  const res = await fetch(`${SYNC_BASE}${path}`, { headers: { Accept: "application/json" }, signal });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  const text = await res.text();
  return text ? (JSON.parse(text) as T) : null;
}

/** The real client-side NIGHT→TOKENX exchange: the buyer's PERSISTENT browser wallet
    builds + proves + submits the segment-0 construction via the balancer, spending from
    its own (faucet-funded) NIGHT balance with change. Gate-free / post-90% (pre-90%
    needs the operator intermediary). The buyer tops up on demand via the Faucet tab —
    there is no per-buy auto-funding. */
async function clientExchange(totalToken: bigint, contractAddress?: string): Promise<{
  txHash: string;
  totalToken: string;
  totalNight: string;
  shieldedAddress?: string;
  tokens?: string;
}> {
  const { fetchMidnightConfig, readContractLedger, buildProveSubmitExchange, readHoldings } =
    await import("@midnight-preorder/engine/browser");
  const { getWallet } = await import("./walletStore");
  // Target the selected contract (defaults to the boot contract when omitted) so a
  // buyer can purchase any tracked presale, not just the node's boot one.
  const cfg = await fetchMidnightConfig(contractAddress);
  const ledger = await readContractLedger(cfg);
  const price = BigInt(ledger?.price ?? "0");
  const totalNight = price * totalToken;

  // The persistent browser wallet (same seed across buys; TOKENX accumulates in it).
  // It must already hold enough NIGHT — funded on demand via the Faucet tab.
  const wallet = await getWallet(cfg);
  const res = await buildProveSubmitExchange(wallet, cfg, totalToken, totalNight);
  const held = await readHoldings(wallet, cfg.contractAddress).catch(() => ({ tokens: 0n }));
  return {
    ...res,
    shieldedAddress: wallet.shieldedAddressBech32 ?? wallet.shieldedAddress,
    totalToken: totalToken.toString(),
    totalNight: totalNight.toString(),
    tokens: held.tokens.toString(),
  };
}

/** Pre-90% (gated) buyer commit: the persistent browser wallet builds + proves its OWN
    unbalanced NIGHT→TOKENX offer (with change) and POSTs the serialized proven bytes to
    the sync node (POST /sync/api/offers), which validates it (crypto + segment-0 deltas +
    chain liveness) and stores it in the durable offers table. The operator's batcher reads
    that table and merges the offer into the gated `exchange` at the 90% batch. The buyer
    spends faucet-funded NIGHT; it never holds the intermediary secret. */
async function clientPostOffer(totalToken: bigint, contractAddress?: string): Promise<{
  offerId: string;
  tokens: string;
  night: string;
  shieldedAddress?: string;
}> {
  const eng = await import("@midnight-preorder/engine/browser");
  const { getActiveWallet, getWallet } = await import("./walletStore");
  const cfg = await eng.fetchMidnightConfig(contractAddress);
  const ledger = await eng.readContractLedger(cfg);
  const price = BigInt(ledger?.price ?? "0");
  const totalNight = price * totalToken;

  // Build the buyer's unbalanced NIGHT→TOKENX offer with the ACTIVE wallet. Injected (Lace)
  // uses makeIntent({payFees:false}); the local seed wallet hand-builds + proves. Both emit
  // a BOUND ("binding") offer the operator merges into the gated/ungated `exchange`.
  const aw = getActiveWallet();
  let provenTxHex: string;
  let shieldedAddress: string | undefined;
  if (aw?.kind === "injected") {
    provenTxHex = await eng.buildBuyOfferViaConnector(aw.wallet, cfg.contractAddress, totalToken, totalNight);
    shieldedAddress = aw.wallet.shieldedAddress;
  } else {
    const wallet = await getWallet(cfg);
    const r = await eng.buildBuyerOffer(wallet, cfg, totalToken, totalNight);
    provenTxHex = r.provenTxHex;
    shieldedAddress = r.shieldedAddress;
  }
  const res = await fetch("/sync/api/offers", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tokens: Number(totalToken), provenTx: provenTxHex, buyerAddress: shieldedAddress, contractAddress: cfg.contractAddress, kind: "buy" }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`POST /sync/api/offers ${res.status}: ${text.slice(0, 300)}`);
  return { ...(JSON.parse(text) as { offerId: string; tokens: string; night: string }), shieldedAddress };
}

/** Build a CANCEL/refund offer (TOKENX → NIGHT) with the connected injected wallet + POST it.
    The operator settles it immediately via the contract's `cancel` circuit. Injected-only:
    the local seed wallet's refund path stays the operator `cancel` (api.cancel). */
async function clientPostCancel(totalToken: bigint, contractAddress?: string): Promise<{
  shieldedAddress?: string;
}> {
  const eng = await import("@midnight-preorder/engine/browser");
  const { getActiveWallet } = await import("./walletStore");
  const cfg = await eng.fetchMidnightConfig(contractAddress);
  const aw = getActiveWallet();
  if (aw?.kind !== "injected") throw new Error("refund requires the browser wallet (Lace)");
  // The cancel offer is TOKENX-input only; the node computes the NIGHT refund (price·tokens) from
  // the indexed campaign and the operator settles it via the contract's `cancel` circuit, which
  // refunds the NIGHT to your shielded coin key.
  const provenTxHex = await eng.buildCancelOfferViaConnector(aw.wallet, cfg.contractAddress, totalToken);
  const res = await fetch("/sync/api/offers", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tokens: Number(totalToken), provenTx: provenTxHex, buyerAddress: aw.wallet.shieldedAddress, contractAddress: cfg.contractAddress, kind: "cancel" }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`POST /sync/api/offers ${res.status}: ${text.slice(0, 300)}`);
  return { shieldedAddress: aw.wallet.shieldedAddress };
}

export const presaleClient: PresaleClient = {
  async getState(signal): Promise<HarnessState> {
    let campaign: Campaign | null = null;
    let contractAddress: string | null = null;
    try {
      const row = await getJson<Record<string, unknown>>("/api/campaign", signal);
      campaign = mapCampaign(row);
      contractAddress = (row?.contract_address as string) ?? null;
    } catch {
      // The sync-node may not have indexed a contract yet — surface an empty state,
      // not a crash. (useHarnessState will still show "connected" via the fetch.)
      campaign = null;
    }
    // Holdings are NOT in this snapshot — they're read per-contract from the buyer's
    // persistent wallet (see useBuyer + walletStore.readWalletHoldings), since a buyer
    // owns one wallet whose TOKENX balance is per-contract.
    return { contractAddress, campaign, wallets: [], offers: [], exchanges: [], cancels: [], withdrawals: [] };
  },

  // Operator actions run on the harness, so surface ITS progress stream (deploy /
  // Start-90%-flow / withdraw logs) in the drawer.
  subscribeEvents: (onEvent, onError) => harnessSubscribe(onEvent, onError),

  // Multi-presale registry — same sync-node endpoints regardless of mode.
  listCampaigns: (signal) => listCampaigns(signal),
  trackContract: (address) => trackContract(address),

  /** Bring up a real local Midnight wallet (facade mode) on the configured network.
      Lazy-imports the heavy SDK so it never touches the harness/demo bundle. */
  async connectWallet(opts?: { seed?: string }): Promise<unknown> {
    const { fetchMidnightConfig, connectLocalWallet } = await import("@midnight-preorder/engine/browser");
    const cfg = await fetchMidnightConfig();
    return connectLocalWallet(cfg, opts);
  },

  /** Read + decode the contract ledger directly via the browser SDK (no wallet). */
  async readChainLedger(): Promise<unknown> {
    const { fetchMidnightConfig, readContractLedger } = await import("@midnight-preorder/engine/browser");
    return readContractLedger(await fetchMidnightConfig());
  },

  /** Connect a wallet + join the deployed contract; returns the available circuits. */
  async joinContract(opts?: { seed?: string }): Promise<unknown> {
    const { fetchMidnightConfig, connectLocalWallet, joinContract } = await import("@midnight-preorder/engine/browser");
    const cfg = await fetchMidnightConfig();
    const wallet = await connectLocalWallet(cfg, opts);
    const { contract } = await joinContract(wallet, cfg);
    return {
      contractAddress: cfg.contractAddress,
      shieldedAddress: wallet.shieldedAddress,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      circuits: Object.keys((contract as any).callTx ?? {}),
    };
  },

  /** Buyer purchase (chain mode): build + prove + submit a client-side exchange against
      the given contract (defaults to the boot contract). */
  async buy(qty: number, contractAddress?: string): Promise<unknown> {
    return clientExchange(BigInt(qty), contractAddress);
  },

  /** Buyer commit (pre-90% gated): build + prove the buyer's OWN offer client-side and
      POST the serialized bytes to the operator, which accumulates it and merges it into
      the gated exchange at the 90% batch. */
  async postOffer(qty: number, contractAddress?: string): Promise<unknown> {
    return clientPostOffer(BigInt(qty), contractAddress);
  },

  /** Buyer refund (injected wallet): POST a TOKENX→NIGHT cancel offer; operator settles it
      immediately via the `cancel` circuit. */
  async postCancel(qty: number, contractAddress?: string): Promise<unknown> {
    return clientPostCancel(BigInt(qty), contractAddress);
  },

  /** Signal/diagnostic alias of buy (used by headless probes). */
  async tryExchange(opts?: { totalToken?: number }): Promise<unknown> {
    return clientExchange(BigInt(opts?.totalToken ?? 1));
  },

  // ── operator / intermediary actions: driven by the harness for now ───────────
  // Until the zswap state-machine service exists, the operator IS the harness: deploy,
  // seed simulated buyers, the manual "Start 90% flow" batch (exchange), withdraw, and
  // cancel route to the harness API. Buyers still self-serve their own `buy` on-chain.
  deploy: (body) => api.deploy(body),
  walletsBatch: (body) => api.walletsBatch(body),
  createWallet: (body) => api.createWallet(body),
  fundWallet: (id, body) => api.fundWallet(id, body),
  buildOffers: (body) => api.buildOffers(body),
  exchange: (walletIds) => api.exchange(walletIds),
  cancel: (walletIds) => api.cancel(walletIds),
  withdraw: () => api.withdraw(),
};
