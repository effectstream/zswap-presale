// BIP39 mnemonic support for the built-in wallet.
//
// The wallet's keys derive from a seed via HDWallet.fromSeed (facade.ts). For CROSS-WALLET
// compatibility — loading the same 24-word phrase into a standards-compliant Midnight wallet (Lace)
// and getting the SAME shielded address — the phrase->seed bridge must be the standard BIP39 PBKDF2
// seed (`mnemonicToSeed`, 64 bytes, empty passphrase), NOT the raw 32-byte entropy. (Entropy was
// tried first and produced a DIFFERENT address in Lace, confirming the PBKDF2 path is correct.)
// Generation + validation reuse the wallet-SDK's MnemonicUtils so the wordlist/strength match.
import { mnemonicToSeedSync } from "@scure/bip39";
import { generateMnemonicWords, joinMnemonicWords, validateMnemonic as sdkValidate } from "@midnight-ntwrk/wallet-sdk-hd";

const toHex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const norm = (m: string): string => m.trim().replace(/\s+/g, " ").toLowerCase();

/** A fresh 24-word BIP39 mnemonic (256-bit) — the wallet's backup phrase. */
export function generateMnemonic(): string {
  return joinMnemonicWords(generateMnemonicWords(256));
}

/** The seed (hex) HDWallet.fromSeed consumes for a phrase = the standard BIP39 PBKDF2 seed (64 bytes,
    empty passphrase) — the derivation a standards-compliant Midnight wallet uses for the same phrase. */
export function mnemonicToSeedHex(mnemonic: string): string {
  return toHex(mnemonicToSeedSync(norm(mnemonic)));
}

/** True if `mnemonic` is a valid BIP39 phrase (checksum + wordlist). */
export function isValidMnemonic(mnemonic: string): boolean {
  return sdkValidate(norm(mnemonic));
}
