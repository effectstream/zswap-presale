import { useState } from "react";
import { api } from "../api";
import { useAction } from "../hooks/useAction";
import type { HarnessState } from "../types";
import { ActionStatus, campaignNames, Card, Mono, Stat, StatusBadge } from "./ui";

export function DeployPanel({
  state,
  onChange,
}: {
  state: HarnessState | null;
  onChange: () => void;
}) {
  const campaign = state?.campaign;
  const deployed = Boolean(state?.contractAddress);
  const names = campaignNames(campaign, true);

  const [price, setPrice] = useState(10);
  const [target, setTarget] = useState(100);
  const [nightReleased, setNightReleased] = useState(false);
  const [tokenName, setTokenName] = useState("");

  const deploy = useAction(api.deploy, onChange);

  return (
    <Card
      title="Deploy Presale"
      subtitle="Deploy the presale contract: price (NIGHT per TOKENX), the token target N, the NIGHT mode (locked = pump.fun / released = owner-withdrawable), and the issued token's name."
      right={deployed ? <span className="pill pill--good">deployed</span> : <span className="pill">not deployed</span>}
    >
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          void deploy.run({
            price,
            target,
            nightReleased,
            tokenName: tokenName.trim() || undefined,
          });
        }}
      >
        <div className="form__row">
          <label>
            Price (NIGHT/TOKENX)
            <input type="number" min={1} value={price} onChange={(e) => setPrice(+e.target.value)} />
          </label>
          <label>
            Target tokens (N)
            <input type="number" min={1} value={target} onChange={(e) => setTarget(+e.target.value)} />
          </label>
        </div>
        <div className="form__row">
          <label className="form__grow">
            NIGHT mode
            <select value={nightReleased ? "released" : "locked"} onChange={(e) => setNightReleased(e.target.value === "released")}>
              <option value="locked">Locked — pump.fun (NIGHT stays in vault)</option>
              <option value="released">Released — presale (owner can withdraw)</option>
            </select>
          </label>
          <label>
            Token name
            <input
              type="text"
              value={tokenName}
              placeholder="Batata"
              onChange={(e) => setTokenName(e.target.value)}
            />
          </label>
        </div>
        <div className="form__actions">
          <button type="submit" disabled={deploy.pending}>
            {deployed ? "Re-deploy" : "Deploy"}
          </button>
          <ActionStatus
            pending={deploy.pending}
            error={deploy.error}
            ok={deploy.result ? "Deployed" : null}
          />
        </div>
      </form>

      <div className="deploy-info">
        <div className="deploy-info__addr">
          <span className="muted">Contract address</span>
          <Mono title={state?.contractAddress ?? undefined}>{state?.contractAddress ?? "—"}</Mono>
        </div>
        <div className="stats stats--compact">
          <Stat label="Price" value={campaign ? `${campaign.price} NIGHT` : "—"} />
          <Stat label="Target (N)" value={campaign ? campaign.targetTokens.toLocaleString() : "—"} />
          <Stat label="90% threshold" value={campaign ? campaign.threshold90.toLocaleString() : "—"} />
          <Stat label="Token name" value={campaign ? names.token : "—"} />
          <Stat label="NIGHT mode" value={campaign ? (campaign.nightMode === 1 ? "Released (presale)" : "Locked (pump.fun)") : "—"} />
          <Stat label="Status" value={campaign ? <StatusBadge status={campaign.status} /> : "—"} />
        </div>
      </div>
    </Card>
  );
}
