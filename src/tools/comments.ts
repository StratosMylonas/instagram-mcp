import { isCommentReplyEnabled, type AppConfig } from '../config/environment.js';
import type { InstagramClient } from '../instagram/instagram-client.js';
import type { CommentsPage } from '../instagram/instagram-types.js';
import { RequestValidationError, ToolDisabledError } from '../utils/errors.js';
import type { GetCommentsInput, ReplyToCommentInput } from '../utils/validation.js';

export const GET_COMMENTS_DESCRIPTION =
  'Read comments on one media object owned by the authenticated Instagram professional account. Returns comment id, text, timestamp, username when available, like_count when the API returns it, hidden state, and up to three replies. Results are top-level comments. The API maximum page size is 50, so limit cannot exceed 50. Requires instagram_business_manage_comments to read comment text and usernames. Read-only.';

export const REPLY_TO_COMMENT_DESCRIPTION =
  'OPTIONAL WRITE. Registered only when INSTAGRAM_ENABLE_WRITE_TOOLS and INSTAGRAM_ENABLE_COMMENT_REPLIES are both true. Posts one public reply to an existing comment with POST /{comment-id}/replies. Call this only when the user has explicitly asked to send this exact reply. Never invent a reply and send it on your own. Never use this to reply automatically. Instagram accepts public replies on top-level comments of regular posts and Reels. Hidden comments, live video comments, and some nested replies are rejected by the API. Requires instagram_business_manage_comments.';

const MAX_REPLY_LENGTH = 2200;

export async function getComments(
  client: InstagramClient,
  input: GetCommentsInput,
): Promise<CommentsPage & { note: string }> {
  const page = await client.getComments(input.media_id, input.limit ?? 20);
  return {
    ...page,
    note: 'Top-level comments only. replies contains up to 3 replies when Instagram returns them. username and like_count are included only when present. The API returns at most 50 comments per request.',
  };
}

export async function replyToComment(
  client: InstagramClient,
  config: Pick<AppConfig, 'enableWriteTools' | 'enableCommentReplies'>,
  input: ReplyToCommentInput,
): Promise<{ comment_id: string; reply_id: string; note: string }> {
  if (!isCommentReplyEnabled(config)) {
    throw new ToolDisabledError(
      'instagram_reply_to_comment is disabled. Set INSTAGRAM_ENABLE_WRITE_TOOLS=true and INSTAGRAM_ENABLE_COMMENT_REPLIES=true, then restart the MCP server. Replies are never sent unless this tool is called, and it is off by default.',
    );
  }

  const message = input.message.trim();
  if (message.length === 0 || message.length > MAX_REPLY_LENGTH) {
    throw new RequestValidationError(`message must be between 1 and ${MAX_REPLY_LENGTH} characters.`);
  }

  const created = await client.replyToComment(input.comment_id, message);
  return {
    comment_id: input.comment_id,
    reply_id: created.id,
    note: 'Instagram accepted the public reply. This server only sends a reply when this tool is explicitly called.',
  };
}
