import { describe, expect, it, vi } from 'vitest';
import { loadEnvironment, type AppConfig } from '../config/environment.js';
import { StaticAccessTokenProvider } from '../instagram/instagram-auth.js';
import { InstagramClient } from '../instagram/instagram-client.js';
import { InstagramApiError } from '../instagram/instagram-errors.js';
import { replyToComment } from '../tools/comments.js';
import { getMediaPerformance, sortPerformanceItems, type PerformanceItem } from '../tools/performance.js';
import { createMcpServer } from '../tools/register.js';
import { redactSecrets } from '../utils/errors.js';
import { silentLogger } from '../utils/logger.js';
import {
  accountInsightsInput,
  getCommentsInput,
  listMediaInput,
  replyToCommentInput,
} from '../utils/validation.js';

const USER_ID = '17841400000000001';
const TOKEN = 'test-token';

describe('environment', () => {
  it('reports every missing required variable and does not echo secrets', () => {
    expect(() => loadEnvironment({})).toThrow(/INSTAGRAM_ACCESS_TOKEN/);
    expect(() => loadEnvironment({})).toThrow(/INSTAGRAM_USER_ID/);
    expect(() => loadEnvironment({ INSTAGRAM_ACCESS_TOKEN: 'super-secret-token' })).toThrow(/INSTAGRAM_USER_ID/);
    try {
      loadEnvironment({ INSTAGRAM_ACCESS_TOKEN: 'super-secret-token' });
    } catch (error) {
      expect((error as Error).message).not.toContain('super-secret-token');
    }
  });

  it('rejects usernames, invalid versions, and unknown flags', () => {
    expect(() =>
      loadEnvironment({ INSTAGRAM_ACCESS_TOKEN: TOKEN, INSTAGRAM_USER_ID: 'my.account' }),
    ).toThrow(/numeric/);
    expect(() =>
      loadEnvironment({
        INSTAGRAM_ACCESS_TOKEN: TOKEN,
        INSTAGRAM_USER_ID: USER_ID,
        INSTAGRAM_GRAPH_API_VERSION: 'latest',
      }),
    ).toThrow(/v27\.0/);
    expect(() =>
      loadEnvironment({
        INSTAGRAM_ACCESS_TOKEN: TOKEN,
        INSTAGRAM_USER_ID: USER_ID,
        INSTAGRAM_ENABLE_WRITE_TOOLS: 'yes',
      }),
    ).toThrow(/true or false/);
  });

  it('detects unified login from an EAA token and honors an explicit override', () => {
    const env = { INSTAGRAM_ACCESS_TOKEN: 'EAAGexample', INSTAGRAM_USER_ID: USER_ID };
    expect(loadEnvironment(env).loginType).toBe('unified');
    expect(loadEnvironment({ ...env, INSTAGRAM_LOGIN_TYPE: 'instagram' }).loginType).toBe('instagram');
    expect(loadEnvironment({ ...env, INSTAGRAM_ACCESS_TOKEN: 'IGAAexample' }).loginType).toBe('instagram');
    expect(() => loadEnvironment({ ...env, INSTAGRAM_LOGIN_TYPE: 'facebook' })).toThrow(/INSTAGRAM_LOGIN_TYPE/);
  });

  it('defaults to the documented API version and keeps writes disabled', () => {
    const config = loadEnvironment({
      INSTAGRAM_ACCESS_TOKEN: TOKEN,
      INSTAGRAM_USER_ID: USER_ID,
      INSTAGRAM_GRAPH_API_VERSION: '',
    });
    expect(config.apiVersion).toBe('v27.0');
    expect(config.loginType).toBe('instagram');
    expect(config.enableWriteTools).toBe(false);
    expect(config.enableCommentReplies).toBe(false);
    expect(config.logLevel).toBe('info');
  });
});

describe('tool input validation', () => {
  it('rejects out-of-range limits, bad ids, and overlong replies', () => {
    expect(listMediaInput.safeParse({ limit: 51 }).success).toBe(false);
    expect(listMediaInput.safeParse({ limit: 10, media_type: 'IMAGE' }).success).toBe(true);
    expect(listMediaInput.safeParse({ after: 'https://evil.example' }).success).toBe(false);
    expect(getCommentsInput.safeParse({ media_id: '17895695668004550', limit: 100 }).success).toBe(false);
    expect(getCommentsInput.safeParse({ media_id: 'abc', limit: 20 }).success).toBe(false);
    expect(replyToCommentInput.safeParse({ comment_id: '17873440459141021', message: '   ' }).success).toBe(false);
    expect(replyToCommentInput.safeParse({ comment_id: '17873440459141021', message: 'x'.repeat(2201) }).success).toBe(
      false,
    );
    expect(replyToCommentInput.safeParse({ comment_id: '17873440459141021', message: '  Thanks  ' }).success).toBe(true);
    expect(accountInsightsInput.safeParse({ metrics: ['viewers'] }).success).toBe(false);
    expect(accountInsightsInput.safeParse({ metrics: ['reach'], period: 'week' }).success).toBe(false);
    expect(accountInsightsInput.safeParse({ metrics: ['reach', 'views'] }).success).toBe(true);
  });
});

describe('write tools', () => {
  it('does not call Instagram when comment replies are disabled', async () => {
    const fetchImpl = vi.fn();
    const client = new InstagramClient({
      tokenProvider: new StaticAccessTokenProvider('IGAA_disabled_token_value'),
      userId: USER_ID,
      apiVersion: 'v27.0',
      fetchImpl,
      logger: silentLogger,
    });
    await expect(
      replyToComment(client, { enableWriteTools: false, enableCommentReplies: false }, {
        comment_id: '17873440459141021',
        message: 'Hello',
      }),
    ).rejects.toThrow(/disabled/);
    await expect(
      replyToComment(client, { enableWriteTools: true, enableCommentReplies: false }, {
        comment_id: '17873440459141021',
        message: 'Hello',
      }),
    ).rejects.toThrow(/INSTAGRAM_ENABLE_COMMENT_REPLIES/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('registers read-only tools and omits the reply tool unless both flags are on', () => {
    const disabled = registeredNames(baseConfig());
    expect(disabled).toEqual([
      'instagram_get_profile',
      'instagram_list_media',
      'instagram_get_media',
      'instagram_get_account_insights',
      'instagram_get_media_insights',
      'instagram_get_comments',
      'instagram_get_media_performance',
    ]);
    expect(disabled).not.toContain('instagram_reply_to_comment');

    const enabled = registeredNames(
      baseConfig({ enableWriteTools: true, enableCommentReplies: true }),
    );
    expect(enabled).toContain('instagram_reply_to_comment');
  });
});

describe('media performance', () => {
  it('sorts real zeros ahead of missing metrics', () => {
    const items: PerformanceItem[] = [
      item('a', { reach: 5 }),
      item('b', {}),
      item('c', { reach: 0 }),
    ];
    const sorted = sortPerformanceItems(items, 'reach');
    expect(sorted.map((entry) => entry.id)).toEqual(['a', 'c', 'b']);
    expect(sorted[1]?.sort_value).toBe(0);
    expect(sorted[2]?.sort_value_available).toBe(false);
    expect(sorted[2]?.sort_value).toBeUndefined();
  });

  it('stops on a rate limit and does not pad the remaining media', async () => {
    const client = {
      listMedia: async () => ({
        data: [
          { id: '17895695668004550', like_count: 2 },
          { id: '17895695668004551', like_count: 9 },
        ],
      }),
      getMediaInsights: async (mediaId: string) => {
        if (mediaId === '17895695668004551') {
          throw new InstagramApiError({
            kind: 'rate_limit',
            status: 429,
            message: 'slow down',
            retryable: true,
          });
        }
        return {
          media_id: mediaId,
          metrics: { reach: 4 },
          unavailable_metrics: ['views'],
          note: 'test',
        };
      },
    } as unknown as InstagramClient;

    const result = await getMediaPerformance(client, { limit: 2, sort_by: 'reach' });
    expect(result.incomplete).toBe(true);
    expect(result.data).toHaveLength(1);
    expect(result.data[0]?.id).toBe('17895695668004550');
    expect(result.stop_reason).toMatch(/rate-limited/);
    expect(JSON.stringify(result)).not.toContain('"reach": 0');
  });
});

describe('secret redaction', () => {
  it('removes bearer tokens and access_token query parameters', () => {
    const text = redactSecrets(
      `failed https://graph.instagram.com/v27.0/me?access_token=${'IGAA_live_token_value'} Authorization: Bearer EAAG_page_token_value`,
    );
    expect(text).not.toContain('IGAA_live_token_value');
    expect(text).not.toContain('EAAG_page_token_value');
    expect(text).toContain('access_token=[REDACTED]');
    expect(text).toContain('Bearer [REDACTED]');
  });
});

function item(id: string, insights: Record<string, number>): PerformanceItem {
  return {
    id,
    insights,
    unavailable_metrics: [],
    sort_value_available: false,
  };
}

function baseConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    accessToken: TOKEN,
    userId: USER_ID,
    apiVersion: 'v27.0',
    loginType: 'instagram',
    enableWriteTools: false,
    enableCommentReplies: false,
    logLevel: 'silent',
    requestTimeoutMs: 15_000,
    ...overrides,
  };
}

function registeredNames(config: AppConfig): string[] {
  const server = createMcpServer(config);
  const tools = (server as unknown as { _registeredTools?: Record<string, unknown> })._registeredTools;
  if (tools === undefined) {
    throw new Error('MCP server did not expose registered tools.');
  }
  return Object.keys(tools);
}
