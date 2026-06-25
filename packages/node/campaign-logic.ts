// Decode the PrimitiveTypeMidnightGeneric payload (the serialized ZSwapPresale
// ledger) into named campaign fields. The Midnight generic primitive serializes the
// Compact ledger via makeJsonSafe(); field names follow the Compact declaration
// (price, targetTokens, threshold90, nightMode, tokenName, status, tokensSold,
// nightReceived, exchangeCount, cancelCount, nightVault, vaultInit). We search
// defensively (camel/snake, nested) because the exact envelope shape can vary by
// SDK version.

export type CampaignSnapshot = {
  price: bigint;
  targetTokens: bigint;
  threshold90: bigint;
  tokensSold: bigint;
  nightReceived: bigint;
  exchangeCount: bigint;
  cancelCount: bigint;
  nightMode: number; // 0=locked 1=released
  vaultValue: bigint;
  status: "open" | "locked";
  tokenName: string;
  tokenSymbol: string;
};

const STATUS = ["open", "locked"] as const;

export function decodeCampaignState(payload: unknown): CampaignSnapshot | null {
  const root = toRecord(payload);
  if (!root) return null;

  const price = toBig(root, ["price"]);
  const targetTokens = toBig(root, ["targetTokens", "target_tokens"]);
  const tokensSold = toBig(root, ["tokensSold", "tokens_sold"]);
  const nightReceived = toBig(root, ["nightReceived", "night_received"]);
  const exchangeCount = toBig(root, ["exchangeCount", "exchange_count"]);
  const cancelCount = toBig(root, ["cancelCount", "cancel_count"]);

  if (
    price === null || targetTokens === null || tokensSold === null ||
    nightReceived === null || exchangeCount === null || cancelCount === null
  ) {
    return null;
  }

  const vaultRec = toRecord(findDeep(root, ["nightVault", "night_vault"]));
  const vaultValue = vaultRec ? (toBig(vaultRec, ["value"]) ?? 0n) : 0n;

  return {
    price,
    targetTokens,
    threshold90: toBig(root, ["threshold90", "threshold_90"]) ?? 0n,
    tokensSold,
    nightReceived,
    exchangeCount,
    cancelCount,
    nightMode: Number(toBig(root, ["nightMode", "night_mode"]) ?? 0n),
    vaultValue,
    status: decodeStatus(findDeep(root, ["status"])),
    // Opaque<"string"> ledger cells serialize to plain strings via makeJsonSafe();
    // best-effort (default "") so an older/odd envelope never blocks the decode.
    tokenName: toStr(findDeep(root, ["tokenName", "token_name"])),
    tokenSymbol: toStr(findDeep(root, ["tokenSymbol", "token_symbol"])),
  };
}

function toStr(raw: unknown): string {
  if (typeof raw === "string") return raw;
  if (typeof raw === "number" || typeof raw === "bigint") return String(raw);
  return "";
}

function decodeStatus(raw: unknown): "open" | "locked" {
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
