import type { DBMigrations } from "@effectstream/runtime";
import databaseSql from "./migrations/000-init.sql" with { type: "text" };
import trackedContractsSql from "./migrations/001-tracked-contracts.sql" with { type: "text" };
import livenessSetsSql from "./migrations/002-liveness-sets.sql" with { type: "text" };
import decimalsSql from "./migrations/003-decimals.sql" with { type: "text" };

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
];
