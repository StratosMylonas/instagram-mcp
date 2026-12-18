export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export interface InstagramProfile {
  id?: string;
  user_id?: string;
  username?: string;
  name?: string;
  account_type?: string;
  profile_picture_url?: string;
  followers_count?: number;
  follows_count?: number;
  media_count?: number;
  biography?: string;
  website?: string;
}

export type MediaType = 'IMAGE' | 'VIDEO' | 'CAROUSEL_ALBUM';

export interface MediaItem {
  id: string;
  media_type?: string;
  media_product_type?: string;
  caption?: string;
  permalink?: string;
  timestamp?: string;
  like_count?: number;
  comments_count?: number;
  media_url?: string;
  thumbnail_url?: string;
  username?: string;
}

export interface MediaPage {
  data: MediaItem[];
  paging?: { after: string };
  media_type_filter?: MediaType;
  filter_note?: string;
}

export interface CommentReply {
  id: string;
  text?: string;
  timestamp?: string;
  username?: string;
  like_count?: number;
}

export interface InstagramComment {
  id: string;
  text?: string;
  timestamp?: string;
  username?: string;
  like_count?: number;
  hidden?: boolean;
  parent_id?: string;
  replies?: CommentReply[];
}

export interface CommentsPage {
  media_id: string;
  data: InstagramComment[];
  paging?: { after: string };
}

export interface InsightPoint {
  value: number;
  end_time?: string;
}

export interface AccountInsightsResult {
  user_id: string;
  period: 'day';
  metric_type: 'total_value' | 'time_series';
  since?: number;
  until?: number;
  metrics: Record<string, number | InsightPoint[]>;
  unavailable_metrics: string[];
  notes: string[];
}

export interface MediaInsightsResult {
  media_id: string;
  media_type?: string;
  media_product_type?: string;
  metrics: Record<string, number>;
  unavailable_metrics: string[];
  note: string;
}

/** /me fields documented for Instagram Login. */
export const PROFILE_FIELDS_INSTAGRAM_LOGIN = [
  'id',
  'user_id',
  'username',
  'name',
  'account_type',
  'profile_picture_url',
  'followers_count',
  'follows_count',
  'media_count',
].join(',');

/** IG User node fields on graph.facebook.com. user_id and account_type do not exist there. */
export const PROFILE_FIELDS_UNIFIED_LOGIN = [
  'id',
  'username',
  'name',
  'biography',
  'website',
  'profile_picture_url',
  'followers_count',
  'follows_count',
  'media_count',
].join(',');

export const PROFILE_FIELDS_FALLBACK = ['id', 'username', 'name', 'followers_count', 'follows_count', 'media_count'].join(
  ',',
);

export const MEDIA_FIELDS_PRIMARY = [
  'id',
  'media_type',
  'media_product_type',
  'caption',
  'permalink',
  'timestamp',
  'like_count',
  'comments_count',
  'media_url',
  'thumbnail_url',
  'username',
].join(',');

/** Caption and media_product_type are documented for graph.facebook.com. Drop them if Instagram Login rejects the field. */
export const MEDIA_FIELDS_FALLBACK = [
  'id',
  'media_type',
  'permalink',
  'timestamp',
  'like_count',
  'comments_count',
  'media_url',
  'thumbnail_url',
  'username',
].join(',');

export const COMMENT_FIELDS_PRIMARY = [
  'id',
  'text',
  'timestamp',
  'username',
  'like_count',
  'from',
  'hidden',
  'parent_id',
  'replies.limit(3){id,text,timestamp,username,like_count}',
].join(',');

export const COMMENT_FIELDS_FALLBACK = ['id', 'text', 'timestamp', 'username', 'from', 'hidden', 'parent_id'].join(
  ',',
);

export const MEDIA_INSIGHTS_NOTE =
  'Metrics Instagram did not return are listed in unavailable_metrics and are not zero. Availability depends on media type, product type, and age. Album children have no insights. Story insights last about 24 hours. viewers, total_views, total_likes, and total_comments are not requested.';

export const ACCOUNT_INSIGHTS_NOTE =
  'Totals use metric_type=total_value and period=day. If since and until are omitted, Instagram looks back about 24 hours. Missing metrics are omitted rather than reported as zero. Insight data can lag up to 48 hours.';
