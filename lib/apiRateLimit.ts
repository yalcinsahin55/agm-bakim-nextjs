import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getClientIp } from "@/lib/rate-limit";
import { checkDistributedRateLimit, checkDistributedRateLimitBatch } from "@/lib/redisRateLimit";
import { getRateLimitFailureMode } from "@/lib/rateLimitPolicy";

function retryAfterSeconds(resetAt: number, fallbackMs: number): number {
  const remainingMs = resetAt - Date.now();
  return Math.max(1, Math.ceil(Math.max(remainingMs, fallbackMs) / 1000));
}

export async function enforceApiRateLimit(
  req: NextRequest,
  scope: string,
  limit: number,
  windowMs: number,
  identity?: string,
): Promise<NextResponse | null> {
  const identifier = identity?.trim() || getClientIp(req);
  const result = await checkDistributedRateLimit(
    { scope, identifier, limit, windowMs },
    getRateLimitFailureMode(scope),
  );

  if (result.infrastructureFailure) {
    return NextResponse.json(
      { error: "İstek koruma servisi geçici olarak kullanılamıyor. Lütfen biraz sonra tekrar deneyin." },
      {
        status: 503,
        headers: {
          "Retry-After": String(retryAfterSeconds(result.resetAt, 2000)),
          "X-RateLimit-Remaining": "0",
        },
      },
    );
  }

  if (result.ok) return null;

  const retryAfter = retryAfterSeconds(result.resetAt, result.retryAfterMs);
  return NextResponse.json(
    { error: "Çok fazla istek gönderildi. Lütfen biraz sonra tekrar deneyin." },
    {
      status: 429,
      headers: {
        "Retry-After": String(retryAfter),
        "X-RateLimit-Limit": String(result.limit),
        "X-RateLimit-Remaining": "0",
        "X-RateLimit-Reset": String(Math.ceil(result.resetAt / 1000)),
      },
    },
  );
}

export async function enforceCompositeRateLimit(
  req: NextRequest,
  requests: Array<{ scope: string; limit: number; windowMs: number; identity?: string }>,
): Promise<NextResponse | null> {
  const normalized = requests.map((request) => ({
    scope: request.scope,
    limit: request.limit,
    windowMs: request.windowMs,
    identifier: request.identity?.trim() || getClientIp(req),
  }));
  const result = await checkDistributedRateLimitBatch(normalized, "fail-closed");

  if (result.infrastructureFailure) {
    return NextResponse.json(
      { error: "İstek koruma servisi geçici olarak kullanılamıyor. Lütfen biraz sonra tekrar deneyin." },
      {
        status: 503,
        headers: {
          "Retry-After": String(retryAfterSeconds(result.resetAt, 2000)),
          "X-RateLimit-Remaining": "0",
        },
      },
    );
  }
  if (result.ok) return null;

  return NextResponse.json(
    { error: "Çok fazla deneme. Lütfen biraz sonra tekrar deneyin." },
    {
      status: 429,
      headers: {
        "Retry-After": String(retryAfterSeconds(result.resetAt, result.retryAfterMs)),
        "X-RateLimit-Limit": String(result.limit),
        "X-RateLimit-Remaining": "0",
        "X-RateLimit-Reset": String(Math.ceil(result.resetAt / 1000)),
      },
    },
  );
}
