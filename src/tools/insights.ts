import type { AccountInsightsInput as ClientAccountInsightsInput, InstagramClient } from '../instagram/instagram-client.js';
import type { AccountInsightsResult, MediaInsightsResult } from '../instagram/instagram-types.js';
import type { AccountInsightsInput, MediaInsightsInput } from '../utils/validation.js';

export const ACCOUNT_INSIGHTS_DESCRIPTION =
  'Read account-level insights for the authenticated Instagram professional account. Default metrics are reach, views, accounts_engaged, and total_interactions for period=day as totals. You can also request comments, likes, shares, saves, replies, reposts, profile_links_taps, or follows_and_unfollows. follower_count is the daily new-follower series and must be requested by itself; the current follower total is followers_count from instagram_get_profile. Metrics that Instagram omits are listed in unavailable_metrics and are not zero. viewers, total_views, active_follower_count, follower_demographics_percentage, and impressions are not requested. Requires instagram_business_manage_insights. Read-only.';

export const MEDIA_INSIGHTS_DESCRIPTION =
  'Read lifetime insights for one media object owned by the authenticated professional account. The metric set depends on media type and media_product_type (feed, Reels, or story). Typical metrics include reach, views, likes, comments, shares, saves, reposts, and total_interactions. Reel-only and story-only metrics are requested only when the product type is known. Metrics Instagram does not return are listed in unavailable_metrics and are not reported as zero. Album children and expired stories often have no insights. Requires instagram_business_manage_insights. Read-only.';

export async function getAccountInsights(
  client: InstagramClient,
  input: AccountInsightsInput,
): Promise<AccountInsightsResult> {
  const query: ClientAccountInsightsInput = {};
  if (input.metrics !== undefined) {
    query.metrics = input.metrics;
  }
  if (input.period !== undefined) {
    query.period = input.period;
  }
  if (input.since !== undefined) {
    query.since = input.since;
  }
  if (input.until !== undefined) {
    query.until = input.until;
  }
  return client.getAccountInsights(query);
}

export async function getMediaInsights(
  client: InstagramClient,
  input: MediaInsightsInput,
): Promise<MediaInsightsResult> {
  return client.getMediaInsights(input.media_id);
}
