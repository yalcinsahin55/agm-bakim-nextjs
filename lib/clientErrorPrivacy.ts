const URL_PATTERN = /\b(?:https?|wss?|file):\/\/[^\s"'<>]+|\bwww\.[^\s"'<>]+/gi;
const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const BEARER_PATTERN = /\bBearer\s+[^\s,;]+/gi;
const JWT_PATTERN = /\beyJ[a-zA-Z0-9_-]{8,}\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\b/g;
const SENSITIVE_ASSIGNMENT_PATTERN = /\b(password|passwd|secret|token|authorization|cookie|session|api[-_]?key)\b\s*[:=]\s*[^\s,;]+/gi;
const PHONE_PATTERN = /(?<!\w)(?:\+?\d[\d ().-]{7,}\d)(?!\w)/g;
const LONG_TOKEN_PATTERN = /\b[A-Za-z0-9_+/=-]{32,}\b/g;
const QUERY_OR_FRAGMENT_PATTERN = /([?#])[^\s"'<>)]*/g;

/**
 * Reduce an error message or stack to short diagnostic text without URLs,
 * query/fragment data, common credentials, email addresses, or phone numbers.
 * The server applies this again to untrusted request values before logging.
 */
export function sanitizeClientErrorText(value: string, maxLength: number): string {
  return value
    .replace(URL_PATTERN, "[url]")
    .replace(QUERY_OR_FRAGMENT_PATTERN, "?[redacted]")
    .replace(BEARER_PATTERN, "Bearer [redacted]")
    .replace(JWT_PATTERN, "[token]")
    .replace(SENSITIVE_ASSIGNMENT_PATTERN, "$1=[redacted]")
    .replace(EMAIL_PATTERN, "[email]")
    .replace(PHONE_PATTERN, "[phone]")
    .replace(LONG_TOKEN_PATTERN, "[token]")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}
