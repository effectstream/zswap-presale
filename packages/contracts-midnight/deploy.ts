import {
  deployMidnightContract,
  type DeployConfig,
} from "@effectstream/midnight-contracts/deploy";
import { midnightNetworkConfig } from "@effectstream/midnight-contracts/midnight-env";
import {
  PreorderContract,
  type PreorderPrivateState,
  witnesses,
} from "./contract-preorder/src/index.ts";
import { exit } from "@effectstream/utils/runtime";

// ── Campaign parameters (env-overridable) ──
// price    = NIGHT per 1 ticket
// target   = N: total tickets the campaign will sell
// domain   = 32-byte token domain separator; the ticket color is
//            tokenType(domain, <deployed address>). Buyers derive against the SAME bytes.
const PRICE = BigInt(process.env.PREORDER_PRICE ?? "10");
const TARGET = BigInt(process.env.PREORDER_TARGET ?? "100");
const domainHex = (process.env.PREORDER_DOMAIN ?? "07".repeat(32)).replace(/^0x/, "");
const DOMAIN = Uint8Array.from(
  (domainHex.match(/.{2}/g) ?? []).map((b) => parseInt(b, 16)),
);
if (DOMAIN.length !== 32) {
  console.error(`PREORDER_DOMAIN must be 32 bytes (64 hex chars), got ${DOMAIN.length}`);
  exit(1);
}
// Token (redeemed) domain separator — token color = tokenType(tokenDomain, addr). Distinct from the ticket domain.
const tokenDomainHex = (process.env.PREORDER_TOKEN_DOMAIN ?? "08".repeat(32)).replace(/^0x/, "");
const TOKEN_DOMAIN = Uint8Array.from(
  (tokenDomainHex.match(/.{2}/g) ?? []).map((b) => parseInt(b, 16)),
);
if (TOKEN_DOMAIN.length !== 32) {
  console.error(`PREORDER_TOKEN_DOMAIN must be 32 bytes (64 hex chars), got ${TOKEN_DOMAIN.length}`);
  exit(1);
}
// Human-readable names baked onto the contract ledger (Opaque<"string">), so any
// actor reading the contract knows what it sells. Defaults: Batata / Ticket-Batata.
const TOKEN_NAME = (process.env.PREORDER_TOKEN_NAME ?? "Batata").trim() || "Batata";
const TICKET_NAME = (process.env.PREORDER_TICKET_NAME ?? `Ticket-${TOKEN_NAME}`).trim() || `Ticket-${TOKEN_NAME}`;

const config: DeployConfig = {
  contractName: "contract-preorder",
  contractFileName: "contract-preorder.json",
  contractClass: PreorderContract.Contract,
  witnesses,
  privateStateId: "preorderPrivateState",
  initialPrivateState: {} as PreorderPrivateState,
  privateStateStoreName: "preorder-private-state",
  // initialState(ctx, initPrice, initDomain, initTarget, initTokenDomain, initTicketName, initTokenName) — see contract index.d.ts.
  deployArgs: [PRICE, DOMAIN, TARGET, TOKEN_DOMAIN, TICKET_NAME, TOKEN_NAME],
};

console.log("Deploying PreorderSettlement:", {
  price: PRICE.toString(),
  target: TARGET.toString(),
  domain: domainHex,
  ticketName: TICKET_NAME,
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
