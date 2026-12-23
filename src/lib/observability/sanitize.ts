const SECRET_PATTERNS: RegExp[] = [
  /sk-[A-Za-z0-9_-]{8,}/g,
  /AIza[0-9A-Za-z_-]{16,}/g,
  /gsk_[A-Za-z0-9_-]{8,}/g,
  /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
];

const MOBILE_PATTERN = /(?<!\d)(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g;

const SENSITIVE_ATTRIBUTE_KEY =
  /(api[_-]?key|secret|token|authorization|cookie|password|credential)/i;
const MOBILE_ATTRIBUTE_KEY = /(mobile|phone|contact)/i;

export function maskMobile(input: string): string {
  const digits = input.replace(/\D/g, "");
  let mobile = digits;
  if (mobile.length === 12 && mobile.startsWith("91")) mobile = mobile.slice(2);
  if (mobile.length === 11 && mobile.startsWith("0")) mobile = mobile.slice(1);
  if (mobile.length === 10 && /^[6-9]\d{9}$/.test(mobile)) {
    return `${mobile.slice(0, 2)}****${mobile.slice(6)}`;
  }
  if (digits.length <= 4) return digits.length > 0 ? "[REDACTED]" : "";
  return `${digits.slice(0, 2)}****${digits.slice(-2)}`;
}

export function sanitizeString(input: string): string {
  let value = input;
  for (const pattern of SECRET_PATTERNS) {
    value = value.replace(pattern, "[REDACTED_KEY]");
  }
  value = value.replace(MOBILE_PATTERN, (match) => maskMobile(match));
  return value;
}

export function sanitizeError(error: unknown): string {
  if (error instanceof Error) {
    return sanitizeString(error.message || error.name);
  }
  return sanitizeString(String(error));
}

function sanitizeAttributeValue(value: unknown): string | number | boolean {
  if (typeof value === "string") return sanitizeString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  try {
    return sanitizeString(JSON.stringify(value));
  } catch {
    return "[unserializable]";
  }
}

export function sanitizeAttributes(
  attributes: Record<string, unknown>,
): Record<string, string | number | boolean> {
  const sanitized: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (value === undefined || value === null) continue;

    if (SENSITIVE_ATTRIBUTE_KEY.test(key)) {
      sanitized[key] = "[REDACTED_KEY]";
      continue;
    }

    if (MOBILE_ATTRIBUTE_KEY.test(key)) {
      if (typeof value === "string") {
        sanitized[key] = maskMobile(value);
      } else {
        sanitized[key] = "[REDACTED]";
      }
      continue;
    }

    sanitized[key] = sanitizeAttributeValue(value);
  }
  return sanitized;
}
