import { useCallback, useState } from "react";
import { usePresaleClient } from "../client/context";
import { useWallet } from "../client/WalletContext";
import { useAction } from "../hooks/useAction";
import type { DeployBody, DeployResult, HarnessState } from "../types";
import { Icon } from "./icons";
import { ChainDetails, WithdrawControl } from "./PresaleCard";
import { ActionStatus, CopyText } from "./primitives";

const sleep = (ms: number) => new Promise<void>((res) => setTimeout(res, ms));

/**
 * Creator action — deploy a new presale. Lives in the "My Presales" section (the
 * reference's creator flow). The harness backs a single on-chain contract, so
 * deploying replaces the current sale.
 */
export function DeployPresale({ state, refresh }: { state: HarnessState | null; refresh: () => void }) {
  const deployed = Boolean(state?.contractAddress);
  // The form is collapsed behind a "Deploy a presale" button until the creator opens it.
  const [open, setOpen] = useState(false);
  // Fresh creator-form defaults (not pre-filled from any active sale).
  const [price, setPrice] = useState(1);
  const [target, setTarget] = useState(10_000);
  const [nightReleased, setNightReleased] = useState(true);
  const [tokenName, setTokenName] = useState("");
  const [tokenSymbol, setTokenSymbol] = useState("");
  const [tracked, setTracked] = useState<boolean | null>(null);
  const client = usePresaleClient();
  const wallet = useWallet();
  // The connected browser wallet is recorded as the deployer so this presale shows under
  // "Presales you deployed" in My Presales (empty when deploying without a wallet connected).
  const deployerAddr = wallet.status === "connected" ? wallet.address ?? undefined : undefined;

  // Deploy, then auto-register the new contract with the sync-node so it persists in
  // Explore (the active-contract union only surfaces the *current* sale; tracking adds
  // it to the registry + poller permanently). The indexer can lag a block right after
  // deploy, so retry the POST briefly — it's best-effort either way.
  const deployAndTrack = useCallback(
    async (body: DeployBody): Promise<DeployResult> => {
      setTracked(null);
      const result = await client.deploy(body);
      const addr = result?.contractAddress;
      if (addr) {
        for (let i = 0; i < 5; i++) {
          try {
            await client.trackContract(addr, deployerAddr);
            setTracked(true);
            break;
          } catch {
            if (i < 4) await sleep(1500);
            else setTracked(false);
          }
        }
      }
      return result;
    },
    [client, deployerAddr],
  );
  const deploy = useAction(deployAndTrack, refresh);

  // Live preview of the sale's "Sale settings" page, recomputed from the inputs above —
  // a synthetic, not-yet-deployed campaign (no contract address; runtime counters at 0).
  const previewState: HarnessState = {
    contractAddress: null,
    campaign: {
      price,
      decimals: 8,
      targetTokens: target,
      threshold90: Math.floor((target * 90) / 100),
      tokensSold: 0,
      nightReceived: 0,
      status: 0,
      exchangeCount: 0,
      cancelCount: 0,
      nightMode: nightReleased ? 1 : 0,
      tokenName: tokenName.trim() || undefined,
      tokenSymbol: tokenSymbol.trim() || undefined,
      vaultValue: 0,
    },
    wallets: [],
    offers: [],
    exchanges: [],
    cancels: [],
    withdrawals: [],
  };

  return (
    <section className="zs-card pcard">
      {/* Collapsed by default — the "Deploy a presale" button opens the rest of the form. */}
      <button type="button" className="deploy__head" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <Icon.spark style={{ color: "var(--accent)" }} />
        <span className="pcard__name" style={{ fontSize: 17 }}>Deploy a presale</span>
        <Icon.chevR className="deploy__chev" data-open={open ? "1" : undefined} />
      </button>

      {open ? (
        <>
          <p className="pcard__desc" style={{ margin: "12px 0 14px" }}>
            Launch a fixed-price, shielded sale on Midnight — set the price, supply, USDMx mode, token name and symbol.
            {deployed ? " Deploying replaces the current on-chain sale." : ""}
          </p>

          <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!tokenName.trim()) return;
          // A connected wallet is required — it's stored as the presale's deployer. Without
          // it the track endpoint rejects the contract, so block here + prompt to connect.
          if (!deployerAddr) {
            wallet.setConnectPromptOpen(true);
            return;
          }
          void deploy.run({
            price,
            target,
            nightReleased,
            tokenName: tokenName.trim(),
            tokenSymbol: tokenSymbol.trim() || undefined,
          });
        }}
      >
        <div className="form__row">
          <label className="form__grow">
            USDMx mode
            <select value={nightReleased ? "released" : "locked"} onChange={(e) => setNightReleased(e.target.value === "released")}>
              <option value="released">Unlocked — USDMx is released to the owner when the sale reaches 100%</option>
              <option value="locked">Locked — USDMx stays permanently in the vault</option>
            </select>
          </label>
        </div>
        <div className="form__row">
          <label>
            Price (USDMx / full token)
            <input type="number" min={1} value={price} onChange={(e) => setPrice(+e.target.value)} />
          </label>
          <label>
            Total supply (N, full tokens)
            <input type="number" min={1} value={target} onChange={(e) => setTarget(+e.target.value)} />
          </label>
          <label title="Fixed at 8. 1 full token = 10^8 base units on-chain; all on-chain math is integer.">
            Decimals
            <input type="number" value={8} readOnly disabled />
          </label>
        </div>
        <div className="form__row">
          <label className="form__grow">
            Token name (required)
            <input type="text" value={tokenName} placeholder="e.g. Gate Token" required onChange={(e) => setTokenName(e.target.value)} />
          </label>
          <label>
            Symbol
            <input
              type="text"
              value={tokenSymbol}
              placeholder="e.g. GATE"
              maxLength={12}
              onChange={(e) => setTokenSymbol(e.target.value.toUpperCase())}
            />
          </label>
        </div>

        {/* Live preview of the sale's settings page, computed from the inputs above.
            `preview` hides the runtime counters that are always 0 before deploy. */}
        <div className="deploy__preview">
          <div className="form__title">Sale settings</div>
          <ChainDetails state={previewState} preview />
          <WithdrawControl state={previewState} refresh={refresh} />
        </div>

        <div className="form__actions">
          <button type="submit" className="zs-btn zs-btn--primary zs-btn--sm" disabled={deploy.pending || !tokenName.trim()}>
            <Icon.spark /> {deploy.pending ? "Deploying…" : "Deploy presale"}
          </button>
          <ActionStatus
            pending={deploy.pending}
            error={deploy.error}
            ok={
              deploy.result ? (
                <>
                  {tracked === false ? "Deployed — appearing in Explore shortly" : "Deployed & tracked in Explore"}
                  {deploy.result.contractAddress ? (
                    <>
                      {" · "}
                      <CopyText value={deploy.result.contractAddress} />
                    </>
                  ) : null}
                </>
              ) : null
            }
          />
        </div>
        {!deployerAddr ? (
          <p className="note" style={{ marginTop: 8 }}>
            Connect your wallet (top-right) to deploy — it’s recorded as the presale’s deployer.
          </p>
        ) : null}
          </form>
        </>
      ) : null}
    </section>
  );
}
