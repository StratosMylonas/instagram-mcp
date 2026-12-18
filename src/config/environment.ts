import { ConfigurationError } from '../utils/errors.js';

/** Graph version documented by Meta for Instagram API with Instagram Login at implementation time. */
export const DEFAULT_GRAPH_API_VERSION = 'v27.0';

export const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;

const API_VERSION_PATTERN = /^v\d+\.\d+$/;
const INSTAGRAM_ID_PATTERN = /^[0-9]{5,32}$/;

export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

export type LogLevel = (typeof LOG_LEVELS)[number];

/**
 * instagram: Instagram API with Instagram Login (IGAA tokens, graph.instagram.com).
 * unified: Instagram API with Unified Login (EAA tokens, graph.facebook.com).
 */
export const LOGIN_TYPES = ['instagram', 'unified'] as const;

export type LoginType = (typeof LOGIN_TYPES)[number];

export interface AppConfig {
  accessToken: string;
  userId: string;
  apiVersion: string;
  loginType: LoginType;
  enableWriteTools: boolean;
  enableCommentReplies: boolean;
  logLevel: LogLevel;
  requestTimeoutMs: number;
}

export function loadEnvironment(env: NodeJS.ProcessEnv): AppConfig {
  const token = env.INSTAGRAM_ACCESS_TOKEN?.trim() ?? '';
  const userId = env.INSTAGRAM_USER_ID?.trim() ?? '';
  const missing: string[] = [];

  if (token.length === 0) {
    missing.push('INSTAGRAM_ACCESS_TOKEN');
  }
  if (userId.length === 0) {
    missing.push('INSTAGRAM_USER_ID');
  }
  if (missing.length > 0) {
    throw new ConfigurationError(
      [
        `Missing required environment variable(s): ${missing.join(', ')}.`,
        'Copy .env.example to .env in the project root.',
        'Generate a token in the Meta App Dashboard under the Instagram API setup page (Generate access tokens).',
        'INSTAGRAM_USER_ID is the numeric professional account id shown under the account on that page, not a username.',
        'This server does not refresh tokens. Replace an expired token manually.',
      ].join('\n'),
    );
  }

  if (!INSTAGRAM_ID_PATTERN.test(userId)) {
    throw new ConfigurationError(
      'INSTAGRAM_USER_ID must be the numeric Instagram professional account id (5-32 digits). Usernames are not accepted. Copy the number shown under the account in the App Dashboard, or read user_id from GET /me?fields=user_id,username on graph.instagram.com (not the app-scoped id field).',
    );
  }

  const versionRaw = env.INSTAGRAM_GRAPH_API_VERSION?.trim() ?? '';
  const apiVersion = versionRaw.length === 0 ? DEFAULT_GRAPH_API_VERSION : versionRaw;
  if (!API_VERSION_PATTERN.test(apiVersion)) {
    throw new ConfigurationError(
      `INSTAGRAM_GRAPH_API_VERSION must look like ${DEFAULT_GRAPH_API_VERSION}. The server does not guess a version from Meta at runtime.`,
    );
  }

  const timeoutRaw = env.INSTAGRAM_REQUEST_TIMEOUT_MS?.trim() ?? '';
  const requestTimeoutMs = timeoutRaw.length === 0 ? DEFAULT_REQUEST_TIMEOUT_MS : parseTimeout(timeoutRaw);

  return {
    accessToken: token,
    userId,
    apiVersion,
    loginType: parseLoginType(env.INSTAGRAM_LOGIN_TYPE, token),
    enableWriteTools: parseFlag(env.INSTAGRAM_ENABLE_WRITE_TOOLS, 'INSTAGRAM_ENABLE_WRITE_TOOLS'),
    enableCommentReplies: parseFlag(env.INSTAGRAM_ENABLE_COMMENT_REPLIES, 'INSTAGRAM_ENABLE_COMMENT_REPLIES'),
    logLevel: parseLogLevel(env.LOG_LEVEL),
    requestTimeoutMs,
  };
}

export function isCommentReplyEnabled(
  config: Pick<AppConfig, 'enableWriteTools' | 'enableCommentReplies'>,
): boolean {
  return config.enableWriteTools && config.enableCommentReplies;
}

function parseLoginType(value: string | undefined, token: string): LoginType {
  const normalized = value?.trim().toLowerCase() ?? '';
  if (normalized === '' || normalized === 'auto') {
    return token.startsWith('EAA') ? 'unified' : 'instagram';
  }
  if ((LOGIN_TYPES as readonly string[]).includes(normalized)) {
    return normalized as LoginType;
  }
  throw new ConfigurationError('INSTAGRAM_LOGIN_TYPE must be auto, instagram, or unified.');
}

function parseFlag(value: string | undefined, name: string): boolean {
  if (value === undefined || value.trim() === '') {
    return false;
  }
  const normalized = value.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1') {
    return true;
  }
  if (normalized === 'false' || normalized === '0') {
    return false;
  }
  throw new ConfigurationError(`${name} must be true or false.`);
}

function parseLogLevel(value: string | undefined): LogLevel {
  if (value === undefined || value.trim() === '') {
    return 'info';
  }
  const normalized = value.trim().toLowerCase();
  if ((LOG_LEVELS as readonly string[]).includes(normalized)) {
    return normalized as LogLevel;
  }
  throw new ConfigurationError(`LOG_LEVEL must be one of: ${LOG_LEVELS.join(', ')}.`);
}

function parseTimeout(value: string): number {
  if (!/^[0-9]+$/.test(value)) {
    throw new ConfigurationError('INSTAGRAM_REQUEST_TIMEOUT_MS must be an integer number of milliseconds.');
  }
  const parsed = Number(value);
  if (parsed < 1_000 || parsed > 60_000) {
    throw new ConfigurationError('INSTAGRAM_REQUEST_TIMEOUT_MS must be between 1000 and 60000.');
  }
  return parsed;
}
