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
  return 0; // 0 / "locked"
}

/** Map a sync-node `campaign` row (snake_case, see packages/database) to the UI Campaign. */
function mapCampaign(row: Record<string, unknown> | null | undefined): Campaign | null {
  if (!row) return null;
  const name = typeof row.token_name === "string" && row.token_name.trim() !== "" ? row.token_name : undefined;
  // On-chain token amounts are BASE units; the UI works in FULL tokens. Normalize the
  // token COUNTS here (÷ 10^decimals) so every downstream component stays full-token —
  // only the client offer-builders re-multiply by scale. Price/NIGHT are not scaled.
  const decimals = num(row.decimals ?? 8);
  const scale = 10 ** decimals;
  return {
    price: num(row.price),
    decimals,
    targetTokens: num(row.target_tokens) / scale,
    threshold90: num(row.threshold90) / scale,
    tokensSold: num(row.tokens_sold) / scale,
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
  const price = BigInt(ledger?.price ?? "0"); // NIGHT per full token
  const scale = BigInt(ledger?.scale ?? "1"); // base units per full token
  // `totalToken` here is the buyer's qty in FULL tokens. The contract mints base units.
  const totalTokenBase = totalToken * scale;
  const totalNight = price * totalToken;

  // The persistent browser wallet (same seed across buys; TOKENX accumulates in it).
  // It must already hold enough USDMx — minted on demand via the Faucet tab.
  const tokenswapAddress = ledger?.tokenswapAddress ?? "";
  if (!tokenswapAddress) throw new Error("presale has no USDMx payment token configured");
  const wallet = await getWallet(cfg);
  const res = await buildProveSubmitExchange(wallet, cfg, totalTokenBase, totalNight, tokenswapAddress);
  const held = await readHoldings(wallet, cfg.contractAddress).catch(() => ({ tokens: 0n }));
  return {
    ...res,
    shieldedAddress: wallet.shieldedAddressBech32 ?? wallet.shieldedAddress,
    totalToken: totalTokenBase.toString(),
    totalNight: totalNight.toString(),
    tokens: held.tokens.toString(),
  };
}

/** Pre-90% (gated) buyer commit: the persistent browser wallet builds + proves its OWN
    unbalanced NIGHT→TOKENX offer (with change) and POSTs the serialized proven bytes to
    the operator (POST /api/offers). The operator merges it into the gated `exchange` at
    the 90% batch. The buyer spends from its faucet-funded NIGHT; it never holds the
    intermediary secret. */
async function clientPostOffer(totalToken: bigint, contractAddress?: string): Promise<{
  offerId: string;
  tokens: string;
  night: string;
  shieldedAddress?: string;
}> {
  const { fetchMidnightConfig, readContractLedger, buildBuyerOffer } = await import("@midnight-preorder/engine/browser");
  const { getWallet } = await import("./walletStore");
  const cfg = await fetchMidnightConfig(contractAddress);
  const ledger = await readContractLedger(cfg);
  const price = BigInt(ledger?.price ?? "0"); // NIGHT per full token
  const scale = BigInt(ledger?.scale ?? "1"); // base units per full token
  // `totalToken` here is the buyer's qty in FULL tokens. The offer carries base units.
  const totalTokenBase = totalToken * scale;
  const totalNight = price * totalToken;

  const tokenswapAddress = ledger?.tokenswapAddress ?? "";
  if (!tokenswapAddress) throw new Error("presale has no USDMx payment token configured");
  const wallet = await getWallet(cfg);
  const { provenTxHex, shieldedAddress } = await buildBuyerOffer(wallet, cfg, totalTokenBase, totalNight, tokenswapAddress);
  const res = await fetch("/api/offers", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tokens: Number(totalTokenBase), provenTx: provenTxHex, buyerAddress: shieldedAddress }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`POST /api/offers ${res.status}: ${text.slice(0, 300)}`);
  return { ...(JSON.parse(text) as { offerId: string; tokens: string; night: string }), shieldedAddress };
}

export const presaleClient: PresaleClient = {
  async getState(signal): Promise<HarnessState> {
    // The benign "backend up, no campaign indexed yet" case is a 200 with a `null` body
    // (packages/node/api.ts returns `rows[0] ?? null`): getJson resolves to null and we
    // surface an empty state. Genuine failures — sync-node unreachable, 5xx, bad JSON —
    // are deliberately NOT swallowed: they propagate so useHarnessState flips
    // `connected:false` and the dashboard's indicator/banner stay honest, instead of
    // forever reading "Connected" against a backend that's actually down.
    const row = await getJson<Record<string, unknown>>("/api/campaign", signal);
    // Holdings are NOT in this snapshot — they're read per-contract from the buyer's
    // persistent wallet (see useBuyer + walletStore.readWalletHoldings), since a buyer
    // owns one wallet whose TOKENX balance is per-contract.
    return {
      contractAddress: (row?.contract_address as string) ?? null,
      campaign: mapCampaign(row),
      wallets: [],
      offers: [],
      exchanges: [],
      cancels: [],
      withdrawals: [],
    };
  },

  // Operator actions run on the harness, so surface ITS progress stream (deploy /
  // Start-90%-flow / withdraw logs) in the drawer.
  subscribeEvents: (onEvent, onError) => harnessSubscribe(onEvent, onError),

  // Multi-presale registry — same sync-node endpoints regardless of mode.
  listCampaigns: (signal) => listCampaigns(signal),
  trackContract: (address, wallet) => trackContract(address, wallet),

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
