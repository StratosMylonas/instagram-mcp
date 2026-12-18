import { loadDotenv } from '../config/load-dotenv.js';
import { LOG_LEVELS, type LogLevel } from '../config/environment.js';
import pino from 'pino';

loadDotenv();

const requested = process.env.LOG_LEVEL?.trim().toLowerCase() ?? '';
const level: LogLevel = (LOG_LEVELS as readonly string[]).includes(requested)
  ? (requested as LogLevel)
  : 'info';

/** Stderr only. stdout is the MCP JSON-RPC channel. */
export const logger = pino(
  {
    level,
    redact: {
      paths: [
        'accessToken',
        'access_token',
        'authorization',
        'headers.authorization',
        'err.config.headers.Authorization',
        'err.config.headers.authorization',
      ],
      censor: '[REDACTED]',
    },
  },
  pino.destination({ fd: 2, sync: true }),
);

export interface AppLogger {
  info(obj: object, msg?: string): void;
  warn(obj: object, msg?: string): void;
  error(obj: object, msg?: string): void;
  debug(obj: object, msg?: string): void;
}

export function asAppLogger(log: Pick<pino.Logger, 'info' | 'warn' | 'error' | 'debug'>): AppLogger {
  return {
    info(obj, msg) {
      log.info(obj, msg);
    },
    warn(obj, msg) {
      log.warn(obj, msg);
    },
    error(obj, msg) {
      log.error(obj, msg);
    },
    debug(obj, msg) {
      log.debug(obj, msg);
    },
  };
}

export const silentLogger: AppLogger = {
  info() {},
  warn() {},
  error() {},
  debug() {},
};
