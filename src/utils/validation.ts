import * as z from 'zod/v4';
import { ACCOUNT_METRIC_NAMES } from '../instagram/instagram-insights.js';

export const instagramIdSchema = z
  .string()
  .regex(/^[0-9]{5,32}$/)
  .describe('Numeric Instagram id. Do not pass a username or a URL.');

export const cursorSchema = z
  .string()
  .regex(/^[A-Za-z0-9_\-=.]{1,512}$/)
  .describe('Opaque paging cursor returned by a previous call. Never pass a full URL.');

export const listMediaInput = z.object({
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .optional()
    .describe('Page size. Default 10. Maximum 50.'),
  media_type: z
    .enum(['IMAGE', 'VIDEO', 'CAROUSEL_ALBUM'])
    .optional()
    .describe('Keep only this type from the current page. Instagram does not filter the media edge server-side.'),
  after: cursorSchema.optional().describe('Cursor from paging.after on the previous page.'),
});

export const getMediaInput = z.object({
  media_id: instagramIdSchema.describe('Instagram media id.'),
});

export const accountInsightsInput = z.object({
  metrics: z
    .array(z.enum(ACCOUNT_METRIC_NAMES))
    .min(1)
    .max(ACCOUNT_METRIC_NAMES.length)
    .optional()
    .describe(
      'Account metrics to request. Default: reach, views, accounts_engaged, total_interactions. follower_count is a daily series and must be requested alone. viewers, total_views, active_follower_count, follower_demographics_percentage, and impressions are not supported here.',
    ),
  period: z.enum(['day']).optional().describe('Aggregation period. Only day is supported for these metrics.'),
  since: z
    .union([z.number().int().positive(), z.string().min(4).max(40)])
    .optional()
    .describe('Range start as Unix seconds or an ISO-8601 date. Optional.'),
  until: z
    .union([z.number().int().positive(), z.string().min(4).max(40)])
    .optional()
    .describe('Range end as Unix seconds or an ISO-8601 date. Optional. The span cannot exceed 30 days.'),
});

export const mediaInsightsInput = z.object({
  media_id: instagramIdSchema.describe('Instagram media id of a post, Reel, or story you own.'),
});

export const getCommentsInput = z.object({
  media_id: instagramIdSchema.describe('Instagram media id.'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .optional()
    .describe('Page size. Default 20. Maximum 50, which is the Instagram API cap (not 100).'),
});

export const performanceInput = z.object({
  limit: z
    .number()
    .int()
    .min(1)
    .max(25)
    .optional()
    .describe('How many recent media items to load and score. Default 20. Maximum 25, to limit insight API calls.'),
  sort_by: z
    .enum(['reach', 'views', 'likes', 'comments', 'interactions'])
    .optional()
    .describe('Metric used to sort descending. Items missing that metric are listed last and are not treated as zero.'),
});

export const replyToCommentInput = z.object({
  comment_id: instagramIdSchema.describe('Id of the top-level comment to reply to.'),
  message: z
    .string()
    .trim()
    .min(1)
    .max(2200)
    .describe('Exact public reply text to send. Maximum 2200 characters. Do not call this tool unless the user explicitly asked to send this reply.'),
});

export type ListMediaInput = z.infer<typeof listMediaInput>;
export type GetMediaInput = z.infer<typeof getMediaInput>;
export type AccountInsightsInput = z.infer<typeof accountInsightsInput>;
export type MediaInsightsInput = z.infer<typeof mediaInsightsInput>;
export type GetCommentsInput = z.infer<typeof getCommentsInput>;
export type PerformanceInput = z.infer<typeof performanceInput>;
export type ReplyToCommentInput = z.infer<typeof replyToCommentInput>;
