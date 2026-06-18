/**
 * extract-root.ts — read a shielded input's merkle_tree_root from a serialized ZswapInput,
 * ported verbatim-in-spirit from the zswap-da reference (packages/validator/extract-root.ts).
 *
 * The ledger-v8 binding exposes NO root getter (confirmed: ZswapInput has `.nullifier` but
 * not `.merkleTreeRoot`), so we read it from the serialized bytes. `ZswapInput.serialize()`
 * is a `tagged_serialize` ASCII header (`midnight:zswap-input[v2](proof[vN]):` + framing)
 * then the struct body: the 32-byte nullifier, then value_commitment + the contract_address
 * Option (ROOT_GAP_AFTER_NULLIFIER bytes), then a SCALE-encoded run = the root. The run's
 * bytes equal the indexer's `zswapMerkleTreeRoot` byte-for-byte (verified: a recent chain
 * root appears verbatim in a real offer's extracted root — confirmed on our local indexer,
 * which returns the same 66-hex `73…` form), so the extracted hex is directly comparable to
 * a known-roots entry.
 *
 * FAIL-CLOSED: any structural anomaly throws — a wrong extraction yields bytes matching no
 * known root, so the caller rejects the offer rather than ever accepting a bad one.
 */
import { Buffer } from "node:buffer";

const ROOT_GAP_AFTER_NULLIFIER = 33;
const PINNED_INPUT_TAG = "zswap-input[v2]";

export class RootExtractError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RootExtractError";
  }
}

// Total length of a SCALE-compact run from its first byte (serialize/src/util.rs).
function scaleRunLength(firstByte: number): number {
  switch (firstByte & 0b11) {
    case 0b00:
      return 1;
    case 0b01:
      return 2;
    case 0b10:
      return 4;
    default:
      return (firstByte >> 2) + 5; // n-byte form
  }
}

/** Normalize a root (hex string or bytes) to canonical comparison form: lowercase hex, no 0x. */
export function canonicalRootHex(hexOrBytes: string | Uint8Array): string {
  if (typeof hexOrBytes === "string") return hexOrBytes.replace(/^0x/i, "").toLowerCase();
  return Buffer.from(hexOrBytes).toString("hex");
}

/** Extract one shielded input's root as canonical hex (the SCALE run, marker included). */
export function extractInputRoot(input: { serialize(): Uint8Array; nullifier: unknown }): string {
  const ser = Buffer.from(input.serialize());

  // Anchor on the nullifier (cross-checked against the getter): its first occurrence is
  // the struct's first field, right after the ASCII header.
  const nulHex = canonicalRootHex(String(input.nullifier));
  const nul = Buffer.from(nulHex, "hex");
  if (nul.length !== 32) throw new RootExtractError(`unexpected nullifier length ${nul.length}`);
  const nulOff = ser.indexOf(nul);
  if (nulOff < 0) throw new RootExtractError("nullifier not found in serialized input");

  // Require the pinned tag so a serialization-format change is loud, not a silent mis-parse.
  const header = ser.subarray(0, nulOff).toString("latin1");
  if (!header.includes(PINNED_INPUT_TAG)) {
    throw new RootExtractError(`input tag header missing "${PINNED_INPUT_TAG}": ${JSON.stringify(header.slice(0, 64))}`);
  }

  const rootOff = nulOff + 32 + ROOT_GAP_AFTER_NULLIFIER;
  if (rootOff >= ser.length) throw new RootExtractError("root offset past end of input");
  const runLen = scaleRunLength(ser[rootOff]!);
  if (runLen < 1 || runLen > 33 || rootOff + runLen > ser.length) {
    throw new RootExtractError(`implausible root run length ${runLen}`);
  }
  return ser.subarray(rootOff, rootOff + runLen).toString("hex");
}

/** Roots of every shielded INPUT across guaranteed + fallible segments (transients excluded
 *  — their synthesized input carries a blank-tree root, never a real chain root). */
export function extractOfferInputRoots(tx: any): string[] {
  const roots: string[] = [];
  const offers: any[] = [];
  if (tx.guaranteedOffer) offers.push(tx.guaranteedOffer);
  const fallible = tx.fallibleOffer;
  if (fallible && typeof fallible.values === "function") {
    for (const seg of fallible.values()) if (seg) offers.push(seg);
  }
  for (const o of offers) {
    for (const input of o.inputs ?? []) roots.push(extractInputRoot(input));
  }
  return roots;
}
