import { redactSecrets } from '../utils/errors.js';

export type InstagramErrorKind =
  | 'auth'
  | 'permission'
  | 'rate_limit'
  | 'invalid_request'
  | 'not_found'
  | 'transient'
  | 'timeout'
  | 'invalid_response'
  | 'unknown';

export interface InstagramApiErrorOptions {
  message: string;
  kind: InstagramErrorKind;
  status: number;
  code?: number;
  subcode?: number;
  retryable: boolean;
  retryAfterMs?: number;
}

export class InstagramApiError extends Error {
  readonly kind: InstagramErrorKind;
  readonly status: number;
  readonly code?: number;
  readonly subcode?: number;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;

  constructor(options: InstagramApiErrorOptions) {
    super(redactSecrets(options.message));
    this.name = 'InstagramApiError';
    this.kind = options.kind;
    this.status = options.status;
    this.retryable = options.retryable;
    if (options.code !== undefined) {
      this.code = options.code;
    }
    if (options.subcode !== undefined) {
      this.subcode = options.subcode;
    }
    if (options.retryAfterMs !== undefined) {
      this.retryAfterMs = options.retryAfterMs;
    }
  }

  toSafeString(): string {
    const code = this.code === undefined ? '' : `, code ${this.code}`;
    const base = `Instagram API ${this.kind} error (HTTP ${this.status}${code}): ${this.message}`;
    if (this.kind === 'auth') {
      return `${base} The access token was rejected. It may have expired or been revoked, or it does not match the API host: IGAA tokens use graph.instagram.com and EAA tokens use graph.facebook.com (see INSTAGRAM_LOGIN_TYPE). This server does not refresh tokens. Generate a new token and update the environment.`;
    }
    if (this.kind === 'permission') {
      return `${base} The token is missing a permission or the account is not a professional account added to the Meta app. Instagram Login needs instagram_business_basic, instagram_business_manage_insights, and instagram_business_manage_comments. Unified login needs instagram_basic, instagram_manage_insights, and instagram_manage_comments.`;
    }
    if (this.kind === 'rate_limit') {
      return `${base} Wait before retrying, or request a smaller page.`;
    }
    if (this.kind === 'timeout') {
      return `${base} The Instagram API did not respond in time.`;
    }
    return base;
  }
}

export function classifyGraphError(
  status: number,
  code?: number,
  isTransient?: boolean,
): { kind: InstagramErrorKind; retryable: boolean } {
  if (code === 190 || code === 102 || code === 463 || status === 401) {
    return { kind: 'auth', retryable: false };
  }
  if (code === 10 || code === 200 || code === 230 || code === 294 || status === 403) {
    return { kind: 'permission', retryable: false };
  }
  if (code === 4 || code === 17 || code === 32 || code === 613 || status === 429) {
    return { kind: 'rate_limit', retryable: true };
  }
  if (code === 100 || code === 210 || status === 400) {
    return { kind: 'invalid_request', retryable: false };
  }
  if (status === 404 || code === 24 || code === 803) {
    return { kind: 'not_found', retryable: false };
  }
  if (status >= 500 || status === 408 || code === 1 || code === 2 || isTransient === true) {
    return { kind: 'transient', retryable: true };
  }
  return { kind: 'unknown', retryable: false };
}

export function isUnsupportedFieldError(error: InstagramApiError): boolean {
  return error.kind === 'invalid_request' && /field/i.test(error.message);
}
