import { ConfigurationError } from '../utils/errors.js';

/**
 * Supplies the Instagram user access token for each request.
 * StaticAccessTokenProvider reads the manual token from configuration and does not refresh it.
 * An OAuth provider can replace it later without changing InstagramClient.
 */
export interface AccessTokenProvider {
  getAccessToken(): Promise<string>;
}

export class StaticAccessTokenProvider implements AccessTokenProvider {
  constructor(private readonly accessToken: string) {
    if (accessToken.trim().length === 0) {
      throw new ConfigurationError('Instagram access token is empty.');
    }
  }

  getAccessToken(): Promise<string> {
    return Promise.resolve(this.accessToken);
  }
}

export function bearerAuthorization(accessToken: string): string {
  return `Bearer ${accessToken}`;
}
