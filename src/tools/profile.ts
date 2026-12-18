import type { InstagramClient } from '../instagram/instagram-client.js';
import type { InstagramProfile } from '../instagram/instagram-types.js';

export const GET_PROFILE_DESCRIPTION =
  'Read the authenticated Instagram professional account: ids, username, account type, name, profile picture URL, follower and following counts, and media count, when Instagram returns those fields. Read-only. Use the numeric user_id from this result as the account id. Followers here are the current total (followers_count), which is different from the follower_count insights series.';

export async function getProfile(client: InstagramClient): Promise<InstagramProfile> {
  return client.getProfile();
}
