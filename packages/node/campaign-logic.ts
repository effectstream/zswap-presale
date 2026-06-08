// Decode the PrimitiveTypeMidnightGeneric payload (the serialized PreorderSettlement
// ledger) into named campaign fields. The Midnight generic primitive serializes the
// Compact ledger via makeJsonSafe(); field names follow the Compact declaration
// (price, domainSep, targetTickets, status, ticketsMinted, nightReceived,
// settlements, nightVault, vaultInit). We search defensively (camel/snake, nested)
// because the exact envelope shape can vary by SDK version.

export type CampaignSnapshot = {
  price: bigint;
  targetTickets: bigint;
  ticketsMinted: bigint;
  nightReceived: bigint;
  settlements: bigint;
  vaultValue: bigint;
  status: "open" | "complete" | "failed";
  ticketName: string;
  tokenName: string;
};

const STATUS = ["open", "complete", "failed"] as const;

export function decodeCampaignState(payload: unknown): CampaignSnapshot | null {
  const root = toRecord(payload);
  if (!root) return null;

  const price = toBig(root, ["price"]);
  const targetTickets = toBig(root, ["targetTickets", "target_tickets"]);
  const ticketsMinted = toBig(root, ["ticketsMinted", "tickets_minted"]);
  const nightReceived = toBig(root, ["nightReceived", "night_received"]);
  const settlements = toBig(root, ["settlements"]);

  if (
    price === null || targetTickets === null || ticketsMinted === null ||
    nightReceived === null || settlements === null
  ) {
    return null;
  }

  const vaultRec = toRecord(findDeep(root, ["nightVault", "night_vault"]));
  const vaultValue = vaultRec ? (toBig(vaultRec, ["value"]) ?? 0n) : 0n;

  return {
    price,
    targetTickets,
    ticketsMinted,
    nightReceived,
    settlements,
    vaultValue,
    status: decodeStatus(findDeep(root, ["status"])),
    // Opaque<"string"> ledger cells serialize to plain strings via makeJsonSafe();
    // best-effort (default "") so an older/odd envelope never blocks the decode.
    ticketName: toStr(findDeep(root, ["ticketName", "ticket_name"])),
    tokenName: toStr(findDeep(root, ["tokenName", "token_name"])),
  };
}

function toStr(raw: unknown): string {
  if (typeof raw === "string") return raw;
  if (typeof raw === "number" || typeof raw === "bigint") return String(raw);
  return "";
}

function decodeStatus(raw: unknown): "open" | "complete" | "failed" {
  if (typeof raw === "string") {
    const lower = raw.toLowerCase();
    if ((STATUS as readonly string[]).includes(lower)) return lower as any;
    const n = Number(raw);
    if (Number.isInteger(n) && STATUS[n]) return STATUS[n];
  }
  if (typeof raw === "number" && STATUS[raw]) return STATUS[raw];
  if (typeof raw === "bigint" && STATUS[Number(raw)]) return STATUS[Number(raw)];
  return "open";
}

function toRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function toBig(root: Record<string, unknown>, keys: string[]): bigint | null {
  const found = findDeep(root, keys);
  if (found === null || found === undefined) return null;
  if (typeof found === "bigint") return found;
  if (typeof found === "number" && Number.isFinite(found)) return BigInt(found);
  if (typeof found === "string" && found.trim().length > 0) {
    try { return BigInt(found); } catch { return null; }
  }
  return null;
}

function findDeep(value: unknown, keys: string[]): unknown {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  for (const key of keys) if (key in record) return record[key];
  for (const nested of Object.values(record)) {
    if (!nested || typeof nested !== "object") continue;
    const result = findDeep(nested, keys);
    if (result !== null && result !== undefined) return result;
  }
  return null;
}
