import path from "node:path";
import type { OrchestratorConfig } from "@effectstream/orchestrator/config";
import { DbNames, launchPglite } from "@effectstream/orchestrator/launch-pglite";
import {
  launchMidnight,
  MidnightNames,
} from "@effectstream/orchestrator/launch-midnight";

const root = import.meta.dirname!;

const COMPACT_VERSION = "0.30.0";

const compactCheckScript = `
const { execSync } = require("child_process");
try {
  execSync("compact --version", { stdio: "pipe" });
} catch {
  console.error([
    "",
    "ERROR: 'compact' CLI not found.",
    "",
    "Install it with:",
    "  curl --proto '=https' --tlsv1.2 -LsSf https://github.com/midnightntwrk/compact/releases/latest/download/compact-installer.sh | sh",
    "  compact update ${COMPACT_VERSION}",
    "",
  ].join("\\n"));
  process.exit(1);
}
const list = execSync("compact list", { encoding: "utf8" });
if (!list.includes("${COMPACT_VERSION}")) {
  console.error([
    "",
    "ERROR: Compact version ${COMPACT_VERSION} is not installed.",
    "",
    "Install it with:",
    "  compact update ${COMPACT_VERSION}",
    "",
  ].join("\\n"));
  process.exit(1);
}
console.log("compact v${COMPACT_VERSION} is available");
`.trim();

const midnightDeps = [MidnightNames.CONTRACT_DEPLOY];

export default {
  processes: [
    {
      name: "compact-check",
      description: `Check that the Compact compiler (v${COMPACT_VERSION}) is installed`,
      args: ["-e", compactCheckScript],
      waitToExit: true,
      critical: true,
    },

    ...launchPglite(),

    {
      name: "compact-build",
      description: "Compile the PreorderSettlement Compact contract",
      cwd: path.join(root, "packages/contracts-midnight/contract-preorder"),
      args: ["run", "compact"],
      waitToExit: true,
      dependsOn: ["compact-check"],
    },

    ...launchMidnight(
      "@midnight-preorder/contracts-midnight",
      { cwd: path.join(root, "packages/contracts-midnight") },
      {
        env: { MIDNIGHT_STORAGE_PASSWORD: "YourPasswordMy1!" },
        dependsOn: ["compact-build"],
      },
    ),

    {
      name: "sync",
      description: "Preorder sync node — indexes campaign state from the Midnight contract",
      args: ["run", "packages/node/main.dev.ts"],
      waitToExit: false,
      type: "system-dependency",
      env: { PGLITE: "true" },
      dependsOn: [DbNames.PGLITE_WAIT, ...midnightDeps],
    },

    {
      name: "balancer",
      description: "Balancing-adapter batcher — pays DUST fees + submits the operator's proven txs (port 3334)",
      args: ["run", "packages/batcher/batcher.dev.ts"],
      waitToExit: false,
      type: "system-dependency",
      env: { MIDNIGHT_STORAGE_PASSWORD: "YourPasswordMy1!" },
      link: "http://localhost:3334",
      stopProcessAtPort: [3334],
      dependsOn: [...midnightDeps],
    },

    {
      name: "operator",
      description: "Presale operator/intermediary service — deploy, exchange/cancel/withdraw, dev faucet (port 3340)",
      args: ["run", "packages/operator/server.ts"],
      waitToExit: false,
      type: "system-dependency",
      env: { MIDNIGHT_STORAGE_PASSWORD: "YourPasswordMy1!" },
      link: "http://localhost:3340",
      stopProcessAtPort: [3340],
      dependsOn: [...midnightDeps],
    },

    {
      name: "frontend",
      description: "Presale dApp (port 10599); proxies /api → operator :3340, /sync → node, /balancer → batcher",
      cwd: path.join(root, "packages/frontend"),
      args: ["run", "dev"],
      waitToExit: false,
      type: "system-dependency",
      link: "http://localhost:10599",
      stopProcessAtPort: [10599],
      dependsOn: [...midnightDeps],
    },
  ],
} satisfies OrchestratorConfig;
