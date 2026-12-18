# Setup guide: connect Instagram and run in Cursor

This guide walks through every step from a fresh Instagram account to asking Cursor about your posts. Plan on 20–30 minutes the first time.

Commands are shown for **PowerShell on Windows**. On macOS or Linux, use `cp` instead of `Copy-Item`, `curl -H "Authorization: Bearer $TOKEN" <url>` instead of `Invoke-RestMethod`, and forward slashes in paths.

Run commands from the folder you cloned the project into unless a step says otherwise:

```powershell
cd path\to\instagram-mcp
```

> Meta renames dashboard menus from time to time. If a label below doesn't match exactly, look for the closest equivalent. The API calls and permission names are stable.

---

## Part 1 — Check what you need

### 1.1 Node.js 22 or newer

```powershell
node -v
```

You need `v22.x` or higher. If the command fails or shows an older version, install the LTS release from [nodejs.org](https://nodejs.org) and open a new terminal.

### 1.2 An Instagram professional account

The Instagram API only works with **Business** or **Creator** accounts. Personal accounts are rejected.

To check or switch, in the Instagram mobile app:

1. Open your profile and tap the **☰** menu.
2. Tap **Settings and activity**.
3. Scroll to **For professionals** and tap **Account type and tools**.
4. If you see **Switch to personal account**, you're already professional and can skip this step.
5. Otherwise tap **Switch to professional account**, pick a category, and choose **Creator** or **Business**.

Switching is free and reversible. You do **not** need a Facebook Page for this setup.

### 1.3 A Meta developer account

1. Go to [developers.facebook.com](https://developers.facebook.com) and log in with a Facebook account.
2. If prompted, click **Get Started** and finish registration (accept terms, verify your phone or email).

---

## Part 2 — Create the Meta app

### 2.1 Create the app

1. Go to [developers.facebook.com/apps](https://developers.facebook.com/apps) and click **Create app**.
2. Enter an app name such as `My Instagram MCP` and your contact email.
3. When asked for a **use case**, choose **Manage messaging & content on Instagram**. (If you're asked for an app type instead, choose **Business**.)
4. Skip connecting a business portfolio unless you already use one.
5. Finish the wizard. You may be asked for your Facebook password.

You now land on the app dashboard. The app is in **Development mode**, which is fine. You don't need App Review for your own account.

### 2.2 Turn on the permissions

1. In the left menu, open the Instagram use case. It may be under **Use cases > Customize** or directly under **Instagram**.
2. Find the **Permissions** list and make sure these three are added:

| Permission | What it unlocks |
| --- | --- |
| `instagram_business_basic` | Profile and media (required) |
| `instagram_business_manage_insights` | Reach, views, and other insights |
| `instagram_business_manage_comments` | Reading comments and usernames, and replies if you enable them |

Don't add publishing or messaging permissions. This server doesn't use them.

### 2.3 Open the API setup page

In the left menu, open **Instagram > API setup with Instagram business login**. You'll see numbered steps. Only step 1, **Generate access tokens**, matters here. Ignore webhooks and the business login redirect settings.

---

## Part 3 — Connect your Instagram account and get a token

### 3.1 Add your Instagram account

1. Under **Generate access tokens**, click **Add account**.
2. A popup opens Instagram. Log into the professional account from Part 1.
3. Review the requested permissions and click **Allow**.
4. Your account appears in the list.

**If the account doesn't appear or you see an error:**

1. In the left menu, open **App roles > Roles**.
2. Click **Add People**, choose **Instagram Tester**, and enter your Instagram username.
3. In the Instagram app, go to **Settings > Apps and websites > Tester invites** and accept the invite. On desktop it's at instagram.com under **Settings > Apps and websites**.
4. Return to the API setup page and try **Add account** again.

### 3.2 Generate the token

1. Click **Generate token** next to your account.
2. Log in again if asked and approve.
3. Copy the token. It usually starts with `IGAA` and is long.

Treat this token like a password. Anyone who has it can read your account data. Don't paste it into chats, screenshots, or committed files.

Tokens from the dashboard are **long-lived, about 60 days**. Part 8 explains how to renew one.

### If your token starts with `EAA`

Some apps show **Instagram API (unified login)** under **Configure your app**. That flow issues `EAA…` tokens for `graph.facebook.com` instead of `IGAA…` tokens. The server detects this automatically, so you don't need to change anything (`INSTAGRAM_LOGIN_TYPE=auto`).

Differences for unified login:

- Permissions have different names: `instagram_basic`, `instagram_manage_insights`, `instagram_manage_comments`. Meta's default configuration **doesn't include `instagram_manage_insights`**. Open the configuration's **Preview**, click **Edit permissions**, add it, then click **Generate token** again. Without it, both insight tools return error code `10`.
- Your user ID is the number shown under your account name in **Generate access tokens**. You can skip 3.3.
- The `Invoke-RestMethod` checks in 3.3 and 3.4 use `graph.instagram.com` and won't work with an `EAA` token. Use `https://graph.facebook.com/v27.0/...` instead.
- The configuration preview shows the token's expiry. The refresh command in Part 8, option B, is for `IGAA` tokens only. For unified login, generate a new token.

### 3.3 Find your numeric user ID

Put the token in a variable so it's easy to reuse in this terminal session:

```powershell
$token = "PASTE_YOUR_TOKEN_HERE"
Invoke-RestMethod -Uri "https://graph.instagram.com/v27.0/me?fields=user_id,username" -Headers @{ Authorization = "Bearer $token" }
```

You'll see something like:

```
user_id           username
-------           --------
17841400000000001 your_username
```

Copy the **`user_id`**. That's your `INSTAGRAM_USER_ID`.

> Use `user_id`, not `id`. If you also request `id`, you'll get a different, app-scoped number that **won't work** for media and insights. Your username won't work either.

### 3.4 Optional: confirm the permissions work

Each of these should return data rather than an error. Replace `YOUR_USER_ID`:

```powershell
$userId = "YOUR_USER_ID"

# Profile (instagram_business_basic)
Invoke-RestMethod -Uri "https://graph.instagram.com/v27.0/${userId}?fields=username,media_count,followers_count" -Headers @{ Authorization = "Bearer $token" }

# Insights (instagram_business_manage_insights)
Invoke-RestMethod -Uri "https://graph.instagram.com/v27.0/${userId}/insights?metric=reach&period=day&metric_type=total_value" -Headers @{ Authorization = "Bearer $token" }
```

An error with code `10` or `200` means a permission is missing. Go back to Part 2.2, add it, and **generate a new token**. Existing tokens don't pick up new permissions.

---

## Part 4 — Configure the project

### 4.1 Create `.env`

```powershell
Copy-Item .env.example .env
notepad .env
```

Fill in the first two values. No quotes and no spaces around `=`:

```
INSTAGRAM_ACCESS_TOKEN=IGAAxxxxxxxxxxxxxxxxxxxxxxxx
INSTAGRAM_USER_ID=17841400000000001
INSTAGRAM_GRAPH_API_VERSION=v27.0
INSTAGRAM_ENABLE_WRITE_TOOLS=false
INSTAGRAM_ENABLE_COMMENT_REPLIES=false
LOG_LEVEL=info
```

Save and close Notepad.

What each setting does:

| Setting | Meaning |
| --- | --- |
| `INSTAGRAM_ACCESS_TOKEN` | The token from 3.2 |
| `INSTAGRAM_USER_ID` | The `user_id` from 3.3 |
| `INSTAGRAM_GRAPH_API_VERSION` | Meta API version. Leave `v27.0` unless Meta retires it. |
| `INSTAGRAM_ENABLE_WRITE_TOOLS` / `INSTAGRAM_ENABLE_COMMENT_REPLIES` | Both must be `true` to enable comment replies. Leave them `false` for read-only use. |
| `LOG_LEVEL` | Use `debug` when troubleshooting |

`.env` is in `.gitignore`, so git won't commit it.

The server reads `.env` from the project folder on its own, wherever it's launched from. Values set directly in the environment take priority over the file.

### 4.2 Install and build

```powershell
npm install
npm run build
```

`npm run build` creates `dist\index.js`, which is the file Cursor runs. Run it again whenever you change the source code.

### 4.3 Optional: run the tests

```powershell
npm test
```

All tests should pass. They use fake API responses and never contact Instagram.

### 4.4 Check that the server starts

```powershell
npm start
```

**Success** looks like a single JSON log line on the screen containing `"msg":"Instagram MCP server listening on stdio"`. After that it looks frozen. That's normal: it's waiting for Cursor to talk to it. Press **Ctrl+C** to stop it.

**Failure** prints an error and exits. For example, `Missing required environment variable(s): INSTAGRAM_ACCESS_TOKEN` means `.env` is missing or empty. Fix it and try again.

Starting the server doesn't call Instagram, so an expired token won't show up here. It shows up on the first tool call.

---

## Part 5 — Connect to Cursor

You can register the server for **this project only** (5A) or for **every project** (5B). Pick one.

### 5A — This project only (recommended)

```powershell
Copy-Item .cursor\mcp.json.example .cursor\mcp.json
```

That creates `.cursor\mcp.json` with:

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

`${workspaceFolder}` is the open project folder. The file contains no secrets, because the token stays in `.env`.

The tools are only available when Cursor has **this folder** open.

### 5B — Every project

Open your global config. Create the folder and file if they don't exist:

```powershell
New-Item -ItemType Directory -Force "$HOME\.cursor" | Out-Null
notepad "$HOME\.cursor\mcp.json"
```

Paste this. It uses **absolute paths with forward slashes**, because `${workspaceFolder}` would point at whatever other project you have open:

```json
{
  "mcpServers": {
    "instagram": {
      "type": "stdio",
      "command": "node",
      "args": ["C:/path/to/instagram-mcp/dist/index.js"],
      "envFile": "C:/path/to/instagram-mcp/.env"
    }
  }
}
```

If the file already has other servers, add the `"instagram": { ... }` block inside the existing `"mcpServers"` object instead of replacing the file. Watch the commas.

### 5.1 Load the server

1. Save the file.
2. Restart Cursor, or open **Customize** in the sidebar, find **instagram** under MCP servers, and turn it on. If it's already on, turn it off and on again.
3. A green or active indicator means it connected. You should see seven tools listed.

### 5.2 If `node` isn't found

Cursor may not see the same `PATH` as your terminal. Find the full path to Node:

```powershell
(Get-Command node).Source
```

Put that path in `"command"` with forward slashes, for example `"C:/Program Files/nodejs/node.exe"`.

---

## Part 6 — Use it

Open a chat in Cursor with the project open and ask in plain language:

| Ask | Tool used |
| --- | --- |
| "What's my Instagram username, follower count, and number of posts?" | `instagram_get_profile` |
| "List my last 10 Instagram posts with links." | `instagram_list_media` |
| "Show me only the videos from my recent posts." | `instagram_list_media` with a type filter |
| "Get details for post 17895695668004550." | `instagram_get_media` |
| "How many accounts did I reach over the last 7 days?" | `instagram_get_account_insights` |
| "Show insights for my latest post." | `instagram_list_media`, then `instagram_get_media_insights` |
| "Show the comments on my latest post." | `instagram_get_comments` |
| "Rank my last 15 posts by reach." | `instagram_get_media_performance` |

Cursor asks for approval before each tool call by default. Click the arrow next to the tool name to see the exact arguments before you approve.

Things to expect:

- **Missing numbers are left out, not shown as zero.** If a metric isn't in the result, Instagram didn't return it. That's common for very new posts, carousel items, expired stories, and small accounts.
- **Insights can lag up to 48 hours.**
- **Captions may be missing.** Meta documents captions as a Facebook Login field. If Instagram Login won't return it, the permalink still opens the post.
- **Follower metrics** such as `follower_count` and `follows_and_unfollows` usually need at least 100 followers.
- **Comments** come 50 per request at most.

---

## Part 7 — Optional: enable comment replies

Replies are off by default. When enabled, the tool posts a **public** reply as you, so only turn it on if you want that.

1. Edit `.env`:

   ```
   INSTAGRAM_ENABLE_WRITE_TOOLS=true
   INSTAGRAM_ENABLE_COMMENT_REPLIES=true
   ```

2. Reload the server in **Customize** (off, then on).
3. A tool named `instagram_reply_to_comment` appears.
4. Ask explicitly, for example: *"Reply 'Thank you!' to comment 17873440459141021."* Approve the tool call only after checking the message text.

The server never drafts or sends replies on its own. Instagram rejects replies to hidden comments and to live video comments. Set both values back to `false` to turn replies off.

---

## Part 8 — Renew the token before it expires

Dashboard tokens last about **60 days**. This server does **not** renew them automatically. When a token expires, every tool returns an error with code `190`.

**Option A — Generate a new one (simplest).** Repeat Part 3.2, paste the new token into `.env`, and reload the server in Cursor.

**Option B — Extend the current token.** This works only while the token is still valid and at least 24 hours old:

```powershell
$token = "YOUR_CURRENT_TOKEN"
Invoke-RestMethod -Uri "https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=$token"
```

The response contains a new `access_token` and `expires_in` in seconds (about 5,184,000 seconds, or 60 days). Put the new token in `.env` and reload the server.

> Option B sends the token in the URL because that's the form Meta documents for this endpoint. Run it in your own terminal, not anywhere that records URLs.

Tip: put a calendar reminder about 50 days after you generate a token.

---

## Part 9 — Troubleshooting

### Where to see errors

- **Cursor:** press **Ctrl+Shift+U**, then choose **MCP Logs** in the Output panel dropdown. Server startup errors and log lines appear here.
- **Terminal:** run `npm start` to see startup errors directly.
- For more detail, set `LOG_LEVEL=debug` in `.env` and reload. Logs never include your token.

### Common problems

| Symptom | Cause and fix |
| --- | --- |
| Server not listed in Customize | `mcp.json` is in the wrong place or has a JSON error. It must be `.cursor\mcp.json` in the project root, or `%USERPROFILE%\.cursor\mcp.json`. A trailing comma breaks the whole file. |
| Server listed but red or failed | `dist\index.js` is missing (run `npm run build`), or `node` isn't found (see Part 5.2). Check MCP Logs. |
| `Missing required environment variable(s)` | `.env` is missing, empty, or saved as `.env.txt`. Check with `Get-ChildItem -Force .env`. |
| `INSTAGRAM_USER_ID must be the numeric ...` | You used a username or the app-scoped `id`. Use `user_id` from Part 3.3. |
| Error code `190` | The token expired, was revoked, or was copied incompletely. See Part 8. |
| Error code `10`, `200`, or HTTP 403 | A permission is missing. Add it in Part 2.2 and **generate a new token**. |
| Error says the account isn't professional | Switch the account type (Part 1.2), then generate a new token. |
| Rate limit error (code `4`, `17`, `32`, or `613`) | Too many calls. Wait a few minutes and use a smaller `limit`, especially for the performance tool. |
| Insights are empty | Often normal (see Part 6). Make sure the token has `instagram_business_manage_insights`. |
| `instagram_reply_to_comment` missing | Both flags must be `true`, then reload the server (Part 7). |
| Changes to code or `.env` have no effect | Run `npm run build` after code changes, then turn the server off and on in Customize. |

### Revoking access

To cut off access completely:

- Remove the app in Instagram under **Settings > Apps and websites**, or
- Delete the app at developers.facebook.com.

Then delete the token from `.env`.

---

## Quick reference

```powershell
cd path\to\instagram-mcp
npm install          # once
npm run build        # after any code change
npm test             # optional
npm start            # manual check; Ctrl+C to stop
```

| File | Purpose |
| --- | --- |
| `.env` | Your token and settings (never commit) |
| `.cursor\mcp.json` | Tells Cursor how to start the server |
| `dist\index.js` | Built server that Cursor runs |
