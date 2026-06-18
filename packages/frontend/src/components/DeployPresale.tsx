import { useCallback, useState } from "react";
import { usePresaleClient } from "../client/context";
import { useAction } from "../hooks/useAction";
import type { DeployBody, DeployResult, HarnessState } from "../types";
import { Icon } from "./icons";
import { ActionStatus } from "./primitives";

const sleep = (ms: number) => new Promise<void>((res) => setTimeout(res, ms));

/**
 * Creator action — deploy a new presale. Lives in the "My Presales" section (the
 * reference's creator flow). The harness backs a single on-chain contract, so
 * deploying replaces the current sale.
 */
export function DeployPresale({ state, refresh }: { state: HarnessState | null; refresh: () => void }) {
  const campaign = state?.campaign;
  const deployed = Boolean(state?.contractAddress);
  const [price, setPrice] = useState(campaign?.price || 10);
  const [target, setTarget] = useState(campaign?.targetTokens || 100);
  const [nightReleased, setNightReleased] = useState(campaign ? campaign.nightMode === 1 : true);
  const [tokenName, setTokenName] = useState("");
  const [tracked, setTracked] = useState<boolean | null>(null);
  const client = usePresaleClient();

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
            await client.trackContract(addr);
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
    [client],
  );
  const deploy = useAction(deployAndTrack, refresh);

  return (
    <section className="zs-card pcard">
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
        <Icon.spark style={{ color: "var(--accent)" }} />
        <span className="pcard__name" style={{ fontSize: 17 }}>Deploy a presale</span>
      </div>
      <p className="pcard__desc" style={{ margin: "6px 0 14px" }}>
        Launch a fixed-price, shielded sale on Midnight — set the price, supply, NIGHT mode and token name.
        {deployed ? " Deploying replaces the current on-chain sale." : ""}
      </p>

      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          void deploy.run({ price, target, nightReleased, tokenName: tokenName.trim() || undefined });
        }}
      >
        <div className="form__row">
          <label>
            Price (NIGHT/token)
            <input type="number" min={1} value={price} onChange={(e) => setPrice(+e.target.value)} />
          </label>
          <label>
            Total supply (N)
            <input type="number" min={1} value={target} onChange={(e) => setTarget(+e.target.value)} />
          </label>
        </div>
        <div className="form__row">
          <label className="form__grow">
            NIGHT mode
            <select value={nightReleased ? "released" : "locked"} onChange={(e) => setNightReleased(e.target.value === "released")}>
              <option value="released">Released — presale (owner can withdraw)</option>
              <option value="locked">Locked — pump.fun (NIGHT stays in vault)</option>
            </select>
          </label>
          <label>
            Token name
            <input type="text" value={tokenName} placeholder="Batata" onChange={(e) => setTokenName(e.target.value)} />
          </label>
        </div>
        <div className="form__actions">
          <button type="submit" className="zs-btn zs-btn--primary zs-btn--sm" disabled={deploy.pending}>
            <Icon.spark /> {deploy.pending ? "Deploying…" : "Deploy presale"}
          </button>
          <ActionStatus
            pending={deploy.pending}
            error={deploy.error}
            ok={deploy.result ? (tracked === false ? "Deployed — appearing in Explore shortly" : "Deployed & tracked in Explore") : null}
          />
        </div>
      </form>
    </section>
  );
}
