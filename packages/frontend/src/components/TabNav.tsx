import type { Actor } from "./ui";
import { ActorChip } from "./ui";

/** The five actor-perspective tabs in the main pane. */
export type TabId = "deploy" | "wallets" | "exchange" | "cancel" | "withdraw";

interface TabDef {
  id: TabId;
  label: string;
  actor: Actor;
  hint: string;
}

/** Tab order + which actor drives each view (drives the per-tab color accent). */
export const TABS: readonly TabDef[] = [
  { id: "deploy", label: "Deploy", actor: "operator", hint: "Operator deploys the presale contract" },
  { id: "wallets", label: "Wallets", actor: "buyer", hint: "Buyers (and funders) — create, fund, inspect" },
  { id: "exchange", label: "Exchange", actor: "operator", hint: "Intermediary executes NIGHT→TOKENX offers" },
  { id: "cancel", label: "Cancel", actor: "buyer", hint: "Holders return TOKENX for a NIGHT refund" },
  { id: "withdraw", label: "Withdraw", actor: "operator", hint: "Owner drains the vault (released mode)" },
] as const;

/**
 * Actor-tagged tab bar for the main pane. Each tab carries a small actor chip and,
 * when active, an underline/accent in that actor's color. Read-only chain state
 * lives in the right-hand column, not here.
 */
export function TabNav({ active, onSelect }: { active: TabId; onSelect: (id: TabId) => void }) {
  return (
    <nav className="tabs" role="tablist" aria-label="Actor views">
      {TABS.map((t) => {
        const isActive = t.id === active;
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            className={`tab ${isActive ? "tab--active" : ""}`}
            data-actor={t.actor}
            title={t.hint}
            onClick={() => onSelect(t.id)}
          >
            <span className="tab__label">{t.label}</span>
            <ActorChip actor={t.actor} />
          </button>
        );
      })}
    </nav>
  );
}
