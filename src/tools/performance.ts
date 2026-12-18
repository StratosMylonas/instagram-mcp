import type { InstagramClient } from '../instagram/instagram-client.js';
import { InstagramApiError } from '../instagram/instagram-errors.js';
import type { MediaItem } from '../instagram/instagram-types.js';
import { toSafeToolMessage } from '../utils/errors.js';
import type { PerformanceInput } from '../utils/validation.js';

export const MEDIA_PERFORMANCE_DESCRIPTION =
  'Load one page of recent media, request the supported insights for each item, and sort descending by reach, views, likes, comments, or interactions. Likes and comments fall back to the media object counts when the insight is missing. Items whose sort metric is unavailable are listed after ranked items and are not treated as zero. Stops early on rate limits, timeouts, auth failures, or missing insight permission and returns the partial list. Maximum 25 media items. Read-only, but it makes one insights request per item, so prefer a small limit.';

export type PerformanceSortKey = NonNullable<PerformanceInput['sort_by']>;

export interface PerformanceItem {
  id: string;
  media_type?: string;
  media_product_type?: string;
  caption?: string;
  permalink?: string;
  timestamp?: string;
  like_count?: number;
  comments_count?: number;
  insights: Record<string, number>;
  unavailable_metrics: string[];
  insights_error?: string;
  sort_value?: number;
  sort_value_available: boolean;
}

export interface MediaPerformanceResult {
  sorted_by: PerformanceSortKey;
  order: 'desc';
  count: number;
  incomplete: boolean;
  stop_reason?: string;
  paging?: { after: string };
  note: string;
  data: PerformanceItem[];
}

const STOP_KINDS = new Set<InstagramApiError['kind']>(['rate_limit', 'timeout', 'auth', 'permission']);

export async function getMediaPerformance(
  client: InstagramClient,
  input: PerformanceInput,
): Promise<MediaPerformanceResult> {
  const sortBy: PerformanceSortKey = input.sort_by ?? 'reach';
  const page = await client.listMedia({ limit: input.limit ?? 20 });
  const items: PerformanceItem[] = [];
  let incomplete = false;
  let stopReason: string | undefined;

  for (const media of page.data) {
    try {
      const insights = await client.getMediaInsights(media.id, { media });
      items.push(withInsights(media, insights.metrics, insights.unavailable_metrics));
    } catch (error) {
      if (error instanceof InstagramApiError && STOP_KINDS.has(error.kind)) {
        incomplete = true;
        stopReason = stopMessage(error.kind);
        break;
      }
      items.push({
        ...mediaFields(media),
        insights: {},
        unavailable_metrics: [],
        insights_error: toSafeToolMessage(error),
        sort_value_available: false,
      });
    }
  }

  const data = sortPerformanceItems(items, sortBy);
  const result: MediaPerformanceResult = {
    sorted_by: sortBy,
    order: 'desc',
    count: data.length,
    incomplete,
    note: 'Items missing the sort metric are listed after ranked items. Missing metrics are not treated as zero. This tool reads a single media page.',
    data,
  };
  if (stopReason !== undefined) {
    result.stop_reason = stopReason;
  }
  if (page.paging !== undefined) {
    result.paging = page.paging;
  }
  return result;
}

export function sortPerformanceItems(items: readonly PerformanceItem[], sortBy: PerformanceSortKey): PerformanceItem[] {
  const decorated = items.map((item, index) => ({ item, index, value: metricValue(item, sortBy) }));
  decorated.sort((left, right) => {
    if (left.value === undefined && right.value === undefined) {
      return left.index - right.index;
    }
    if (left.value === undefined) {
      return 1;
    }
    if (right.value === undefined) {
      return -1;
    }
    if (left.value !== right.value) {
      return right.value - left.value;
    }
    return left.index - right.index;
  });

  return decorated.map(({ item, value }) => {
    const ranked: PerformanceItem = { ...item, sort_value_available: value !== undefined };
    if (value !== undefined) {
      ranked.sort_value = value;
    }
    return ranked;
  });
}

function withInsights(
  media: MediaItem,
  insights: Record<string, number>,
  unavailable: string[],
): PerformanceItem {
  return {
    ...mediaFields(media),
    insights,
    unavailable_metrics: unavailable,
    sort_value_available: false,
  };
}

function mediaFields(media: MediaItem): Omit<PerformanceItem, 'insights' | 'unavailable_metrics' | 'sort_value_available'> {
  return {
    id: media.id,
    ...(media.media_type === undefined ? {} : { media_type: media.media_type }),
    ...(media.media_product_type === undefined ? {} : { media_product_type: media.media_product_type }),
    ...(media.caption === undefined ? {} : { caption: media.caption }),
    ...(media.permalink === undefined ? {} : { permalink: media.permalink }),
    ...(media.timestamp === undefined ? {} : { timestamp: media.timestamp }),
    ...(media.like_count === undefined ? {} : { like_count: media.like_count }),
    ...(media.comments_count === undefined ? {} : { comments_count: media.comments_count }),
  };
}

function metricValue(item: PerformanceItem, sortBy: PerformanceSortKey): number | undefined {
  switch (sortBy) {
    case 'reach':
      return item.insights.reach;
    case 'views':
      return item.insights.views;
    case 'likes':
      return item.insights.likes ?? item.like_count;
    case 'comments':
      return item.insights.comments ?? item.comments_count;
    case 'interactions':
      return item.insights.total_interactions;
    default:
      return undefined;
  }
}

function stopMessage(kind: InstagramApiError['kind']): string {
  if (kind === 'auth') {
    return 'Stopped because Instagram rejected the access token. Partial results were not padded.';
  }
  if (kind === 'permission') {
    return 'Stopped because Instagram denied insight access. Grant instagram_business_manage_insights (Instagram Login) or instagram_manage_insights (unified login), then generate a new token. Partial results were not padded.';
  }
  return 'Stopped early because Instagram rate-limited or timed out insight requests. Partial results were not padded with zeros.';
}
