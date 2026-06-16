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
    builds + proves + submits the segment-0 construction via the balancer. Gate-free /
    post-90% (pre-90% needs the operator intermediary). On undeployed the operator funds
    the persistent wallet's seed with the exact coin (dev faucet); on real networks the
    buyer funds it via the public faucet. */
async function clientExchange(totalToken: bigint, contractAddress?: string): Promise<{
  txHash: string;
  totalToken: string;
  totalNight: string;
  shieldedAddress?: string;
  tokens?: string;
}> {
  const { fetchMidnightConfig, readContractLedger, buildProveSubmitExchange, waitForExactNightCoin, readHoldings } =
    await import("@midnight-preorder/engine/browser");
  const { getWallet } = await import("./walletStore");
  // Target the selected contract (defaults to the boot contract when omitted) so a
  // buyer can purchase any tracked presale, not just the node's boot one.
  const cfg = await fetchMidnightConfig(contractAddress);
  const ledger = await readContractLedger(cfg);
  const price = BigInt(ledger?.price ?? "0");
  const totalNight = price * totalToken;

  // The persistent browser wallet (same seed across buys; TOKENX accumulates in it).
  const wallet = await getWallet(cfg);

  // Dev faucet (undeployed): the operator funds the persistent wallet's seed with the
  // exact NIGHT coin the segment-0 construction spends. On real networks the wallet is
  // already funded (public faucet), so a failure here is non-fatal — try the buy anyway.
  try {
    const fundRes = await fetch("/api/fund-seed", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ seed: wallet.seed, night: totalNight.toString() }),
    });
    if (!fundRes.ok && cfg.networkId === "undeployed") {
      throw new Error(`fund-seed ${fundRes.status}: ${(await fundRes.text()).slice(0, 200)}`);
    }
  } catch (e) {
    if (cfg.networkId === "undeployed") throw e;
    /* real network: rely on the buyer's own faucet-funded balance */
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await waitForExactNightCoin((wallet as any).walletFacade, totalNight, 180_000);

  const res = await buildProveSubmitExchange(wallet, cfg, totalToken, totalNight);
  const held = await readHoldings(wallet, cfg.contractAddress).catch(() => ({ tokens: 0n }));
  return {
    ...res,
    shieldedAddress: wallet.shieldedAddress,
    totalToken: totalToken.toString(),
    totalNight: totalNight.toString(),
    tokens: held.tokens.toString(),
  };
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
