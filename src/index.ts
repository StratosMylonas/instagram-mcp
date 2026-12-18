#!/usr/bin/env node
import './config/load-dotenv.js';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { isCommentReplyEnabled, loadEnvironment } from './config/environment.js';
import { GRAPH_ORIGINS } from './instagram/instagram-client.js';
import { createMcpServer } from './tools/register.js';
import { ConfigurationError } from './utils/errors.js';
import { logger } from './utils/logger.js';

// stdout is reserved for MCP JSON-RPC. All logs go to stderr through pino.

function main(): void {
  let config;
  try {
    config = loadEnvironment(process.env);
  } catch (error) {
    const message = error instanceof ConfigurationError ? error.message : 'Invalid configuration.';
    logger.error(message);
    process.exit(1);
  }

  logger.info(
    {
      apiVersion: config.apiVersion,
      loginType: config.loginType,
      apiHost: GRAPH_ORIGINS[config.loginType],
      userId: config.userId,
      writeTools: config.enableWriteTools,
      commentReplies: isCommentReplyEnabled(config),
    },
    'Instagram MCP server listening on stdio',
  );

  const handle = serveStdio(() => createMcpServer(config));
  const shutdown = (): void => {
    void handle.close();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main();
