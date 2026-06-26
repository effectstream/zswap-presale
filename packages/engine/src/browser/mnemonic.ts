// BIP39 mnemonic support for the built-in wallet.
//
// The wallet's keys derive from a 32-byte seed via HDWallet.fromSeed (facade.ts). A 24-word BIP39
// mnemonic encodes exactly 32 bytes of ENTROPY, and the SDK's own generateRandomSeed() also returns
// 32 bytes — so the canonical phrase→seed bridge is the mnemonic's ENTROPY (not the 64-byte PBKDF2
// `mnemonicToSeed`). This keeps the seed at 32 bytes and should match how a standards-compliant
// Midnight wallet (e.g. Lace) derives the same keys from the same phrase. Generation + validation
// reuse the wallet-SDK's own MnemonicUtils so the wordlist/strength match Midnight exactly.
import { mnemonicToEntropy, entropyToMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { generateMnemonicWords, joinMnemonicWords, validateMnemonic as sdkValidate } from "@midnight-ntwrk/wallet-sdk-hd";

const toHex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const fromHex = (h: string): Uint8Array => {
  const s = h.startsWith("0x") ? h.slice(2) : h;
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
};
const norm = (m: string): string => m.trim().replace(/\s+/g, " ").toLowerCase();

/** A fresh 24-word BIP39 mnemonic (256-bit) — the wallet's backup phrase. */
export function generateMnemonic(): string {
  return joinMnemonicWords(generateMnemonicWords(256));
}

/** The 32-byte seed (hex) HDWallet.fromSeed consumes for a phrase = the mnemonic's BIP39 entropy. */
export function mnemonicToSeedHex(mnemonic: string): string {
  return toHex(mnemonicToEntropy(norm(mnemonic), wordlist));
}

/** The 24-word phrase for an existing 32-byte hex seed (lets a legacy seed-only wallet show a phrase). */
export function seedHexToMnemonic(seedHex: string): string {
  return entropyToMnemonic(fromHex(seedHex), wordlist);
}

/** True if `mnemonic` is a valid BIP39 phrase (checksum + wordlist). */
export function isValidMnemonic(mnemonic: string): boolean {
  return sdkValidate(norm(mnemonic));
}
