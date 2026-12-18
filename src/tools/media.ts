import type { InstagramClient } from '../instagram/instagram-client.js';
import type { MediaItem, MediaPage } from '../instagram/instagram-types.js';
import type { GetMediaInput, ListMediaInput } from '../utils/validation.js';

export const LIST_MEDIA_DESCRIPTION =
  'List recent media on the authenticated Instagram professional account. Returns id, media type, caption when Instagram provides it, permalink, timestamp, like count, comment count, and media URL when those fields are present. Supports cursor pagination via paging.after. An optional media_type filter applies to the current page only; use the next cursor to keep scanning. Caption and media_product_type are Facebook Login fields in Meta\'s media reference, so Instagram Login may omit them. Missing counts are omitted, not zero. Read-only.';

export const GET_MEDIA_DESCRIPTION =
  'Read one Instagram post, Reel, or other media object owned by the authenticated professional account. Returns the same metadata as instagram_list_media for a single id. Read-only. Does not include insights; use instagram_get_media_insights for reach, views, saves, and shares.';

export async function listMedia(client: InstagramClient, input: ListMediaInput): Promise<MediaPage> {
  return client.listMedia({
    limit: input.limit ?? 10,
    ...(input.after === undefined ? {} : { after: input.after }),
    ...(input.media_type === undefined ? {} : { mediaType: input.media_type }),
  });
}

export async function getMedia(client: InstagramClient, input: GetMediaInput): Promise<MediaItem> {
  return client.getMedia(input.media_id);
}
