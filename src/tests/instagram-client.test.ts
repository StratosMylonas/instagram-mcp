import { afterEach, describe, expect, it, vi } from 'vitest';
import { StaticAccessTokenProvider } from '../instagram/instagram-auth.js';
import { buildInstagramUrl, InstagramClient } from '../instagram/instagram-client.js';
import { InstagramApiError } from '../instagram/instagram-errors.js';
import {
  parseTimeSeriesInsights,
  parseTotalValueInsights,
  resolveAccountInsights,
  selectMediaInsightMetrics,
} from '../instagram/instagram-insights.js';
import { readAfterCursor } from '../instagram/instagram-pagination.js';
import { silentLogger } from '../utils/logger.js';

const TOKEN = 'IGAA_test_token_value_not_real';
const USER_ID = '17841400000000001';
const MEDIA_ID = '17895695668004550';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('InstagramClient', () => {
  it('sends the bearer token and never puts it in the URL', async () => {
    const fetchImpl = vi.fn(async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = new URL(String(input));
      expect(url.origin).toBe('https://graph.instagram.com');
      expect(url.pathname).toBe(`/v27.0/${USER_ID}`);
      expect(url.searchParams.get('access_token')).toBeNull();
      expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${TOKEN}`);
      return jsonResponse({ id: USER_ID, username: 'studio', account_type: 'BUSINESS', media_count: 4 });
    });

    const profile = await createClient(fetchImpl).getProfile();
    expect(profile.username).toBe('studio');
    expect(profile.media_count).toBe(4);
    expect(JSON.stringify(profile)).not.toContain(TOKEN);
  });

  it('calls graph.facebook.com with unified-login profile fields for EAA tokens', async () => {
    const fetchImpl = vi.fn(async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = new URL(String(input));
      expect(url.origin).toBe('https://graph.facebook.com');
      expect(url.pathname).toBe(`/v27.0/${USER_ID}`);
      const fields = url.searchParams.get('fields') ?? '';
      expect(fields).not.toContain('user_id');
      expect(fields).not.toContain('account_type');
      expect(url.searchParams.get('access_token')).toBeNull();
      expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${TOKEN}`);
      return jsonResponse({ id: USER_ID, username: 'studio', followers_count: 300 });
    });
    const profile = await createClient(fetchImpl, { loginType: 'unified' }).getProfile();
    expect(profile.user_id).toBe(USER_ID);
    expect(profile.followers_count).toBe(300);
  });

  it('accepts the documented /me data-array profile shape', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        data: [{ user_id: USER_ID, username: 'studio', followers_count: 120, follows_count: 10 }],
      }),
    );
    const profile = await createClient(fetchImpl).getProfile();
    expect(profile.user_id).toBe(USER_ID);
    expect(profile.followers_count).toBe(120);
  });

  it('does not retry authentication errors and redacts tokens', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(
        {
          error: {
            message: `Invalid OAuth access token ${TOKEN}`,
            type: 'OAuthException',
            code: 190,
          },
        },
        400,
      ),
    );
    const sleep = vi.fn(async () => {});
    await expect(createClient(fetchImpl, { sleep }).getProfile()).rejects.toMatchObject({ kind: 'auth' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
    try {
      await createClient(fetchImpl, { sleep }).getProfile();
    } catch (error) {
      expect(error).toBeInstanceOf(InstagramApiError);
      expect((error as Error).message).not.toContain(TOKEN);
      expect((error as InstagramApiError).toSafeString()).not.toContain(TOKEN);
    }
  });

  it('does not retry permission errors', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ error: { message: '(#10) Application does not have permission', code: 10 } }, 403),
    );
    await expect(createClient(fetchImpl).getProfile()).rejects.toMatchObject({ kind: 'permission', retryable: false });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('retries rate limits once and then returns the profile', async () => {
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return jsonResponse(
          { error: { message: '(#4) Application request limit reached', code: 4, is_transient: true } },
          400,
          { 'retry-after': '0' },
        );
      }
      return jsonResponse({ id: USER_ID, username: 'studio' });
    });
    const sleep = vi.fn(async () => {});
    const profile = await createClient(fetchImpl, { sleep }).getProfile();
    expect(profile.username).toBe('studio');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it('does not retry invalid requests', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ error: { message: '(#100) Invalid parameter', code: 100 } }, 400),
    );
    await expect(createClient(fetchImpl).getProfile()).rejects.toMatchObject({ kind: 'invalid_request' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('retries a transient HTTP 500', async () => {
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return jsonResponse({ error: { message: 'Temporary', code: 1 } }, 500);
      }
      return jsonResponse({ id: USER_ID, username: 'studio' });
    });
    const profile = await createClient(fetchImpl, { sleep: async () => {} }).getProfile();
    expect(profile.username).toBe('studio');
    expect(calls).toBe(2);
  });

  it('rejects non-JSON responses without including the body', async () => {
    const fetchImpl = vi.fn(async () => new Response(`<html>${TOKEN}</html>`, { status: 200 }));
    await expect(createClient(fetchImpl).getProfile()).rejects.toThrow(/non-JSON/);
  });

  it('falls back when Instagram rejects a media field and keeps pagination cursors only', async () => {
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (input: Parameters<typeof fetch>[0]) => {
      const url = new URL(String(input));
      urls.push(url.toString());
      expect(url.searchParams.get('access_token')).toBeNull();
      if (url.searchParams.get('fields')?.includes('caption')) {
        return jsonResponse(
          { error: { message: '(#100) Tried accessing nonexisting field (caption)', code: 100 } },
          400,
        );
      }
      return jsonResponse({
        data: [
          {
            id: MEDIA_ID,
            media_type: 'IMAGE',
            permalink: 'https://www.instagram.com/p/abc/',
            timestamp: '2026-01-01T00:00:00+0000',
            like_count: 0,
            comments_count: 2,
          },
        ],
        paging: {
          cursors: { after: 'CURSOR_AFTER' },
          next: `https://graph.instagram.com/v27.0/${USER_ID}/media?access_token=${TOKEN}&after=CURSOR_AFTER`,
        },
      });
    });

    const page = await createClient(fetchImpl).listMedia({ limit: 10 });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(urls[1]).toContain('fields=');
    expect(urls[1]).not.toContain('caption');
    expect(page.data[0]?.like_count).toBe(0);
    expect(page.data[0]?.caption).toBeUndefined();
    expect(page.paging).toEqual({ after: 'CURSOR_AFTER' });
    expect(JSON.stringify(page)).not.toContain(TOKEN);
    expect(JSON.stringify(page)).not.toContain('graph.instagram.com');
  });

  it('does not expose a next URL when there is no further page', () => {
    expect(
      readAfterCursor({
        data: [],
        paging: { cursors: { after: 'STALE' } },
      }),
    ).toBeUndefined();
  });

  it('filters media type on the current page only', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        data: [
          { id: '17895695668004550', media_type: 'IMAGE' },
          { id: '17895695668004551', media_type: 'VIDEO' },
        ],
        paging: { cursors: { after: 'NEXT' }, next: 'https://graph.instagram.com/next' },
      }),
    );
    const page = await createClient(fetchImpl).listMedia({ limit: 10, mediaType: 'IMAGE' });
    expect(page.data.map((item) => item.id)).toEqual(['17895695668004550']);
    expect(page.paging?.after).toBe('NEXT');
    expect(page.filter_note).toMatch(/this page only/);
  });

  it('leaves missing insight metrics unset instead of zero', async () => {
    const fetchImpl = vi.fn(async (input: Parameters<typeof fetch>[0]) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/insights')) {
        return jsonResponse({
          data: [{ name: 'reach', period: 'lifetime', values: [{ value: 12 }] }],
        });
      }
      return jsonResponse({ id: MEDIA_ID, media_type: 'IMAGE', media_product_type: 'FEED' });
    });
    const insights = await createClient(fetchImpl).getMediaInsights(MEDIA_ID);
    expect(insights.metrics.reach).toBe(12);
    expect(insights.metrics.views).toBeUndefined();
    expect(insights.unavailable_metrics).toContain('views');
    expect(Object.values(insights.metrics)).not.toContain(0);
  });

  it('requests reel-only metrics only for reels and splits a rejected metric batch', async () => {
    expect(selectMediaInsightMetrics({ media_type: 'VIDEO', media_product_type: 'REELS' })).toContain(
      'ig_reels_avg_watch_time',
    );
    expect(selectMediaInsightMetrics({ media_type: 'IMAGE' })).not.toContain('ig_reels_avg_watch_time');

    const fetchImpl = vi.fn(async (input: Parameters<typeof fetch>[0]) => {
      const url = new URL(String(input));
      const metric = url.searchParams.get('metric') ?? '';
      if (metric.includes(',')) {
        return jsonResponse(
          { error: { message: '(#100) The metric ig_reels_avg_watch_time is not available', code: 100 } },
          400,
        );
      }
      if (metric === 'reach') {
        return jsonResponse({ data: [{ name: 'reach', total_value: { value: 9 } }] });
      }
      return jsonResponse({ data: [] });
    });

    const insights = await createClient(fetchImpl).getMediaInsights(MEDIA_ID, {
      media: { id: MEDIA_ID, media_type: 'VIDEO', media_product_type: 'REELS' },
    });
    expect(insights.metrics.reach).toBe(9);
    expect(insights.unavailable_metrics.length).toBeGreaterThan(0);
    expect(insights.metrics.likes).toBeUndefined();
  });

  it('rejects account metrics that Instagram Login does not support before calling the API', async () => {
    const fetchImpl = vi.fn();
    await expect(createClient(fetchImpl).getAccountInsights({ metrics: ['viewers'] })).rejects.toThrow(
      /not supported by this server/,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('returns an account insight total and an empty series without inventing zeros', async () => {
    const fetchImpl = vi.fn(async (input: Parameters<typeof fetch>[0]) => {
      const url = new URL(String(input));
      expect(url.searchParams.get('metric_type')).toBe('total_value');
      expect(url.searchParams.get('period')).toBe('day');
      return jsonResponse({
        data: [
          { name: 'reach', total_value: { value: 40 } },
          { name: 'views', total_value: {} },
        ],
      });
    });
    const insights = await createClient(fetchImpl).getAccountInsights({});
    expect(insights.metrics.reach).toBe(40);
    expect(insights.metrics.views).toBeUndefined();
    expect(insights.unavailable_metrics).toEqual(expect.arrayContaining(['views', 'accounts_engaged', 'total_interactions']));
  });

  it('keeps follower_count as a series and refuses to mix it with totals', () => {
    expect(() => resolveAccountInsights({ metrics: ['reach', 'follower_count'] })).toThrow(/cannot be combined/);
    const parsed = parseTimeSeriesInsights(
      {
        data: [
          {
            name: 'follower_count',
            values: [
              { value: 3, end_time: '2026-12-01T07:00:00+0000' },
              { value: 0, end_time: '2026-12-02T07:00:00+0000' },
            ],
          },
        ],
      },
      ['follower_count'],
    );
    expect(parsed.series.follower_count).toEqual([
      { value: 3, end_time: '2026-12-01T07:00:00+0000' },
      { value: 0, end_time: '2026-12-02T07:00:00+0000' },
    ]);
    expect(parseTotalValueInsights({ data: [] }, ['reach']).values).toEqual({});
  });

  it('posts a comment reply as JSON without a query token', async () => {
    const fetchImpl = vi.fn(async (_input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      expect(init?.method).toBe('POST');
      expect(JSON.parse(String(init?.body))).toEqual({ message: 'Thanks for sharing' });
      expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${TOKEN}`);
      return jsonResponse({ id: '17873440459141029' });
    });
    const reply = await createClient(fetchImpl).replyToComment('17873440459141021', 'Thanks for sharing');
    expect(reply.id).toBe('17873440459141029');
  });

  it('refuses access tokens in the query string and non-Instagram paths', () => {
    expect(() => buildInstagramUrl('v27.0', USER_ID, { access_token: TOKEN })).toThrow(/Authorization header/);
    expect(() => buildInstagramUrl('v27.0', 'https://evil.example/me')).toThrow(/Invalid Instagram API path/);
    expect(() => buildInstagramUrl('v27.0', '../secret')).toThrow(/Invalid Instagram API path/);
    expect(() => buildInstagramUrl('v27.0', USER_ID, {}, 'https://evil.example')).toThrow(/non-Meta Graph host/);
    const url = buildInstagramUrl('v27.0', `${USER_ID}/media`, { limit: 10 });
    expect(url.href.startsWith('https://graph.instagram.com/v27.0/')).toBe(true);
  });
});

function createClient(
  fetchImpl: typeof fetch,
  options?: { sleep?: (ms: number) => Promise<void>; loginType?: 'instagram' | 'unified' },
): InstagramClient {
  return new InstagramClient({
    tokenProvider: new StaticAccessTokenProvider(TOKEN),
    userId: USER_ID,
    apiVersion: 'v27.0',
    loginType: options?.loginType ?? 'instagram',
    fetchImpl,
    sleep: options?.sleep ?? (async () => {}),
    maxRetries: 1,
    timeoutMs: 1_000,
    logger: silentLogger,
  });
}

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}
