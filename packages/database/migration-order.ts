import type { DBMigrations } from "@effectstream/runtime";
import databaseSql from "./migrations/000-init.sql" with { type: "text" };
import trackedContractsSql from "./migrations/001-tracked-contracts.sql" with { type: "text" };
import livenessSetsSql from "./migrations/002-liveness-sets.sql" with { type: "text" };
import decimalsSql from "./migrations/003-decimals.sql" with { type: "text" };
import tokenSymbolSql from "./migrations/004-token-symbol.sql" with { type: "text" };
import deployerSql from "./migrations/005-deployer.sql" with { type: "text" };
import offersSql from "./migrations/006-offers.sql" with { type: "text" };
import batchStateSql from "./migrations/007-batch-state.sql" with { type: "text" };

export const migrationTable: DBMigrations[] = [
  {
    name: "000-init.sql",
    sql: databaseSql,
  },
  {
    name: "001-tracked-contracts.sql",
    sql: trackedContractsSql,
  },
  {
    name: "002-liveness-sets.sql",
    sql: livenessSetsSql,
  },
  {
    name: "003-decimals.sql",
    sql: decimalsSql,
  },
  {
    name: "004-token-symbol.sql",
    sql: tokenSymbolSql,
  },
  {
    name: "005-deployer.sql",
    sql: deployerSql,
  },
  {
    name: "006-offers.sql",
    sql: offersSql,
  },
  {
    name: "007-batch-state.sql",
    sql: batchStateSql,
  },
];
