import type { DBMigrations } from "@effectstream/runtime";
import databaseSql from "./migrations/000-init.sql" with { type: "text" };
import trackedContractsSql from "./migrations/001-tracked-contracts.sql" with { type: "text" };

export const migrationTable: DBMigrations[] = [
  {
    name: "000-init.sql",
    sql: databaseSql,
  },
  {
    name: "001-tracked-contracts.sql",
    sql: trackedContractsSql,
  },
];
