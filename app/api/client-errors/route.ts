import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { enforceApiRateLimit } from "@/lib/apiRateLimit";
import { sanitizeClientErrorText } from "@/lib/clientErrorPrivacy";
import { parseJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/requestLimits";

export const dynamic = "force-dynamic";

const MAX_CLIENT_ERROR_REQUEST_BYTES = 4_096;
const MAX_MESSAGE_LENGTH = 240;
const MAX_STACK_LENGTH = 1_200;
const ALLOWED_TYPES = new Set(["window_error", "unhandled_rejection", "manual_report"]);

function jsonError(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const rateLimited = await enforceApiRateLimit(req, "client-error", 20, 60_000);
  if (rateLimited) return rateLimited;

  const contentType = req.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  if (contentType !== "application/json") {
    return jsonError("Unsupported content type.", 415);
  }

  let parsed: Awaited<ReturnType<typeof parseJsonBodyLimited>>;
  try {
    parsed = await parseJsonBodyLimited(req, MAX_CLIENT_ERROR_REQUEST_BYTES);
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return jsonError("Request body too large.", 413);
    return jsonError("Invalid request.", 400);
  }
  if (!parsed.ok) return jsonError(parsed.tooLarge ? "Request body too large." : "Invalid JSON.", parsed.tooLarge ? 413 : 400);

  const input = parsed.value;
  if (!input || typeof input !== "object" || Array.isArray(input)) return jsonError("Invalid event.", 400);
  const candidate = input as Record<string, unknown>;
  if (typeof candidate.type !== "string" || !ALLOWED_TYPES.has(candidate.type)) {
    return jsonError("Invalid event type.", 400);
  }
  if (typeof candidate.message !== "string" || !candidate.message.trim() || candidate.message.length > MAX_MESSAGE_LENGTH) {
    return jsonError("Invalid event message.", 400);
  }
  if (candidate.stack !== undefined && (typeof candidate.stack !== "string" || candidate.stack.length > MAX_STACK_LENGTH)) {
    return jsonError("Invalid event stack.", 400);
  }
  if (candidate.line !== undefined && (!Number.isSafeInteger(candidate.line) || (candidate.line as number) < 0 || (candidate.line as number) > 1_000_000)) {
    return jsonError("Invalid event line.", 400);
  }
  if (candidate.column !== undefined && (!Number.isSafeInteger(candidate.column) || (candidate.column as number) < 0 || (candidate.column as number) > 1_000_000)) {
    return jsonError("Invalid event column.", 400);
  }

  const event = {
    source: "client-error",
    type: candidate.type,
    message: sanitizeClientErrorText(candidate.message, MAX_MESSAGE_LENGTH) || "Client error",
    ...(typeof candidate.stack === "string"
      ? { stack: sanitizeClientErrorText(candidate.stack, MAX_STACK_LENGTH) }
      : {}),
    ...(typeof candidate.line === "number" ? { line: candidate.line } : {}),
    ...(typeof candidate.column === "number" ? { column: candidate.column } : {}),
    receivedAt: new Date().toISOString(),
  };

  try {
    // Server-log only: no external telemetry vendor, user identity, IP, or page URL is included.
    console.info(JSON.stringify(event));
  } catch {
    // Logging failures must not turn this endpoint into a client-side error loop.
  }

  return new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
