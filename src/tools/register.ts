import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { isCommentReplyEnabled, type AppConfig } from '../config/environment.js';
import { StaticAccessTokenProvider } from '../instagram/instagram-auth.js';
import { InstagramClient } from '../instagram/instagram-client.js';
import { InstagramApiError } from '../instagram/instagram-errors.js';
import { errorResult, jsonResult, RequestValidationError, ToolDisabledError } from '../utils/errors.js';
import { asAppLogger, logger } from '../utils/logger.js';
import {
  accountInsightsInput,
  getCommentsInput,
  getMediaInput,
  listMediaInput,
  mediaInsightsInput,
  performanceInput,
  replyToCommentInput,
} from '../utils/validation.js';
import { replyToComment, GET_COMMENTS_DESCRIPTION, getComments, REPLY_TO_COMMENT_DESCRIPTION } from './comments.js';
import { ACCOUNT_INSIGHTS_DESCRIPTION, getAccountInsights, getMediaInsights, MEDIA_INSIGHTS_DESCRIPTION } from './insights.js';
import { GET_MEDIA_DESCRIPTION, getMedia, LIST_MEDIA_DESCRIPTION, listMedia } from './media.js';
import { getMediaPerformance, MEDIA_PERFORMANCE_DESCRIPTION } from './performance.js';
import { GET_PROFILE_DESCRIPTION, getProfile } from './profile.js';

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

export function createMcpServer(config: AppConfig): McpServer {
  const server = new McpServer({ name: 'instagram-mcp', version: '0.1.0' });
  const client = new InstagramClient({
    tokenProvider: new StaticAccessTokenProvider(config.accessToken),
    userId: config.userId,
    apiVersion: config.apiVersion,
    loginType: config.loginType,
    timeoutMs: config.requestTimeoutMs,
    logger: asAppLogger(logger),
  });

  server.registerTool(
    'instagram_get_profile',
    {
      title: 'Get Instagram profile',
      description: GET_PROFILE_DESCRIPTION,
      inputSchema: z.object({}),
      annotations: READ_ONLY,
    },
    async () => run(() => getProfile(client)),
  );

  server.registerTool(
    'instagram_list_media',
    {
      title: 'List Instagram media',
      description: LIST_MEDIA_DESCRIPTION,
      inputSchema: listMediaInput,
      annotations: READ_ONLY,
    },
    async (args) => run(() => listMedia(client, args)),
  );

  server.registerTool(
    'instagram_get_media',
    {
      title: 'Get Instagram media',
      description: GET_MEDIA_DESCRIPTION,
      inputSchema: getMediaInput,
      annotations: READ_ONLY,
    },
    async (args) => run(() => getMedia(client, args)),
  );

  server.registerTool(
    'instagram_get_account_insights',
    {
      title: 'Get Instagram account insights',
      description: ACCOUNT_INSIGHTS_DESCRIPTION,
      inputSchema: accountInsightsInput,
      annotations: READ_ONLY,
    },
    async (args) => run(() => getAccountInsights(client, args)),
  );

  server.registerTool(
    'instagram_get_media_insights',
    {
      title: 'Get Instagram media insights',
      description: MEDIA_INSIGHTS_DESCRIPTION,
      inputSchema: mediaInsightsInput,
      annotations: READ_ONLY,
    },
    async (args) => run(() => getMediaInsights(client, args)),
  );

  server.registerTool(
    'instagram_get_comments',
    {
      title: 'Get Instagram comments',
      description: GET_COMMENTS_DESCRIPTION,
      inputSchema: getCommentsInput,
      annotations: READ_ONLY,
    },
    async (args) => run(() => getComments(client, args)),
  );

  server.registerTool(
    'instagram_get_media_performance',
    {
      title: 'Rank Instagram media performance',
      description: MEDIA_PERFORMANCE_DESCRIPTION,
      inputSchema: performanceInput,
      annotations: READ_ONLY,
    },
    async (args) => run(() => getMediaPerformance(client, args)),
  );

  if (isCommentReplyEnabled(config)) {
    server.registerTool(
      'instagram_reply_to_comment',
      {
        title: 'Reply to Instagram comment',
        description: REPLY_TO_COMMENT_DESCRIPTION,
        inputSchema: replyToCommentInput,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: true,
        },
      },
      async (args) => run(() => replyToComment(client, config, args)),
    );
  }

  return server;
}

async function run<T>(work: () => Promise<T>) {
  try {
    return jsonResult(await work());
  } catch (error) {
    logToolFailure(error);
    return errorResult(error);
  }
}

function logToolFailure(error: unknown): void {
  if (error instanceof RequestValidationError || error instanceof ToolDisabledError) {
    logger.info({ name: error.name }, error.message);
    return;
  }
  if (error instanceof InstagramApiError) {
    logger.error({ kind: error.kind, status: error.status, code: error.code }, 'Instagram tool call failed');
    return;
  }
  if (error instanceof Error) {
    logger.error({ err: error }, 'Instagram tool call failed');
    return;
  }
  logger.error('Instagram tool call failed');
}
