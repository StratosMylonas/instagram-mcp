# Instagram MCP Server

[![CI](https://github.com/StratosMylonas/instagram-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/StratosMylonas/instagram-mcp/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522-339933?logo=nodedotjs&logoColor=white)
![MCP](https://img.shields.io/badge/MCP-SDK%20v2-000000)
![Tests](https://img.shields.io/badge/tests-Vitest-6E9F18?logo=vitest&logoColor=white)
![License](https://img.shields.io/badge/license-MIT-blue)

A [Model Context Protocol](https://modelcontextprotocol.io) server that lets AI assistants such as Cursor read an Instagram professional account through **Meta's official Graph API**. You ask in plain language, for example *"Which of my last 10 Reels kept viewers watching longest?"*, and the assistant calls typed, validated tools instead of guessing.

It runs locally over stdio. It has no HTTP server, no database, no scraping, and no private endpoints.

```text
You:       Rank my last 5 Reels by reach and tell me what the top ones have in common.

Assistant: → instagram_get_media_performance { "limit": 5, "sort_by": "reach" }

           Your top two Reels reached roughly 3× more accounts than the rest, and viewers
           watched them about 3× longer on average...
```

## Features

- **Seven read-only tools** for profile, media, account insights, media insights, comments, and a performance ranking that combines them.
- **One optional write tool** for replying to a comment. It's off by default, requires two explicit flags, and is only registered when both are set.
- **Both Meta login flavors.** It works with Instagram Login tokens (`IGAA…` on `graph.instagram.com`) and Unified Login tokens (`EAA…` on `graph.facebook.com`), and detects which one from the token.
- **Honest data.** Metrics Instagram doesn't return are reported as unavailable, never as `0`. Ranking puts items with missing data last instead of treating them as zero.
- **Adapts to media type.** It requests Reel-only, feed, or story metrics based on the media's product type. If Meta rejects a batch, it falls back to fetching metrics one at a time.
- **Resilient client.** Request timeouts, one retry for rate limits and transient errors with `Retry-After` support, no retries for auth or validation errors, and an early stop in the bulk tool when Meta throttles.
- **Security-first.** The token travels in the `Authorization` header only. Hosts are on a fixed allowlist, IDs and cursors are pattern-checked before they reach a URL, error text is redacted for tokens, and nothing is logged to stdout.

## Tools

| Tool | What it returns |
| --- | --- |
| `instagram_get_profile` | Username, name, bio, follower/following/media counts |
| `instagram_list_media` | Recent posts and Reels with caption, permalink, likes, comments; cursor pagination |
| `instagram_get_media` | Metadata for one post or Reel |
| `instagram_get_account_insights` | Daily account reach, views, accounts engaged, interactions, and more |
| `instagram_get_media_insights` | Lifetime reach, views, likes, comments, shares, saves, reposts, watch time |
| `instagram_get_comments` | Comments with author, likes, hidden state, and the first replies |
| `instagram_get_media_performance` | Recent media with insights, sorted by reach, views, likes, comments, or interactions |
| `instagram_reply_to_comment` | *Write, disabled by default.* Posts one public reply |

## Architecture

```mermaid
flowchart LR
    A[Cursor / MCP client] -- JSON-RPC over stdio --> B[index.ts<br/>config + serveStdio]
    B --> C[tools/*<br/>schemas + descriptions]
    C --> D[InstagramClient]
    D --> E[AccessTokenProvider]
    D -- HTTPS + Bearer --> F[(graph.instagram.com<br/>or graph.facebook.com)]
```

```text
src/
├── index.ts                 Entry point: validate config, serve MCP over stdio
├── config/                  .env loading and strict environment validation
├── instagram/
│   ├── instagram-client.ts  HTTP, timeouts, retries, field fallback, response mapping
│   ├── instagram-auth.ts    AccessTokenProvider interface (static token today, OAuth-ready)
│   ├── instagram-insights.ts  Metric rules per account and media type
│   ├── instagram-errors.ts  Graph error classification (auth, permission, rate limit, ...)
│   └── instagram-pagination.ts  Cursor extraction that never leaks paging URLs
├── tools/                   MCP tool registration and thin handlers
├── utils/                   Zod schemas, stderr logger, safe error formatting
└── tests/                   Vitest suites with mocked Meta responses
```

The MCP layer only maps validated input to client calls, so all Instagram-specific behavior lives in one testable client. Authentication sits behind `AccessTokenProvider`. A refresh-capable OAuth provider can replace the static token without touching the client or the tools.

### Design decisions

- **Missing ≠ zero.** Meta returns an empty data set, not `0`, when a metric isn't available, and the server preserves that distinction all the way to the model. An assistant that reads "0 reach" draws the wrong conclusion. One that reads "reach unavailable" doesn't.
- **Pagination without URLs.** Meta's `paging.next` URLs can embed an access token, so the server returns only the opaque `after` cursor.
- **Writes are opt-in twice.** The reply tool isn't even advertised to the model unless both `INSTAGRAM_ENABLE_WRITE_TOOLS` and `INSTAGRAM_ENABLE_COMMENT_REPLIES` are `true`.
- **Pinned, configurable API version.** It defaults to `v27.0` and can be overridden with `INSTAGRAM_GRAPH_API_VERSION`. Nothing guesses the "latest" version at runtime.

## Quick start

**Requirements:** Node.js 22 or newer, an Instagram **Business or Creator** account, and a Meta Business app with an Instagram access token. The [setup guide](docs/SETUP.md) walks through creating the app and token step by step.

```bash
git clone https://github.com/StratosMylonas/instagram-mcp.git
cd instagram-mcp
npm install
cp .env.example .env        # add INSTAGRAM_ACCESS_TOKEN and INSTAGRAM_USER_ID
npm run build
```

### Connect to Cursor

```bash
cp .cursor/mcp.json.example .cursor/mcp.json
```

```json
{
  "mcpServers": {
    "instagram": {
      "type": "stdio",
      "command": "node",
      "args": ["${workspaceFolder}/dist/index.js"],
      "envFile": "${workspaceFolder}/.env"
    }
  }
}
```

Enable **instagram** under **Customize** in Cursor (or restart it) and ask about your account. Any other MCP client that can launch a stdio command works the same way.

## Configuration

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `INSTAGRAM_ACCESS_TOKEN` | ✓ | | Instagram (`IGAA…`) or Unified Login (`EAA…`) token |
| `INSTAGRAM_USER_ID` | ✓ | | Numeric professional account ID |
| `INSTAGRAM_LOGIN_TYPE` | | `auto` | `auto`, `instagram`, or `unified` |
| `INSTAGRAM_GRAPH_API_VERSION` | | `v27.0` | Graph API version |
| `INSTAGRAM_ENABLE_WRITE_TOOLS` | | `false` | Master switch for write tools |
| `INSTAGRAM_ENABLE_COMMENT_REPLIES` | | `false` | Enables the reply tool (with the master switch) |
| `INSTAGRAM_REQUEST_TIMEOUT_MS` | | `15000` | Per-request timeout, 1000–60000 |
| `LOG_LEVEL` | | `info` | Pino level; logs go to stderr |

Required permissions:

| Login type | Permissions |
| --- | --- |
| Instagram Login | `instagram_business_basic`, `instagram_business_manage_insights`, `instagram_business_manage_comments` |
| Unified Login | `instagram_basic`, `instagram_manage_insights`, `instagram_manage_comments` |

Tokens are supplied manually and are **not** refreshed by the server. See [token renewal](docs/SETUP.md#part-8--renew-the-token-before-it-expires).

## Development

```bash
npm run dev         # run from source with tsx
npm test            # Vitest, mocked fetch, no credentials needed
npm run typecheck   # strict TypeScript, including tests
npm run check       # typecheck + test + build
```

The test suite covers config validation, auth and host selection, retry and no-retry paths, rate limits, permission errors, pagination, missing insights, input validation, secret redaction, and the disabled-by-default write tool. CI runs it on Node 22 and 24.

## Limitations

These come from Meta's API rather than from this server:

- Only the professional account that owns the token is accessible.
- Insights can lag up to 48 hours. Story insights expire after about 24 hours. Carousel children have no insights.
- Follower-based metrics generally need 100+ followers.
- Comments come at most 50 per request. Replies can't be posted on hidden or live-video comments.
- With Instagram Login, `caption` and `media_product_type` may be unavailable. The server retries without those fields instead of failing.
- Publishing is out of scope for this version.

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| Error code `190` | Expired, revoked, or malformed token |
| Error code `10` / `200` | Missing permission. Add it and **generate a new token** |
| Server missing in Cursor | `dist/` not built, invalid `mcp.json`, or `node` not on `PATH`. Check **Output › MCP Logs** |
| Empty insights | Normal for new or small-audience content. Shown as unavailable, not zero |

More fixes are in the [setup guide](docs/SETUP.md#part-9--troubleshooting).

## License

[MIT](LICENSE). Use of the Instagram Platform is subject to [Meta's Platform Terms](https://developers.facebook.com/terms/). This project is not affiliated with or endorsed by Meta.
