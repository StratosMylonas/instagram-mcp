const SECRET_PATTERNS: readonly RegExp[] = [
  /access_token=[^&\s]+/gi,
  /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
  /\b(?:IGAA|IGQW|EAAG|EAA|IGQ)[A-Za-z0-9_\-]{6,}\b/g,
];

/** Remove token-shaped substrings from text that might be logged or returned to the MCP client. */
export function redactSecrets(text: string): string {
  let redacted = text;
  for (const pattern of SECRET_PATTERNS) {
    redacted = redacted.replace(pattern, (match) => {
      if (match.toLowerCase().startsWith('access_token=')) {
        return 'access_token=[REDACTED]';
      }
      if (match.toLowerCase().startsWith('bearer ')) {
        return 'Bearer [REDACTED]';
      }
      return '[REDACTED]';
    });
  }
  return redacted;
}

export class ConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigurationError';
  }
}

export class RequestValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RequestValidationError';
  }
}

export class ToolDisabledError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ToolDisabledError';
  }
}

export interface ToolTextResult {
  [key: string]: unknown;
  content: [{ type: 'text'; text: string }];
  isError?: boolean;
}

export function jsonResult(value: unknown): ToolTextResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
  };
}

export function errorResult(error: unknown): ToolTextResult {
  return {
    isError: true,
    content: [{ type: 'text', text: toSafeToolMessage(error) }],
  };
}

export function toSafeToolMessage(error: unknown): string {
  if (
    error instanceof ConfigurationError ||
    error instanceof RequestValidationError ||
    error instanceof ToolDisabledError
  ) {
    return redactSecrets(error.message);
  }
  if (isSafeApiError(error)) {
    return error.toSafeString();
  }
  return 'Unexpected error while calling Instagram. Details were written to the server log.';
}

function isSafeApiError(error: unknown): error is { toSafeString(): string } {
  return (
    typeof error === 'object' &&
    error !== null &&
    'toSafeString' in error &&
    typeof error.toSafeString === 'function'
  );
}
