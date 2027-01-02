import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import path from "node:path";
import { sanitizeClientErrorText } from "../lib/clientErrorPrivacy.ts";

const root = process.cwd();
const source = (relativePath: string) => readFile(path.join(root, relativePath), "utf8");

test("client error text redacts URLs, query data, credentials, and common PII and stays bounded", () => {
  const output = sanitizeClientErrorText(
    "Request https://example.test/private?token=secret#part failed for jane@example.test; Bearer abcdefghijklmnop; password=hunter2; call +1 (212) 555-0199",
    240,
  );
  assert.doesNotMatch(output, /https?:\/\/|example\.test|private|secret|#part|jane@example\.test|abcdefghijklmnop|hunter2|555-0199/);
  assert.match(output, /\[url\]/);
  assert.match(output, /\[email\]/);
  assert.match(output, /\[phone\]/);
  assert.ok(output.length <= 240);
});

test("client error reporter sends only compact allowlisted fields to a same-origin endpoint", async () => {
  const reporter = await source("lib/errorReporter.ts");
  assert.match(reporter, /fetch\("\/api\/client-errors"/);
  assert.match(reporter, /credentials:\s*"same-origin"/);
  assert.match(reporter, /keepalive:\s*true/);
  assert.match(reporter, /window\.addEventListener\("error"/);
  assert.match(reporter, /window\.addEventListener\("unhandledrejection"/);
  assert.match(reporter, /type:\s*"manual_report"/);
  assert.match(reporter, /sanitizeClientErrorText\(payload\.message,\s*240\)/);
  assert.match(reporter, /sanitizeClientErrorText\(payload\.stack,\s*1_200\)/);
  assert.doesNotMatch(reporter, /window\.location\.(?:href|search|hash)|filename:|timestamp:|JSON\.stringify\(value\)/);
  assert.match(reporter, /\.catch\(\(\) => safeFallback\(\)\)/);
});

test("client error endpoint validates, bounds, rate-limits, and logs only sanitized allowlisted data", async () => {
  const route = await source("app/api/client-errors/route.ts");
  assert.match(route, /enforceApiRateLimit\(req,\s*"client-error"/);
  assert.match(route, /MAX_CLIENT_ERROR_REQUEST_BYTES\s*=\s*4_096/);
  assert.match(route, /parseJsonBodyLimited\(req,\s*MAX_CLIENT_ERROR_REQUEST_BYTES\)/);
  assert.match(route, /ALLOWED_TYPES/);
  assert.match(route, /sanitizeClientErrorText\(candidate\.message/);
  assert.match(route, /sanitizeClientErrorText\(candidate\.stack/);
  assert.match(route, /console\.info\(JSON\.stringify\(event\)\)/);
  assert.match(route, /source:\s*"client-error"/);
  assert.doesNotMatch(route, /getCurrentUser|window\.location|req\.url|searchParams|console\.error\([^)]*req/);
  assert.match(route, /new NextResponse\(null,\s*\{\s*status:\s*204/);
});
