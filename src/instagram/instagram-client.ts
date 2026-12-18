import type { LoginType } from '../config/environment.js';
import { RequestValidationError } from '../utils/errors.js';
import { type AppLogger, silentLogger } from '../utils/logger.js';
import { bearerAuthorization, type AccessTokenProvider } from './instagram-auth.js';
import { classifyGraphError, InstagramApiError, isUnsupportedFieldError } from './instagram-errors.js';
import {
  assertInsightRange,
  parseInsightTimestamp,
  parseTimeSeriesInsights,
  parseTotalValueInsights,
  resolveAccountInsights,
  selectMediaInsightMetrics,
} from './instagram-insights.js';
import { readAfterCursor } from './instagram-pagination.js';
import {
  COMMENT_FIELDS_FALLBACK,
  COMMENT_FIELDS_PRIMARY,
  MEDIA_FIELDS_FALLBACK,
  MEDIA_FIELDS_PRIMARY,
  MEDIA_INSIGHTS_NOTE,
  PROFILE_FIELDS_FALLBACK,
  PROFILE_FIELDS_INSTAGRAM_LOGIN,
  PROFILE_FIELDS_UNIFIED_LOGIN,
  isRecord,
  type AccountInsightsResult,
  type CommentsPage,
  type CommentReply,
  type InstagramComment,
  type InstagramProfile,
  type MediaInsightsResult,
  type MediaItem,
  type MediaPage,
  type MediaType,
} from './instagram-types.js';

export const GRAPH_ORIGINS: Readonly<Record<LoginType, string>> = {
  instagram: 'https://graph.instagram.com',
  unified: 'https://graph.facebook.com',
};
const ALLOWED_ORIGINS = new Set(Object.values(GRAPH_ORIGINS));
const USER_AGENT = 'instagram-mcp/0.1.0';
const INSTAGRAM_ID_PATTERN = /^[0-9]{5,32}$/;
const CURSOR_PATTERN = /^[A-Za-z0-9_\-=.]{1,512}$/;

export interface InstagramClientOptions {
  tokenProvider: AccessTokenProvider;
  userId: string;
  apiVersion: string;
  loginType?: LoginType;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxRetries?: number;
  logger?: AppLogger;
  sleep?: (ms: number) => Promise<void>;
}

export interface ListMediaInput {
  limit: number;
  after?: string;
  mediaType?: MediaType;
}

export interface AccountInsightsInput {
  metrics?: readonly string[];
  period?: string;
  since?: string | number;
  until?: string | number;
}

export function assertInstagramId(value: string, label: string): string {
  if (!INSTAGRAM_ID_PATTERN.test(value)) {
    throw new RequestValidationError(`${label} must be a numeric Instagram id.`);
  }
  return value;
}

export function buildInstagramUrl(
  apiVersion: string,
  resourcePath: string,
  query?: Record<string, string | number | undefined>,
  origin: string = GRAPH_ORIGINS.instagram,
): URL {
  if (!ALLOWED_ORIGINS.has(origin)) {
    throw new RequestValidationError('Refusing to call a non-Meta Graph host.');
  }
  if (!/^v\d+\.\d+$/.test(apiVersion)) {
    throw new RequestValidationError('Invalid Instagram Graph API version.');
  }
  const trimmed = resourcePath.replace(/^\/+/, '');
  if (
    trimmed.length === 0 ||
    trimmed.includes('://') ||
    trimmed.includes('..') ||
    trimmed.includes('\\') ||
    trimmed.includes('?') ||
    trimmed.includes('#')
  ) {
    throw new RequestValidationError('Invalid Instagram API path.');
  }

  const segments = trimmed.split('/');
  for (const segment of segments) {
    if (segment.length === 0 || segment === '.' || segment === '..') {
      throw new RequestValidationError('Invalid Instagram API path.');
    }
  }

  const url = new URL(`${origin}/${apiVersion}/${segments.map((segment) => encodeURIComponent(segment)).join('/')}`);
  if (url.origin !== origin) {
    throw new RequestValidationError('Refusing to call a non-Meta Graph host.');
  }

  if (query !== undefined) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === '') {
        continue;
      }
      if (key === 'access_token' || key.toLowerCase() === 'authorization') {
        throw new RequestValidationError('Access tokens are sent with the Authorization header, not the query string.');
      }
      url.searchParams.set(key, String(value));
    }
  }
  return url;
}

export class InstagramClient {
  private readonly tokenProvider: AccessTokenProvider;
  private readonly userId: string;
  private readonly apiVersion: string;
  private readonly loginType: LoginType;
  private readonly origin: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly logger: AppLogger;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: InstagramClientOptions) {
    this.tokenProvider = options.tokenProvider;
    this.userId = assertInstagramId(options.userId, 'INSTAGRAM_USER_ID');
    if (!/^v\d+\.\d+$/.test(options.apiVersion)) {
      throw new RequestValidationError('Invalid Instagram Graph API version.');
    }
    this.apiVersion = options.apiVersion;
    this.loginType = options.loginType ?? 'instagram';
    this.origin = GRAPH_ORIGINS[this.loginType];
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.maxRetries = options.maxRetries ?? 1;
    this.logger = options.logger ?? silentLogger;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  async getProfile(): Promise<InstagramProfile> {
    const primary = this.loginType === 'unified' ? PROFILE_FIELDS_UNIFIED_LOGIN : PROFILE_FIELDS_INSTAGRAM_LOGIN;
    const body = await this.getWithFieldFallback(this.userId, {}, primary, PROFILE_FIELDS_FALLBACK);
    const profile = mapProfile(unwrapNode(body));
    if (profile.user_id === undefined) {
      profile.user_id = this.userId;
    }
    return profile;
  }

  async listMedia(input: ListMediaInput): Promise<MediaPage> {
    const limit = clampInteger(input.limit, 1, 50, 10);
    const query: Record<string, string | number | undefined> = { limit };
    if (input.after !== undefined) {
      query.after = assertCursor(input.after);
    }
    const body = await this.getWithFieldFallback(
      `${this.userId}/media`,
      query,
      MEDIA_FIELDS_PRIMARY,
      MEDIA_FIELDS_FALLBACK,
    );
    const records = readDataArray(body);
    let data = records.map((record) => mapMedia(record));
    if (input.mediaType !== undefined) {
      data = data.filter((item) => item.media_type === input.mediaType);
    }
    const after = readAfterCursor(body);
    const page: MediaPage = { data };
    if (after !== undefined) {
      page.paging = { after };
    }
    if (input.mediaType !== undefined) {
      page.media_type_filter = input.mediaType;
      page.filter_note =
        'media_type filters this page only. Instagram does not filter the media edge by type. Follow paging.after to keep scanning.';
    }
    return page;
  }

  async getMedia(mediaId: string): Promise<MediaItem> {
    const id = assertInstagramId(mediaId, 'media_id');
    const body = await this.getWithFieldFallback(id, {}, MEDIA_FIELDS_PRIMARY, MEDIA_FIELDS_FALLBACK);
    return mapMedia(unwrapNode(body));
  }

  async getAccountInsights(input: AccountInsightsInput): Promise<AccountInsightsResult> {
    const plan = resolveAccountInsights({ metrics: input.metrics, period: input.period });
    const since = input.since === undefined ? undefined : parseInsightTimestamp(input.since, 'since');
    const until = input.until === undefined ? undefined : parseInsightTimestamp(input.until, 'until');
    assertInsightRange(since, until);

    const body = await this.get<unknown>(`${this.userId}/insights`, {
      metric: plan.metrics.join(','),
      period: plan.period,
      metric_type: plan.metricType,
      since,
      until,
    });

    const result: AccountInsightsResult = {
      user_id: this.userId,
      period: plan.period,
      metric_type: plan.metricType,
      metrics: {},
      unavailable_metrics: [],
      notes: plan.notes,
    };
    if (since !== undefined) {
      result.since = since;
    }
    if (until !== undefined) {
      result.until = until;
    }

    if (plan.metricType === 'time_series') {
      const parsed = parseTimeSeriesInsights(body, plan.metrics);
      result.metrics = parsed.series;
      result.unavailable_metrics = parsed.unavailable;
      return result;
    }

    const parsed = parseTotalValueInsights(body, plan.metrics);
    result.metrics = parsed.values;
    result.unavailable_metrics = parsed.unavailable;
    return result;
  }

  async getMediaInsights(mediaId: string, options?: { media?: MediaItem }): Promise<MediaInsightsResult> {
    const id = assertInstagramId(mediaId, 'media_id');
    const media = options?.media ?? (await this.getMedia(id));
    const requested = selectMediaInsightMetrics(media);
    try {
      const body = await this.get<unknown>(`${id}/insights`, {
        metric: requested.join(','),
        period: 'lifetime',
      });
      const parsed = parseTotalValueInsights(body, requested);
      return this.mediaInsightsResult(media, parsed.values, parsed.unavailable);
    } catch (error) {
      if (error instanceof InstagramApiError && error.kind === 'invalid_request' && /metric/i.test(error.message)) {
        return this.fetchMediaInsightsIndividually(media, requested);
      }
      throw error;
    }
  }

  async getComments(mediaId: string, limit: number): Promise<CommentsPage> {
    const id = assertInstagramId(mediaId, 'media_id');
    const capped = clampInteger(limit, 1, 50, 20);
    const body = await this.getWithFieldFallback(
      `${id}/comments`,
      { limit: capped },
      COMMENT_FIELDS_PRIMARY,
      COMMENT_FIELDS_FALLBACK,
    );
    const page: CommentsPage = {
      media_id: id,
      data: readDataArray(body).map((record) => mapComment(record)),
    };
    const after = readAfterCursor(body);
    if (after !== undefined) {
      page.paging = { after };
    }
    return page;
  }

  async replyToComment(commentId: string, message: string): Promise<{ id: string }> {
    const id = assertInstagramId(commentId, 'comment_id');
    const body = await this.post<unknown>(`${id}/replies`, { message });
    if (!isRecord(body) || typeof body.id !== 'string' || !/^[0-9]+$/.test(body.id)) {
      throw new InstagramApiError({
        kind: 'invalid_response',
        status: 200,
        message: 'Instagram did not return an id for the reply.',
        retryable: false,
      });
    }
    return { id: body.id };
  }

  private async fetchMediaInsightsIndividually(media: MediaItem, requested: readonly string[]): Promise<MediaInsightsResult> {
    const values: Record<string, number> = {};
    const unavailable: string[] = [];
    let permissionError: InstagramApiError | undefined;

    for (const metric of requested) {
      try {
        const body = await this.get<unknown>(`${media.id}/insights`, {
          metric,
          period: 'lifetime',
        });
        const parsed = parseTotalValueInsights(body, [metric]);
        const value = parsed.values[metric];
        if (value === undefined) {
          unavailable.push(metric);
        } else {
          values[metric] = value;
        }
      } catch (error) {
        if (error instanceof InstagramApiError && (error.kind === 'rate_limit' || error.kind === 'timeout')) {
          throw error;
        }
        if (error instanceof InstagramApiError && error.kind === 'permission') {
          permissionError = error;
          break;
        }
        unavailable.push(metric);
      }
    }

    if (permissionError !== undefined && Object.keys(values).length === 0) {
      throw permissionError;
    }
    return this.mediaInsightsResult(media, values, unavailable);
  }

  private mediaInsightsResult(
    media: MediaItem,
    metrics: Record<string, number>,
    unavailable: string[],
  ): MediaInsightsResult {
    const result: MediaInsightsResult = {
      media_id: media.id,
      metrics,
      unavailable_metrics: unavailable,
      note: MEDIA_INSIGHTS_NOTE,
    };
    if (media.media_type !== undefined) {
      result.media_type = media.media_type;
    }
    if (media.media_product_type !== undefined) {
      result.media_product_type = media.media_product_type;
    }
    return result;
  }

  private async getWithFieldFallback(
    resourcePath: string,
    query: Record<string, string | number | undefined>,
    primaryFields: string,
    fallbackFields: string,
  ): Promise<unknown> {
    try {
      return await this.get(resourcePath, { ...query, fields: primaryFields });
    } catch (error) {
      if (error instanceof InstagramApiError && isUnsupportedFieldError(error)) {
        this.logger.warn({ path: resourcePath, code: error.code }, 'Retrying Instagram read without unsupported fields');
        return this.get(resourcePath, { ...query, fields: fallbackFields });
      }
      throw error;
    }
  }

  private get<T>(resourcePath: string, query?: Record<string, string | number | undefined>): Promise<T> {
    return this.request<T>('GET', resourcePath, query);
  }

  private post<T>(resourcePath: string, body: Record<string, string>): Promise<T> {
    return this.request<T>('POST', resourcePath, undefined, body);
  }

  private async request<T>(
    method: 'GET' | 'POST',
    resourcePath: string,
    query?: Record<string, string | number | undefined>,
    body?: Record<string, string>,
  ): Promise<T> {
    const url = buildInstagramUrl(this.apiVersion, resourcePath, query, this.origin);
    let lastError: unknown;

    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      try {
        const token = await this.tokenProvider.getAccessToken();
        if (token.trim().length === 0) {
          throw new RequestValidationError('Instagram access token is empty.');
        }
        const response = await this.fetchWithTimeout(url, {
          method,
          headers: {
            Authorization: bearerAuthorization(token),
            Accept: 'application/json',
            'User-Agent': USER_AGENT,
            ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          redirect: 'error',
        });
        return await this.parseResponse<T>(response);
      } catch (error) {
        const normalized = this.normalizeTransportError(error);
        lastError = normalized;
        if (normalized instanceof InstagramApiError && normalized.retryable && attempt < this.maxRetries) {
          const delay = retryDelayMs(attempt, normalized.retryAfterMs);
          this.logger.warn(
            { method, path: url.pathname, status: normalized.status, code: normalized.code, attempt },
            'Retrying Instagram request',
          );
          await this.sleep(delay);
          continue;
        }
        throw normalized;
      }
    }

    throw lastError;
  }

  private async fetchWithTimeout(url: URL, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    timer.unref();
    try {
      return await this.fetchImpl(url, { ...init, signal: controller.signal });
    } catch (error) {
      if (isAbortError(error)) {
        throw new InstagramApiError({
          kind: 'timeout',
          status: 0,
          message: `Instagram request timed out after ${this.timeoutMs}ms.`,
          retryable: true,
        });
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  private async parseResponse<T>(response: Response): Promise<T> {
    const retryAfterMs = readRetryAfter(response.headers.get('retry-after'));
    const text = await response.text();
    if (text.trim().length === 0) {
      throw new InstagramApiError({
        kind: response.status >= 500 ? 'transient' : 'invalid_response',
        status: response.status,
        message: 'Instagram returned an empty response.',
        retryable: response.status >= 500,
        ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
      });
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      throw new InstagramApiError({
        kind: response.status >= 500 ? 'transient' : 'invalid_response',
        status: response.status,
        message: 'Instagram returned a non-JSON response.',
        retryable: response.status >= 500,
        ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
      });
    }

    if (isRecord(parsed) && isRecord(parsed.error)) {
      throw graphError(response.status, parsed.error, retryAfterMs);
    }
    if (!response.ok) {
      throw new InstagramApiError({
        kind: classifyGraphError(response.status).kind,
        status: response.status,
        message: `Instagram request failed with HTTP ${response.status}.`,
        retryable: classifyGraphError(response.status).retryable,
        ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
      });
    }
    return parsed as T;
  }

  private normalizeTransportError(error: unknown): unknown {
    if (error instanceof InstagramApiError || error instanceof RequestValidationError) {
      return error;
    }
    if (error instanceof TypeError) {
      const redirected = /redirect/i.test(error.message);
      return new InstagramApiError({
        kind: redirected ? 'invalid_response' : 'transient',
        status: 0,
        message: redirected
          ? 'Instagram redirected the request. This client only calls the configured Meta Graph host and does not follow redirects.'
          : 'Network error while calling Instagram.',
        retryable: !redirected,
      });
    }
    return error;
  }
}

function graphError(status: number, errorBody: Record<string, unknown>, retryAfterMs: number | undefined): InstagramApiError {
  const code = typeof errorBody.code === 'number' ? errorBody.code : undefined;
  const subcode = typeof errorBody.error_subcode === 'number' ? errorBody.error_subcode : undefined;
  const isTransient = errorBody.is_transient === true;
  const classified = classifyGraphError(status, code, isTransient);
  const message = typeof errorBody.message === 'string' && errorBody.message.length > 0
    ? errorBody.message
    : 'Instagram rejected the request.';
  return new InstagramApiError({
    message,
    kind: classified.kind,
    status,
    retryable: classified.retryable,
    ...(code === undefined ? {} : { code }),
    ...(subcode === undefined ? {} : { subcode }),
    ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
  });
}

function retryDelayMs(attempt: number, retryAfterMs: number | undefined): number {
  if (retryAfterMs !== undefined && retryAfterMs > 0) {
    return Math.min(retryAfterMs, 10_000);
  }
  const backoff = 500 * 2 ** attempt;
  const jitter = Math.floor(Math.random() * 200);
  return Math.min(backoff + jitter, 8_000);
}

function readRetryAfter(header: string | null): number | undefined {
  if (header === null || header.trim().length === 0) {
    return undefined;
  }
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1000);
  }
  const date = Date.parse(header);
  if (Number.isNaN(date)) {
    return undefined;
  }
  return Math.max(0, date - Date.now());
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');
}

function clampInteger(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isInteger(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, value));
}

function assertCursor(cursor: string): string {
  if (!CURSOR_PATTERN.test(cursor)) {
    throw new RequestValidationError('Pagination cursor is invalid.');
  }
  return cursor;
}

function unwrapNode(body: unknown): Record<string, unknown> {
  if (!isRecord(body)) {
    throw new InstagramApiError({
      kind: 'invalid_response',
      status: 200,
      message: 'Instagram returned an unexpected object payload.',
      retryable: false,
    });
  }
  if (Array.isArray(body.data)) {
    const first = body.data[0];
    if (isRecord(first)) {
      return first;
    }
  }
  return body;
}

function readDataArray(body: unknown): Record<string, unknown>[] {
  if (!isRecord(body) || !Array.isArray(body.data)) {
    throw new InstagramApiError({
      kind: 'invalid_response',
      status: 200,
      message: 'Instagram returned a list payload without a data array.',
      retryable: false,
    });
  }
  const records: Record<string, unknown>[] = [];
  for (const entry of body.data) {
    if (!isRecord(entry)) {
      throw new InstagramApiError({
        kind: 'invalid_response',
        status: 200,
        message: 'Instagram returned a list entry that was not an object.',
        retryable: false,
      });
    }
    records.push(entry);
  }
  return records;
}

function mapProfile(record: Record<string, unknown>): InstagramProfile {
  const profile: InstagramProfile = {};
  assignString(profile, 'id', record, 'id');
  assignString(profile, 'user_id', record, 'user_id');
  assignString(profile, 'username', record, 'username');
  assignString(profile, 'name', record, 'name');
  assignString(profile, 'account_type', record, 'account_type');
  assignString(profile, 'biography', record, 'biography');
  assignString(profile, 'website', record, 'website');
  const picture = readHttpsUrl(record, 'profile_picture_url');
  if (picture !== undefined) {
    profile.profile_picture_url = picture;
  }
  assignNumber(profile, 'followers_count', record, 'followers_count');
  assignNumber(profile, 'follows_count', record, 'follows_count');
  assignNumber(profile, 'media_count', record, 'media_count');
  if (profile.id === undefined && profile.user_id === undefined && profile.username === undefined) {
    throw new InstagramApiError({
      kind: 'invalid_response',
      status: 200,
      message: 'Instagram profile payload did not include an id or username.',
      retryable: false,
    });
  }
  return profile;
}

function mapMedia(record: Record<string, unknown>): MediaItem {
  const id = readString(record, 'id');
  if (id === undefined || !INSTAGRAM_ID_PATTERN.test(id)) {
    throw new InstagramApiError({
      kind: 'invalid_response',
      status: 200,
      message: 'Instagram media payload did not include a numeric id.',
      retryable: false,
    });
  }
  const media: MediaItem = { id };
  assignString(media, 'media_type', record, 'media_type');
  assignString(media, 'media_product_type', record, 'media_product_type');
  assignString(media, 'caption', record, 'caption');
  assignString(media, 'timestamp', record, 'timestamp');
  assignString(media, 'username', record, 'username');
  assignNumber(media, 'like_count', record, 'like_count');
  assignNumber(media, 'comments_count', record, 'comments_count');
  const permalink = readHttpsUrl(record, 'permalink');
  if (permalink !== undefined) {
    media.permalink = permalink;
  }
  const mediaUrl = readHttpsUrl(record, 'media_url');
  if (mediaUrl !== undefined) {
    media.media_url = mediaUrl;
  }
  const thumbnail = readHttpsUrl(record, 'thumbnail_url');
  if (thumbnail !== undefined) {
    media.thumbnail_url = thumbnail;
  }
  return media;
}

function mapComment(record: Record<string, unknown>): InstagramComment {
  const id = readString(record, 'id');
  if (id === undefined || !/^[0-9]+$/.test(id)) {
    throw new InstagramApiError({
      kind: 'invalid_response',
      status: 200,
      message: 'Instagram comment payload did not include a numeric id.',
      retryable: false,
    });
  }
  const comment: InstagramComment = { id };
  const text = readText(record, 'text');
  if (text !== undefined) {
    comment.text = text;
  }
  assignString(comment, 'timestamp', record, 'timestamp');
  const username = readString(record, 'username') ?? readFromUsername(record);
  if (username !== undefined) {
    comment.username = username;
  }
  assignNumber(comment, 'like_count', record, 'like_count');
  if (typeof record.hidden === 'boolean') {
    comment.hidden = record.hidden;
  }
  assignString(comment, 'parent_id', record, 'parent_id');
  const replies = readReplies(record);
  if (replies !== undefined) {
    comment.replies = replies;
  }
  return comment;
}

function readReplies(record: Record<string, unknown>): CommentReply[] | undefined {
  if (!isRecord(record.replies) || !Array.isArray(record.replies.data)) {
    return undefined;
  }
  const replies: CommentReply[] = [];
  for (const entry of record.replies.data) {
    if (!isRecord(entry)) {
      continue;
    }
    const id = readString(entry, 'id');
    if (id === undefined) {
      continue;
    }
    const reply: CommentReply = { id };
    const text = readText(entry, 'text');
    if (text !== undefined) {
      reply.text = text;
    }
    const timestamp = readString(entry, 'timestamp');
    if (timestamp !== undefined) {
      reply.timestamp = timestamp;
    }
    const username = readString(entry, 'username');
    if (username !== undefined) {
      reply.username = username;
    }
    const likeCount = readNumber(entry, 'like_count');
    if (likeCount !== undefined) {
      reply.like_count = likeCount;
    }
    replies.push(reply);
  }
  return replies;
}

function readFromUsername(record: Record<string, unknown>): string | undefined {
  if (!isRecord(record.from)) {
    return undefined;
  }
  return readString(record.from, 'username');
}

function assignString<T extends object>(target: T, targetKey: keyof T, source: Record<string, unknown>, sourceKey: string): void {
  const value = readString(source, sourceKey);
  if (value !== undefined) {
    target[targetKey] = value as T[keyof T];
  }
}

function assignNumber<T extends object>(target: T, targetKey: keyof T, source: Record<string, unknown>, sourceKey: string): void {
  const value = readNumber(source, sourceKey);
  if (value !== undefined) {
    target[targetKey] = value as T[keyof T];
  }
}

function readString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function readText(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' ? value : undefined;
}

function readNumber(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function readHttpsUrl(record: Record<string, unknown>, key: string): string | undefined {
  const value = readString(record, key);
  if (value === undefined) {
    return undefined;
  }
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:') {
      return undefined;
    }
    return url.toString();
  } catch {
    return undefined;
  }
}
