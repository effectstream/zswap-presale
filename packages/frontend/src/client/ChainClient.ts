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
import type { Campaign, CampaignStatus, HarnessState, NightMode, Wallet } from "../types";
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

/** The real client-side NIGHT→TOKENX exchange: a fresh wallet (funded by the operator
    for the dev stack) builds + proves + submits the segment-0 construction via the
    balancer. Gate-free / post-90% (pre-90% needs the operator intermediary). */
async function clientExchange(totalToken: bigint, contractAddress?: string): Promise<{
  txHash: string;
  totalToken: string;
  totalNight: string;
  walletId?: string;
  shieldedAddress?: string;
}> {
  const { fetchMidnightConfig, connectLocalWallet } = await import("./wallet");
  const { readContractLedger } = await import("./providers");
  const { buildProveSubmitExchange, waitForExactNightCoin } = await import("./exchange-build");
  // Target the selected contract (defaults to the boot contract when omitted) so a
  // buyer can purchase any tracked presale, not just the node's boot one.
  const cfg = await fetchMidnightConfig(contractAddress);
  const ledger = await readContractLedger(cfg);
  const price = BigInt(ledger?.price ?? "0");
  const totalNight = price * totalToken;

  // Operator-funded wallet seed for the dev stack (mainnet: the buyer brings their own).
  const seedRes = await fetch("/api/buyer-seed", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ night: totalNight.toString() }),
  });
  if (!seedRes.ok) throw new Error(`buyer-seed ${seedRes.status}: ${(await seedRes.text()).slice(0, 200)}`);
  const { seed, walletId } = (await seedRes.json()) as { seed: string; walletId?: string };
  const wallet = await connectLocalWallet(cfg, { seed });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await waitForExactNightCoin((wallet as any).walletFacade, totalNight, 180_000);

  const res = await buildProveSubmitExchange(wallet, cfg, totalToken, totalNight);
  return { ...res, walletId, shieldedAddress: wallet.shieldedAddress, totalToken: totalToken.toString(), totalNight: totalNight.toString() };
}

export const chainClient: PresaleClient = {
  mode: "chain",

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
    // Buyer holdings: the connected buyer wallet's LIVE on-chain balance. On the dev
    // stack the wallet is operator-created (/api/buyer-seed) so we read its balance
    // from the harness state; a production client would read the user's own connected
    // wallet facade. useBuyer filters these by the wallet ids it remembers locally.
    let wallets: Wallet[] = [];
    try {
      const res = await fetch("/api/state", { signal });
      if (res.ok) {
        const hs = (await res.json()) as { wallets?: Array<Record<string, unknown>> };
        wallets = (Array.isArray(hs.wallets) ? hs.wallets : [])
          .filter((w) => w.role === "buyer")
          .map((w) => ({
            id: String(w.id),
            label: String(w.label ?? w.id),
            role: "buyer" as const,
            shieldedAddress: String(w.shieldedAddress ?? ""),
            night: num(w.night),
            tokens: num(w.tokens),
          }));
      }
    } catch {
      /* harness state unavailable — no holdings to show */
    }
    return { contractAddress, campaign, wallets, offers: [], exchanges: [], cancels: [], withdrawals: [] };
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
    const { fetchMidnightConfig, connectLocalWallet } = await import("./wallet");
    const cfg = await fetchMidnightConfig();
    return connectLocalWallet(cfg, opts);
  },

  /** Read + decode the contract ledger directly via the browser SDK (no wallet). */
  async readChainLedger(): Promise<unknown> {
    const { fetchMidnightConfig } = await import("./wallet");
    const { readContractLedger } = await import("./providers");
    return readContractLedger(await fetchMidnightConfig());
  },

  /** Connect a wallet + join the deployed contract; returns the available circuits. */
  async joinContract(opts?: { seed?: string }): Promise<unknown> {
    const { fetchMidnightConfig, connectLocalWallet } = await import("./wallet");
    const { joinContract } = await import("./providers");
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
