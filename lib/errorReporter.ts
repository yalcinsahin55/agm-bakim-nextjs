"use client";

import { sanitizeClientErrorText } from "@/lib/clientErrorPrivacy";

type ErrorEventType = "window_error" | "unhandled_rejection" | "manual_report";
type ErrorEventPayload = {
  type: ErrorEventType;
  message: string;
  stack?: string;
  line?: number;
  column?: number;
};

let initialized = false;
let fallbackInProgress = false;

function safeErrorMessage(value: unknown): string {
  if (typeof value === "string") return sanitizeClientErrorText(value, 240) || "Client error";
  if (value instanceof Error) {
    return sanitizeClientErrorText(value.message || value.name, 240) || "Client error";
  }
  if (value === null || ["number", "boolean", "bigint"].includes(typeof value)) {
    return sanitizeClientErrorText(String(value), 240) || "Client error";
  }
  // Avoid serializing arbitrary rejection objects that can contain private data or getters.
  return "Non-Error rejection";
}

function safeStack(value: unknown): string | undefined {
  if (!(value instanceof Error) || typeof value.stack !== "string") return undefined;
  const sanitized = sanitizeClientErrorText(value.stack, 1_200);
  return sanitized || undefined;
}

function safeFallback(): void {
  if (fallbackInProgress) return;
  fallbackInProgress = true;
  try {
    // Constant-only warning: never recurse through reportError or include raw input.
    console.warn("[client-error] report delivery failed");
  } catch {
    // Reporting must never interfere with application error handling.
  } finally {
    fallbackInProgress = false;
  }
}

function report(payload: ErrorEventPayload): void {
  try {
    if (typeof window === "undefined" || typeof fetch !== "function") return;
    const body = {
      type: payload.type,
      message: sanitizeClientErrorText(payload.message, 240) || "Client error",
      ...(payload.stack ? { stack: sanitizeClientErrorText(payload.stack, 1_200) } : {}),
      ...(Number.isSafeInteger(payload.line) && payload.line! >= 0 ? { line: payload.line } : {}),
      ...(Number.isSafeInteger(payload.column) && payload.column! >= 0 ? { column: payload.column } : {}),
    };
    void fetch("/api/client-errors", {
      method: "POST",
      credentials: "same-origin",
      keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => safeFallback());
  } catch {
    safeFallback();
  }
}

/** Install lightweight global error and unhandled-rejection reporting once. */
export function initErrorReporter(): void {
  if (typeof window === "undefined" || initialized) return;
  initialized = true;

  window.addEventListener("error", (event: ErrorEvent) => {
    try {
      report({
        type: "window_error",
        message: safeErrorMessage(event.message),
        stack: safeStack(event.error),
        line: event.lineno,
        column: event.colno,
      });
    } catch {
      safeFallback();
    }
  });

  window.addEventListener("unhandledrejection", (event: PromiseRejectionEvent) => {
    try {
      report({
        type: "unhandled_rejection",
        message: safeErrorMessage(event.reason),
        stack: safeStack(event.reason),
      });
    } catch {
      safeFallback();
    }
  });
}

/** Report a handled error without sending caller context or page location. */
export function reportError(error: unknown, _context?: string): void {
  try {
    report({
      type: "manual_report",
      message: safeErrorMessage(error),
      stack: safeStack(error),
    });
  } catch {
    safeFallback();
  }
}
