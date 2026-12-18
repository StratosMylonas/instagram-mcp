import { InstagramApiError } from './instagram-errors.js';
import { isRecord, type InsightPoint, type MediaItem } from './instagram-types.js';
import { RequestValidationError } from '../utils/errors.js';

/**
 * Account metrics this server will request from Instagram API with Instagram Login.
 * period is day for every metric here. follower_count is a daily time series
 * (new followers), not the current follower total on the profile.
 * viewers, total_views, active_follower_count, follower_demographics_percentage,
 * and deprecated impressions are intentionally absent.
 */
export const ACCOUNT_METRIC_NAMES = [
  'reach',
  'views',
  'accounts_engaged',
  'comments',
  'likes',
  'shares',
  'saves',
  'replies',
  'reposts',
  'total_interactions',
  'profile_links_taps',
  'follows_and_unfollows',
  'follower_count',
] as const;

export type AccountMetricName = (typeof ACCOUNT_METRIC_NAMES)[number];

export const DEFAULT_ACCOUNT_METRICS = ['reach', 'views', 'accounts_engaged', 'total_interactions'] as const;

const TIME_SERIES_METRICS = new Set<AccountMetricName>(['follower_count']);

const INSTAGRAM_LOGIN_UNSUPPORTED = [
  'viewers',
  'total_views',
  'active_follower_count',
  'follower_demographics_percentage',
  'impressions',
] as const;

export const MAX_INSIGHT_RANGE_SECONDS = 30 * 24 * 60 * 60;

export interface ResolvedAccountInsights {
  metrics: AccountMetricName[];
  period: 'day';
  metricType: 'total_value' | 'time_series';
  notes: string[];
}

export function resolveAccountInsights(input: {
  metrics?: readonly string[];
  period?: string;
}): ResolvedAccountInsights {
  if (input.period !== undefined && input.period !== 'day') {
    throw new RequestValidationError(
      'These account metrics only support period=day on the current Instagram insights API. Demographic lifetime metrics are not exposed by this tool.',
    );
  }

  const requested = input.metrics === undefined ? [...DEFAULT_ACCOUNT_METRICS] : [...input.metrics];
  if (requested.length === 0) {
    throw new RequestValidationError('Request at least one account insight metric.');
  }

  const metrics: AccountMetricName[] = [];
  for (const metric of requested) {
    if ((INSTAGRAM_LOGIN_UNSUPPORTED as readonly string[]).includes(metric)) {
      throw new RequestValidationError(
        `${metric} is not supported by this server (Meta documents it as deprecated or unavailable for Instagram Login). Supported metrics: ${ACCOUNT_METRIC_NAMES.join(', ')}.`,
      );
    }
    if (!(ACCOUNT_METRIC_NAMES as readonly string[]).includes(metric)) {
      throw new RequestValidationError(
        `${metric} is not a supported account insight metric. Supported metrics: ${ACCOUNT_METRIC_NAMES.join(', ')}.`,
      );
    }
    const name = metric as AccountMetricName;
    if (!metrics.includes(name)) {
      metrics.push(name);
    }
  }

  const wantsSeries = metrics.some((metric) => TIME_SERIES_METRICS.has(metric));
  const wantsTotal = metrics.some((metric) => !TIME_SERIES_METRICS.has(metric));
  if (wantsSeries && wantsTotal) {
    throw new RequestValidationError(
      'follower_count is a daily time series and cannot be combined with total_value metrics. Request it on its own. The current follower total is followers_count on instagram_get_profile.',
    );
  }

  const notes = [
    'Insight values can lag up to 48 hours. A metric that Instagram omits is listed as unavailable and is not zero.',
  ];
  if (wantsSeries) {
    notes.push(
      'follower_count is the daily new-follower series, not the current follower total. Accounts with fewer than 100 followers often receive an empty series.',
    );
  } else {
    notes.push(
      'Results are totals (metric_type=total_value) for period=day. Omitting since and until makes Instagram look back about 24 hours. follows_and_unfollows may be empty under 100 followers.',
    );
  }

  return {
    metrics,
    period: 'day',
    metricType: wantsSeries ? 'time_series' : 'total_value',
    notes,
  };
}

export function parseInsightTimestamp(value: string | number, label: string): number {
  if (typeof value === 'number') {
    return assertUnixSeconds(value, label);
  }
  const trimmed = value.trim();
  if (/^[0-9]+$/.test(trimmed)) {
    return assertUnixSeconds(Number(trimmed), label);
  }
  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) {
    throw new RequestValidationError(`${label} must be a Unix timestamp in seconds or an ISO-8601 date.`);
  }
  return Math.floor(parsed / 1000);
}

export function assertInsightRange(since: number | undefined, until: number | undefined): void {
  if (since === undefined || until === undefined) {
    return;
  }
  if (until <= since) {
    throw new RequestValidationError('until must be later than since.');
  }
  if (until - since > MAX_INSIGHT_RANGE_SECONDS) {
    throw new RequestValidationError('The insight range cannot exceed 30 days.');
  }
}

export function parseTotalValueInsights(
  body: unknown,
  requested: readonly string[],
): { values: Record<string, number>; unavailable: string[] } {
  const rows = readInsightRows(body);
  const values: Record<string, number> = {};
  for (const row of rows) {
    const name = row.name;
    if (name === undefined) {
      continue;
    }
    const numeric = readTotalValue(row);
    if (numeric !== undefined) {
      values[name] = numeric;
    }
  }
  return {
    values,
    unavailable: requested.filter((metric) => values[metric] === undefined),
  };
}

export function parseTimeSeriesInsights(
  body: unknown,
  requested: readonly string[],
): { series: Record<string, InsightPoint[]>; unavailable: string[] } {
  const rows = readInsightRows(body);
  const series: Record<string, InsightPoint[]> = {};
  for (const row of rows) {
    if (row.name === undefined || !Array.isArray(row.values)) {
      continue;
    }
    const points: InsightPoint[] = [];
    for (const entry of row.values) {
      if (!isRecord(entry) || typeof entry.value !== 'number' || !Number.isFinite(entry.value)) {
        continue;
      }
      const point: InsightPoint = { value: entry.value };
      if (typeof entry.end_time === 'string' && entry.end_time.length > 0) {
        point.end_time = entry.end_time;
      }
      points.push(point);
    }
    if (points.length > 0) {
      series[row.name] = points;
    }
  }
  return {
    series,
    unavailable: requested.filter((metric) => series[metric] === undefined),
  };
}

/**
 * Metrics shared by feed posts and Reels, plus reel-only or story-only metrics
 * when media_product_type says which surface this is.
 * navigation and profile_activity need breakdowns, so they are not requested.
 */
export function selectMediaInsightMetrics(media: Pick<MediaItem, 'media_type' | 'media_product_type'>): string[] {
  const product = media.media_product_type?.toUpperCase();
  if (product === 'STORY') {
    return ['reach', 'views', 'shares', 'total_interactions', 'replies', 'follows', 'profile_visits', 'reposts'];
  }
  if (product === 'REELS' || product === 'REEL') {
    return [
      'comments',
      'likes',
      'reach',
      'saved',
      'shares',
      'total_interactions',
      'views',
      'reposts',
      'ig_reels_avg_watch_time',
    ];
  }
  if (product === 'FEED' || product === 'AD') {
    return [
      'comments',
      'likes',
      'reach',
      'saved',
      'shares',
      'total_interactions',
      'views',
      'reposts',
      'profile_visits',
      'follows',
    ];
  }
  if (media.media_type === 'IMAGE' || media.media_type === 'CAROUSEL_ALBUM') {
    return ['comments', 'likes', 'reach', 'saved', 'shares', 'total_interactions', 'views', 'reposts'];
  }
  return ['comments', 'likes', 'reach', 'saved', 'shares', 'total_interactions', 'views', 'reposts'];
}

interface InsightRow {
  name?: string;
  values?: unknown[];
  total_value?: unknown;
}

function readInsightRows(body: unknown): InsightRow[] {
  if (!isRecord(body) || !Array.isArray(body.data)) {
    throw new InstagramApiError({
      kind: 'invalid_response',
      status: 200,
      message: 'Instagram insights payload was missing a data array.',
      retryable: false,
    });
  }
  const rows: InsightRow[] = [];
  for (const entry of body.data) {
    if (!isRecord(entry)) {
      continue;
    }
    const row: InsightRow = {};
    if (typeof entry.name === 'string' && entry.name.length > 0) {
      row.name = entry.name;
    }
    if (Array.isArray(entry.values)) {
      row.values = entry.values;
    }
    if (entry.total_value !== undefined) {
      row.total_value = entry.total_value;
    }
    rows.push(row);
  }
  return rows;
}

function readTotalValue(row: InsightRow): number | undefined {
  if (isRecord(row.total_value) && typeof row.total_value.value === 'number' && Number.isFinite(row.total_value.value)) {
    return row.total_value.value;
  }
  const first = row.values?.[0];
  if (row.values?.length === 1 && isRecord(first) && typeof first.value === 'number' && Number.isFinite(first.value)) {
    return first.value;
  }
  return undefined;
}

function assertUnixSeconds(value: number, label: string): number {
  if (!Number.isInteger(value) || value < 1_000_000_000 || value > 4_000_000_000) {
    throw new RequestValidationError(`${label} must be a Unix timestamp in seconds.`);
  }
  return value;
}
