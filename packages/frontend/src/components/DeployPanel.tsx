import { useState } from "react";
import { api } from "../api";
import { useAction } from "../hooks/useAction";
import type { HarnessState } from "../types";
import { ActionStatus, campaignNames, Card, Mono, Stat } from "./ui";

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
  const [ticketName, setTicketName] = useState("");
  const [tokenName, setTokenName] = useState("");

  const deploy = useAction(api.deploy, onChange);

  return (
    <Card
      title="Deploy Campaign"
      subtitle="Deploy the preorder contract: price (NIGHT per ticket), the ticket target, and the names the minted ticket / redeemable token carry."
      right={deployed ? <span className="pill pill--good">deployed</span> : <span className="pill">not deployed</span>}
    >
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          void deploy.run({
            price,
            target,
            ticketName: ticketName.trim() || undefined,
            tokenName: tokenName.trim() || undefined,
          });
        }}
      >
        <div className="form__row">
          <label>
            Price (NIGHT/ticket)
            <input type="number" min={1} value={price} onChange={(e) => setPrice(+e.target.value)} />
          </label>
          <label>
            Target tickets
            <input type="number" min={1} value={target} onChange={(e) => setTarget(+e.target.value)} />
          </label>
        </div>
        <div className="form__row">
          <label>
            Ticket name
            <input
              type="text"
              value={ticketName}
              placeholder="Ticket-Batata"
              onChange={(e) => setTicketName(e.target.value)}
            />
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
          <Stat label="Target" value={campaign ? campaign.targetTickets.toLocaleString() : "—"} />
          <Stat label="Minted" value={campaign ? campaign.ticketsMinted.toLocaleString() : "—"} />
          <Stat label="Ticket name" value={campaign ? names.ticket : "—"} />
          <Stat label="Token name" value={campaign ? names.token : "—"} />
        </div>
      </div>
    </Card>
  );
}
