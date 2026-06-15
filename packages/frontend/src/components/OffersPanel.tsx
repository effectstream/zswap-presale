import { useMemo, useState } from "react";
import { api } from "../api";
import { useAction } from "../hooks/useAction";
import type { HarnessState } from "../types";
import { ActionStatus, campaignNames, Card, Empty, Mono, shortHash } from "./ui";

export function OffersPanel({
  state,
  onChange,
}: {
  state: HarnessState | null;
  onChange: () => void;
}) {
  const wallets = state?.wallets ?? [];
  const buyers = useMemo(() => wallets.filter((w) => w.role === "buyer"), [wallets]);
  const offers = state?.offers ?? [];
  const pending = offers.filter((o) => o.status === "pending" && o.kind === "exchange");
  const names = campaignNames(state?.campaign, true);

  const walletLabel = useMemo(() => {
    const map = new Map<string, string>();
    for (const w of wallets) map.set(w.id, w.label);
    return map;
  }, [wallets]);

  // Empty selection = build for ALL buyers.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const build = useAction(api.buildOffers, onChange);

  const buildSelected = () => {
    const walletIds = selected.size > 0 ? [...selected] : undefined;
    void build.run({ walletIds });
  };

  return (
    <Card
      title="Build Offers"
      subtitle={`Operator gathers funded buyers and builds their NIGHT→${names.token} ZSwap offers (NIGHT in → self-addressed ${names.token} out). Select buyers, or build for all.`}
      accent="operator"
      right={<span className="pill">{pending.length} pending</span>}
    >
      <div className="offers-controls">
        <div className="chips">
          {buyers.length === 0 ? (
            <span className="muted">No buyer wallets yet.</span>
          ) : (
            buyers.map((w) => (
              <button
                key={w.id}
                type="button"
                className={`chip ${selected.has(w.id) ? "chip--on" : ""}`}
                onClick={() => toggle(w.id)}
                title={`${w.tokens} intended ${names.token} · ${w.night} NIGHT`}
              >
                {w.label} <span className="chip__meta">{w.tokens}t</span>
              </button>
            ))
          )}
        </div>
        <div className="form__actions">
          <button type="button" onClick={buildSelected} disabled={build.pending || buyers.length === 0}>
            Build offers ({selected.size > 0 ? `${selected.size} selected` : "all buyers"})
          </button>
          {selected.size > 0 ? (
            <button type="button" className="btn--ghost" onClick={() => setSelected(new Set())}>
              Clear selection
            </button>
          ) : null}
          <ActionStatus
            pending={build.pending}
            error={build.error}
            ok={build.result ? `Built ${build.result.offers.length}` : null}
          />
        </div>
      </div>

      {pending.length === 0 ? (
        <Empty>No pending offers. Build offers for your buyers above.</Empty>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Offer</th>
                <th>Buyer</th>
                <th className="num">{names.token}</th>
                <th className="num">NIGHT</th>
                <th>Kind</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {pending.map((o) => (
                <tr key={o.id}>
                  <td>
                    <Mono title={o.id}>{shortHash(o.id, 8, 4)}</Mono>
                  </td>
                  <td>{walletLabel.get(o.walletId) ?? o.walletId}</td>
                  <td className="num">{o.tokens.toLocaleString()}</td>
                  <td className="num">{o.night.toLocaleString()}</td>
                  <td>{o.kind}</td>
                  <td>
                    <span className="pill pill--warn">{o.status}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
