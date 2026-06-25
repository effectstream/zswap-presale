import {
  deployMidnightContract,
  type DeployConfig,
} from "@effectstream/midnight-contracts/deploy";
import { midnightNetworkConfig } from "@effectstream/midnight-contracts/midnight-env";
import {
  PreorderContract,
  type PreorderPrivateState,
  createWitnesses,
} from "./contract-preorder/src/index.ts";
import { exit } from "@effectstream/utils/runtime";

// ── Presale parameters (env-overridable) ──
// price      = NIGHT per 1 TOKENX
// target     = N: total TOKENX the sale issues
// nightMode  = released (1, owner may withdraw after lock) | locked (0, frozen forever)
// tokenDomain= 32-byte token domain separator; TOKENX color = tokenType(tokenDomain, <deployed address>).
const PRICE = BigInt(process.env.PRESALE_PRICE ?? "10"); // NIGHT per FULL token
const DECIMALS = BigInt(process.env.PRESALE_DECIMALS ?? "8");
const SCALE = 10n ** DECIMALS; // base units per full token
const TARGET_FULL = BigInt(process.env.PRESALE_TARGET ?? "100"); // supply in FULL tokens
const TARGET = TARGET_FULL * SCALE; // N in BASE units
const THRESHOLD90 = (TARGET * 90n) / 100n;
const NIGHT_MODE = (process.env.PRESALE_NIGHT_MODE ?? "released").toLowerCase() === "locked" ? 0n : 1n;
const tokenDomainHex = (process.env.PRESALE_TOKEN_DOMAIN ?? "08".repeat(32)).replace(/^0x/, "");
const TOKEN_DOMAIN = Uint8Array.from(
  (tokenDomainHex.match(/.{2}/g) ?? []).map((b) => parseInt(b, 16)),
);
if (TOKEN_DOMAIN.length !== 32) {
  console.error(`PRESALE_TOKEN_DOMAIN must be 32 bytes (64 hex chars), got ${TOKEN_DOMAIN.length}`);
  exit(1);
}
// Human-readable TOKENX name baked onto the contract ledger (Opaque<"string">). Default Batata.
const TOKEN_NAME = (process.env.PRESALE_TOKEN_NAME ?? "Batata").trim() || "Batata";

// Per-deploy role secrets + public salt. The constructor commits to these
// (persistentHash([authSalt, secret])). The BOOT deploy does NOT need to share
// these with the harness — the harness redeploys via /api/deploy and generates +
// stores its own secrets for the real flow. Throwaway secrets are fine here.
const intermediarySecret = crypto.getRandomValues(new Uint8Array(32));
const ownerSecret = crypto.getRandomValues(new Uint8Array(32));
const authSalt = crypto.getRandomValues(new Uint8Array(32));

const config: DeployConfig = {
  contractName: "contract-preorder",
  contractFileName: "contract-preorder.json",
  contractClass: PreorderContract.Contract,
  witnesses: createWitnesses(intermediarySecret, ownerSecret),
  privateStateId: "preorderPrivateState",
  initialPrivateState: { intermediarySecret, ownerSecret } as PreorderPrivateState,
  privateStateStoreName: "preorder-private-state",
  // initialState(ctx, initTokenDomain, initPrice, initDecimals, initScale, initTarget, initThreshold90, initAuthSalt, initNightMode, initTokenName) — see contract index.d.ts.
  deployArgs: [TOKEN_DOMAIN, PRICE, DECIMALS, SCALE, TARGET, THRESHOLD90, authSalt, NIGHT_MODE, TOKEN_NAME],
};

console.log("Deploying ZSwapPresale:", {
  price: PRICE.toString() + " NIGHT/full",
  decimals: DECIMALS.toString(),
  supplyFull: TARGET_FULL.toString(),
  targetBase: TARGET.toString(),
  threshold90: THRESHOLD90.toString(),
  nightMode: NIGHT_MODE.toString(),
  tokenDomain: tokenDomainHex,
  tokenName: TOKEN_NAME,
});
console.log("Network config:", midnightNetworkConfig);

deployMidnightContract(config, midnightNetworkConfig)
  .then(() => {
    console.log("Deployment successful");
    exit(0);
  })
  .catch((e: unknown) => {
    console.error("Deployment failed:", e);
    exit(1);
  });
