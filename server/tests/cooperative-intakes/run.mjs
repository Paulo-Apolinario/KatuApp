// Runs exclusively against a new, disposable local database; no .env loading.
import { createRequire } from "node:module";
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const require = createRequire(path.resolve(process.env.KATUA_VALIDATION_TOOLS || "../../../validation-tools", "package.json"));
const { PGlite } = require("@electric-sql/pglite");
const { PGLiteSocketServer } = require("@electric-sql/pglite-socket");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ddl = spawnSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "diff", "--from-empty", "--to-schema-datamodel", "prisma/schema.prisma", "--script"], {
  cwd: root, encoding: "utf8", env: { ...process.env, DATABASE_URL: "postgresql://127.0.0.1/disposable" },
});
if (ddl.status) throw Error(ddl.stderr);
const db = await PGlite.create();
const server = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 54347, maxConnections: 1 });
try {
  await db.exec(ddl.stdout);
  // Prisma schema diff omits SQL-only checks: reproduce the deployed allowlist.
  const legacyChecks = readFileSync(path.join(root, "prisma/migrations/20261030020000_stock_movement_history/migration.sql"), "utf8").split("-- Keep movement evidence valid even for writes outside the API.")[1];
  if(!legacyChecks)throw Error("Missing production stock checks");
  await db.exec(legacyChecks);
  const before = await db.query("SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conname='WasteStockMovement_kind_check'");
  if(String(before.rows[0]?.definition).includes("FIELD_IN"))throw Error("Legacy allowlist unexpectedly permits field input");
  await db.exec('CREATE TEMP TABLE field_movement_probe (LIKE "WasteStockMovement" INCLUDING DEFAULTS INCLUDING CONSTRAINTS)');
  let rejected=false;
  try {await db.exec(`INSERT INTO field_movement_probe (id,"cooperativeId","lotId","operationId","operationHash",kind,quantity,unit,"actorUserId",before,after) VALUES ('probe','probe','probe','probe','probe','FIELD_IN',1,'KG','probe','{}','{}')`);}catch(e){if(e.code!=="23514")throw e;rejected=true;}
  if(!rejected)throw Error("FIELD_IN did not reproduce the deployed constraint failure");
  await db.exec('DROP TABLE field_movement_probe');
  console.log("PASS: FIELD_IN reproduces SQL 23514 against the deployed pre-fix constraint");
  await db.exec(readFileSync(path.join(root, "prisma/migrations/20261204130000_field_stock_movement_kinds/migration.sql"), "utf8"));
  console.log("PASS: legacy deployed stock constraints reproduced and incoming-kind migration applied");
  await db.exec(readFileSync(path.join(root,"prisma/migrations/20261204150000_historical_stock_entries/migration.sql"),"utf8"));
  await server.start();
  const child = spawn(process.execPath, ["--import", "tsx", "tests/cooperative-intakes/integration.ts"], {
    cwd: root, stdio: "inherit", env: { ...process.env, DATABASE_URL: "postgresql://postgres:postgres@127.0.0.1:54347/postgres?connection_limit=1", JWT_SECRET: "cooperative-intakes-disposable-local-secret", NODE_ENV: "test", APP_ENV: "local", LOG_LEVEL: "silent", KATUA_INTAKES_TEST: "1" },
  });
  process.exitCode = await new Promise((resolve, reject) => { child.once("exit", resolve); child.once("error", reject); });
} finally { await server.stop(); await db.close(); }
