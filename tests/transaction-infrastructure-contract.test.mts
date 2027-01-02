import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import path from "node:path";
import { getRateLimitFailureMode } from "../lib/rateLimitPolicy.ts";
import { MongoTransactionsUnavailableError } from "../lib/mongoTransactions.ts";

const root = process.cwd();
const source = (relativePath: string): Promise<string> => readFile(path.join(root, relativePath), "utf8");

test("grouped record audit insertion is atomic when transactions are available", async () => {
  const recordCreate = await source("app/api/records/_lib/recordCreate.ts");
  const audit = await source("lib/audit.ts");
  const indexBootstrap = recordCreate.indexOf("await ensureAppIndexes(db)");
  const transactionStart = recordCreate.indexOf("const session = transactionSupported ? mongoClient.startSession() : undefined");
  const transactionalAudit = recordCreate.indexOf("await writeAuditLog(db, { ...createAuditInput(), session })");
  const transactionCall = recordCreate.indexOf("await session.withTransaction(groupedWrite)");

  assert.ok(indexBootstrap >= 0 && indexBootstrap < transactionStart, "indexes must be bootstrapped before the transaction session starts");
  assert.ok(transactionalAudit > transactionStart && transactionalAudit < transactionCall, "audit insertion must run inside groupedWrite before commit");
  assert.match(audit, /if \(!input\.session\) await ensureAppIndexes\(db\)/, "audit inserts in transactions must not try index creation within the transaction");
  assert.match(audit, /input\.session \? \{ session: input\.session \}/, "audit insert must receive the same session");
  assert.match(recordCreate, /if \(!session\)[\s\S]*?await writeAuditLog\(db, createAuditInput\(\)\)[\s\S]*?catch \(auditError\)[\s\S]*?kayıt oluşturuldu/u, "non-transactional local fallback must not turn an already-committed record into an error response solely due to audit failure");
});

test("production without Mongo transaction support returns a sanitized SERVICE_UNAVAILABLE response", async () => {
  const recordCreate = await source("app/api/records/_lib/recordCreate.ts");
  const transactions = await source("lib/mongoTransactions.ts");
  assert.match(recordCreate, /if \(!transactionSupported && requiresMongoTransactions\(\)\)\s*\{\s*throw new MongoTransactionsUnavailableError\(\);/);
  assert.match(recordCreate, /code: "SERVICE_UNAVAILABLE"/);
  assert.match(recordCreate, /\{ status: 503 \}/);
  assert.match(recordCreate, /error instanceof MongoTransactionsUnavailableError/);
  assert.match(transactions, /MongoDB transactions are required but unavailable/u);
  assert.doesNotMatch(recordCreate, /JSON\.stringify\(error\)|error\.message/);
  assert.equal(new MongoTransactionsUnavailableError().name, "MongoTransactionsUnavailableError");
  assert.match(transactions, /return \(process\.env\.VERCEL_ENV \|\| process\.env\.NODE_ENV\) === "production"/);
});

test("critical mutation scopes fail closed while intentionally noncritical scopes may use local fallback", async () => {
  const criticalScopes = [
    "plans-write",
    "engine-update",
    "engine-delete",
    "engine-hours-update",
    "engine-history-update",
    "user-delete",
    "oil-analysis-create",
  ];
  for (const scope of criticalScopes) assert.equal(getRateLimitFailureMode(scope), "fail-closed", `${scope} must fail closed`);

  const intentionallyNoncritical = ["notifications-refresh", "notifications-read-all", "notification-read", "assistant-logo"];
  for (const scope of intentionallyNoncritical) assert.equal(getRateLimitFailureMode(scope), "local-fallback", `${scope} should retain local fallback`);

  const [plans, engines, users, hours, engineHistory, oilAnalysis, redisPolicy] = await Promise.all([
    source("app/api/plans/route.ts"),
    source("app/api/engines/[id]/route.ts"),
    source("app/api/users/[id]/route.ts"),
    source("app/api/engines/hours/route.ts"),
    source("app/api/engines/[id]/history/route.ts"),
    source("app/api/oil-analyses/route.ts"),
    source("lib/redisRateLimit.ts"),
  ]);
  assert.match(plans, /"plans-write"/);
  assert.match(engines, /"engine-update"/);
  assert.match(engines, /"engine-delete"/);
  assert.match(users, /"user-delete"/);
  assert.match(hours, /"engine-hours-update"/);
  assert.match(engineHistory, /"engine-history-update"/);
  assert.match(oilAnalysis, /"oil-analysis-create"/);
  assert.match(redisPolicy, /failureMode === "fail-closed" && \(process\.env\.NODE_ENV === "production" \|\| Boolean\(process\.env\.VERCEL_ENV\)\)/);
  assert.match(redisPolicy, /localE2EOverride/);
});
