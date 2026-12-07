# CopilotKit OpenBot: how its app store and connectors work

- Repo: https://github.com/CopilotKit/openbot (MIT)
- Commit: `25ad35b1c001ef7990b74a4b33e4b7a242675974` (2026-12-07), shallow clone, read with grep/sed/cat only.
- Paths below are relative to that clone. `file:line` points at the clone.
- Not to be confused with the nightly-labs OpenBot in `openbot-rakazo.md`.

## The short version

OpenBot has two tiers. A small curated catalogue of MCP servers, and a broker directory (Composio or Arcade) that adds about 1,500 more apps. Each app is added once for the organization. Each person then connects their own account. A grant then gives a Bot some or all of an app's actions. Every call goes through one server gateway that checks the grant, the approval policy and the audit log.

**Big caveat.** The server is not in this repo. It ships as a published Docker image (`docs/architecture.md:25`, `README.md:97`). The catalogue file itself, the token refresh code, the tool wrapper and the approvals service are not readable here. What follows comes from the OpenAPI spec, the generated client, the React app, the tests and the docs. Anything that needs server code is marked "not visible".

## 1. Where catalogue entries come from

**Two sources, both reached through one call.** `listAppDirectory` returns the catalogue first, then the "wider directory" (`api/openapi/apps.yaml:663-744`, description at `:1482-1485`, schema `AppDirectoryEntry` `:1616-1625`).

**The catalogue is static code on the server.** It is "OpenBot's own catalogue" (`api/openapi/apps.yaml:1486-1488`). The docs call it "the server's plugin catalogue" and say adding a provider means adding an entry there (`docs/web-research.md:34`). The entry file is not in this repo. `app/tests/fixtures/arcade-catalogue.json` is not the catalogue. Its own note says it is Arcade tool metadata captured from the live Arcade API on 2026-09-15 (`:2`).

**How many ship.** The count is not stated anywhere. From the docs and changelog, the named entries are:
- Parallel Search, Exa Search and Firecrawl, each in a free and an API-key variant, so six (`docs/web-research.md:5-12`).
- Google Drive and Notion (`docs/architecture.md:386`).
- Routines, a builtin (`app/src/lib/connections/rows.ts:224`).
- Tests also mention `catalogue:linear`, `catalogue:fireflies`, `catalogue:brave`, but I could not confirm they ship.

So roughly 10 to 15. Personal edition hides the team-only ones (Drive, Notion) because it reaches them through Composio instead (`docs/plugins/google-drive.md:14`, `docs/plugins/notion.md:10`; `api/openapi/apps.yaml:687` (personal edition leaves out team entries)).

**The wider directory is a broker.** `directoryProvider` is `composio` or `arcade` (`api/openapi/apps.yaml:1665-1670`). Composio published 1,540 apps on 2026-09-13 (`docs/plugins/composio.md:243`). Its apps are read page by page and searched in the server process (`composio.md:173-180`). The deployment holds one key, `COMPOSIO_API_KEY` or `ARCADE_API_KEY`, set in the environment only (`composio.md:23-25`, `arcade.md:41-42`). OpenBot Desktop gets a Composio project provisioned for it after CopilotKit sign-in (`composio.md:40-51`, `docs/desktop-install.md:366-380`).

**Not used.** I found no reference to the official MCP registry, Smithery or Glama anywhere in the repo.

**What a contributor writes for a catalogue entry.** The file is not visible, but its shape is. The public type `CatalogueAppEntry` has these fields (`api/openapi/apps.yaml:1486-1525`):

| Field | Meaning |
|---|---|
| `id` | `catalogue:<key>`, also the app id once added |
| `title`, `summary`, `vendor`, `docsUrl` | display text |
| `auth` | `none`, `deployment-bearer`, `user-oauth`, `builtin` |
| `perInstance` | vendor gives each customer a host |
| `oneStep` | connects with nothing typed first |

From the docs, the server-side entry also has these (not visible as code):
- The MCP URL, "from the catalogue rather than the request" (`CHANGELOG.md:12591`).
- `auth: { kind: "deployment-bearer", header }` for a vendor with its own key header (`docs/web-research.md:34`).
- `readTools` or a list of write tools, to classify read versus write (`web-research.md:32`, `docs/plugins/notion.md:54`).
- An anchored host pattern for per-instance vendors (`CHANGELOG.md:12591-12592`).

Research providers also need a line in `shared/research.ts` (`web-research.md:34`).

## 2. Each auth kind, end to end

**`none`.** Nothing to type, no account. The app is just added. The tile action is `add` and the row is marked `noAccount` (`app/src/lib/connections/rows.ts:313-317`). Examples: Parallel, Exa and Firecrawl free variants.

**`deployment-bearer`.** One key an administrator gives for everybody.
1. The UI shows an "Access token" row and a token dialog (`app/src/components/manage/plugin-page.tsx:1254-1280`).
2. The key is stored in the credential vault. Adding is two writes: `storeMcpToken` makes the credential, then `createApp` points at it by `credentialId` (`plugin-page.tsx:662-668`; `apps.yaml:1218-1224`).
3. The server sends it with every call, as a Bearer token or in the vendor's own header (`web-research.md:12`, `:34`).
4. Only an administrator may give such a key (`apps.yaml:68-74`).

**`user-oauth`.** Each person signs in with their own account.
- **Who registers the OAuth client.** It depends on the vendor.
  - **Dynamic client registration (RFC 7591).** The app flag is `dynamicClient`: "OpenBot registers its own OAuth client with the app's vendor, so an administrator has none to set" (`apps.yaml:1058-1063`). Notion works this way (`docs/plugins/notion.md:25-31`). The UI row reads "registers itself with the vendor on first connect. There is nothing to paste" (`plugin-page.tsx:1282-1300`).
  - **Admin-registered client.** For Google Drive, an administrator creates a Google Cloud OAuth client and pastes the id and secret into OpenBot (`docs/plugins/google-drive.md:29-68`). The redirect URI is `<OPENBOT_PUBLIC_URL>/api/plugins/oauth/callback` (`google-drive.md:51-56`). API: `setAppOAuthClient`, "for a catalogue app whose vendor doesn't let OpenBot register one itself" (`apps.yaml:609-662`). `getAppSetup` gives the exact redirect URI to register (`apps.yaml:1652-1675`). UI: the "OAuth client" row (`plugin-page.tsx:1304-1325`).
- **Flow.** `connectApp` answers `consent` with a sign-in URL, or `form`, or `connected` (`api/openapi/connections.yaml:105-135`). The client opens the vendor page. On return it calls `confirmConnection`, because "coming back from a sign-in page proves nothing" (`connections.yaml:112-125`). PKCE S256, the `resource` parameter and the `iss` check are used (`docs/plugins/mcp-by-url.md:17-21`).
- **Where tokens live.** Encrypted in the vault as an `mcp_user_token`, using `KEY_ENCRYPTION_KEY` (`mcp-by-url.md:22-24`, `google-drive.md:68`, `docs/architecture.md:489`). Postgres holds the vault rows.
- **Refresh.** The refresh token is stored. A short-lived access token is minted per call. A server that stops honouring the refresh token asks the person to reconnect (`mcp-by-url.md:22-24`, `google-drive.md:95-96`). For MCP servers, discovery, registration, code exchange and refresh are the MCP TypeScript SDK's own code (`mcp-by-url.md:18-20`). A token without a refresh token is refused (`google-drive.md:171-173`).
- **Guards.** URLs must be https, no IP literals, no redirects followed (`mcp-by-url.md:35-39`). Some vendors refuse any unapproved client; Figma refuses with 403 (`mcp-by-url.md:26-28`).

**`builtin`.** Runs inside the server on its own tables, such as Routines. "Nothing to set up. These tools run inside OpenBot, on its own data" (`plugin-page.tsx:1154-1175`).

**`perInstance` and `instanceHost`.** For vendors that give each customer a hostname. The connect click opens an "Instance host" dialog first (`plugin-page.tsx:701-704`, row at `:1524-1550`). The host is sent as `instanceHost` on `createApp` (`apps.yaml:1209-1217`). The server checks it against the vendor's pattern before saving.

**`oneStep`.** True when no input is needed first: no account at all, or a vendor OpenBot registers itself with. Only `oneStep` and not-`perInstance` entries with auth `user-oauth` or `none` get a one-click tile for ordinary members (`rows.ts:268-285`). The rest are set up by an administrator first.

**Broker apps have four connect kinds** (`composio.md:239-250`, measured on 2026-09-13):

| Apps | Kind | Asks |
|---:|---|---|
| 121 | Composio's own consent screen | nothing |
| 86 | OAuth that registers itself (DCR) | nothing |
| 1,243 | a key the person already holds | 1 to 3 boxes, drawn from the vendor's field list |
| 34 | no auth | nothing |
| 56 | needs the operator's own OAuth app | hidden, not offered (`composio.md:459-470`) |

The kind is derived once, in the order no-auth, managed OAuth, self-registering OAuth, then key. It is written to `mcp_servers.auth_scheme` when the app is enabled (`composio.md:262-270`). The key form is `ConnectionFields` (`app/src/components/plugins/connection-fields.tsx`). Typed keys go to Composio and are never stored by OpenBot (`composio.md:312-322`). One safe read-only probe action checks the key once (`composio.md:325-350`).

**Arcade differs.** Arcade's preconfigured providers cannot be used for arbitrary users. The operator must register an OAuth app per provider (`arcade.md:83-96`). The verify route is `<public origin>/api/plugins/arcade/verify` (`arcade.md:108-120`).

## 3. Object model

Four layers.

1. **Catalogue or directory entry.** A thing that can be added. Not stored per person. Ids are `catalogue:<key>` or `directory:<slug>` (`apps.yaml:1196-1203`).
2. **App.** One row per organization in `mcp_servers` (`composio.md:213-215`, `architecture.md:383`). `source` is `catalogue`, `address` or `directory` (`apps.yaml:907-912`). Broker apps get id `composio-<slug>`, url `composio://<slug>`. The `App` schema carries `hasCredential`, `dynamicClient`, `accountMode`, `ownerGrants`, `everyBot`, `tools`, `toolsRefreshedAt` (`apps.yaml:978-1145`). Adding is for everyone in the organization. Any member may add where apps are open; otherwise only an administrator, and others "ask" through `createAppAccessRequest` (`apps.yaml:70-76`, `:700-706`).
3. **Connection.** A person's account at an app, `/people/{personId}/connections/{appId}` (`connections.yaml:7-370`). Broker connections are rows in `brokered_connections` that name an app and a person and nothing else (`composio.md:315-316`). An app is Personal (each person) or Shared (one team account an administrator connects), never both (`composio.md:495-499`; `apps.yaml:1405-1427`).
4. **Grant to a Bot.** A grant is one action of one app, to one Bot (`api/openapi/bot-grants.yaml:14-30`). The `ref` is `<appId>/<actionName>` (`apps.yaml:937-940`). Grants live in the "plugin grant table" shared with skills (`architecture.md:381`). Bulk and shortcut paths: `giveBotApp` (all actions, or reads only where locked down; `bot-grants.yaml:567-600`), `batchUpdateBotGrants`, `translateBotGrants` (a sentence into a set of actions, `composio.md:226-234`), team grants, and `everyBot` (`apps.yaml:1111-1119`).

**Who may use which app.**
- **Per Bot first.** Nothing arrives switched on. "Enabling an app names no Bot" (`composio.md:220-222`).
- **Then per person.** A Bot uses the account of whoever is asking, never the owner's (`apps.yaml:1111-1119`). Shared apps add a per-Bot approval of who may steer it (`composio.md:511-517`).
- **Owner grants.** A Bot owner may give an app to their own Bot only if an administrator opened it to owners (`mcp_servers.owner_grants`, `architecture.md:383`).
- **Eight states** for "can this person use this app through this Bot": `ready`, `not_connected`, `reconnect`, `shared_not_connected`, `shared_not_approved`, `disabled`, `not_granted`, `owner_grantable` (`architecture.md:392`, `composio.md:606-625`). `listBotApps` returns it (`bot-grants.yaml:380-400`).
- **Requests.** A person files an `app_access_requests` row for what an administrator must fix. Approving it performs the change (`composio.md:658-686`).

## 4. How tools reach the agent at run time

- **No MCP server handed to the agent.** "No raw MCP server is added to the agent configuration. Every call goes through `PluginStore.callTool`, with the usual grants, action policies and audit records" (`web-research.md:30`). A tool runs on the server, and a held approval suspends the turn (`app/tests/connector-approval-in-chat.test.tsx:15-18`; the service file `server/src/approvals/service.ts` is not in the repo).
- **Brokered apps** go through the broker's SDK adapter, with the person's id sent on every call (`composio.md:35-38`). Composio keeps people apart by that user id.
- **Naming.** Tools are `mcp__<app>__<ACTION>`, for example `mcp__composio-slack__SLACK_FETCH_CONVERSATION_HISTORY` (`agent-claude-sdk/src/adapter.py:82-84`; `shared/tool-name.ts` header comment). A provider takes 64 characters at most, so long names are cut and ended with a hash. `getShortenedToolNames` maps them back (`apps.yaml:791-830`; `tool-name.ts` `wholeToolName`).
- **Per-Bot filtering** is the grant table. A Bot only holds what was granted (`composio.md:704-717`). On top of that, a skill can narrow what is offered per run, using its declared `skill_tools`. This never grants anything (`architecture.md:409-411`).
- **Big tool sets.** Past 50 tools, app tools wait behind one `search_tools` tool. Chat Completions refuses more than 128 tools (`architecture.md:415`). Every tool still goes through `callTool`.
- **Gateway order.** Grant, then action policy, then audit row, then the call (`architecture.md:390`, `:46-52`).
- **Tools list.** Recorded when an app is added or refreshed (`refreshApp`, `apps.yaml:471-523`; `listAppTools`). A tool the model cannot be offered because of its name goes to `skippedTools` (`apps.yaml:1135-1140`).

## 5. Approvals

**Order, first match wins** (`docs/approvals.md:3-13`):
1. Kinds of action: delete, send, share, post, pay, change credentials. They ask whatever your switch says.
2. Rules (yours, the admin's, or allowed for this conversation). The strictest match wins.
3. Auto-review.
4. Extra vigilant (a personal switch).

**Four answers on a card** (`approvals.md:29-34`):
- Allow once.
- Allow for this conversation (same Bot, tool, place and account).
- Always allow here, which saves a rule in Settings, Approvals.
- Deny.

**Read versus write.** Every tool has `effect: read | write` and `destructive: boolean`. "Anything not known to be a read is a write" (`apps.yaml:944-957`). The sources:
- MCP annotation `destructiveHint`.
- Composio's tag and Arcade's `destructive` flag (`approvals.md:101-106`).
- Per-entry lists. Notion lists writes and Exa and Firecrawl list reads (`notion.md:54`, `web-research.md:32`). The unlisted default flips with the list type, which is why `README.md:445` and `notion.md:54` read as if they disagree.
- Curated Arcade toolkits label every tool. Generated API wrappers label none, so all are "unclassified writes" (`arcade.md:208-228`).
- Unknown and custom-server tools are writes (`architecture.md:386`).

**Kind detection is by name.** Words in the tool name, such as send, delete, share, transfer, with the verb first (`approvals.md:46-56`, `:89-96`). The card text is built from argument names, so unknown apps read the same way (`approvals.md:19-24`).

**Own work is free.** What a Bot created in this conversation can be changed or deleted without asking (`approvals.md:114-129`).

**Admin controls.** Per kind: Members choose, Ask every time, or Members do it themselves (`approvals.md:66-78`). Shared apps add a team rule that asks before any write (`composio.md:533`).

**In chat.** The server suspends the turn and the conversation draws the card. Test: `app/tests/connector-approval-in-chat.test.tsx`. A refused call because an app is unconnected also draws an app-access card with Connect or Request access (`composio.md:633-655`; component `app/src/components/plugins/app-access-action.tsx`).

**Per-tool Always ask or Allow lists.** I did not find a per-tool "always ask" screen as a separate feature. Rules are Cedar or CEL policies that can inspect `mcp.*` and `tool.name` (`README.md:439`). "Always allow here" writes one. The rule storage is server-side and not visible.

## 6. The store UI

Everything is under `/connections`. Admins have a parallel set under `/admin/plugins`.

| Screen | Component | What it does |
|---|---|---|
| Tabs "Your apps" and "Browse apps", plus "Add custom MCP" button | `components/connections/apps-toolbar.tsx` (`AppsNavigation`, `AppsToolbar`) | Sticky search box with a count |
| Your apps | `routes/_authed/_app/connections.index.tsx` (`ConnectionGrid`, `ConnectionItem`, `ConnectionStateLabel`) | In-use rows first, then available ones (`lib/connections/rows.ts:250-262`) |
| Browse apps | `components/plugins/broker-directory.tsx`, guarded by `components/manage/broker-directory-page.tsx` | Search, category chips, "Popular apps" |
| Catalogue tiles | `rows.ts` `catalogueToAddRows`, `personalAppRow` | One-click tiles for `oneStep` apps |
| App page | `routes/_authed/_app/connections.$key.tsx`, admin `components/manage/plugin-page.tsx` (2,216 lines) | Connection card, token/OAuth client/instance host rows, tool list, docs link |
| Connect press | `lib/connections/connect-app.ts`, `components/plugins/use-directory-press.ts` | Add if needed, then consent tab, key form, or setup page |
| Key form | `components/plugins/connection-fields.tsx` | Boxes drawn from the vendor's published field list |
| Consent in a new tab | `components/plugins/connect-in-new-tab.ts`, `lib/plugins/consent-tab.ts` | Tab claimed on the click, connections polled every 2 seconds while open (`use-directory-press.ts` effect) |
| Custom server | `components/connections/add-server-page.tsx` (`/connections/new`) | Add by https address |
| Grant to a Bot | `components/manage/plugin-bot-page.tsx`, `bot-switch-rows.tsx`, `app-tool-rows.tsx` | A switch per action, reads and writes split, "turn on every read-only action", "Choose actions" from a sentence (`composio.md:223-232`) |
| Bot page and chat card | `components/plugins/app-access-action.tsx` | The eight states with one next step |
| Requests | `components/plugins/access-requests.tsx` | Request, approve, dismiss |
| Account mode | `components/plugins/account-mode-dialog.tsx` | Personal or Shared switch with preview |

**Featured and categories are hard-coded in the client.**
- `popularNames` is Slack, Google Drive, Gmail, Notion, GitHub, Linear.
- `categories` are Communication, Files & docs, Meetings, Developer tools.
- Each category is just a search term: "messag", "document", "meeting", "issue".
- All in `app/src/lib/apps/discovery.ts:1-24`. The directory entry has a `categories` field, but the UI does not read it (`apps.yaml:1540-1544`).
- The picks resolve against the live directory by exact name (`queries.ts:242`; `broker-directory.tsx:198-210`). "Show popular apps" and "Browse all apps" toggle the view (`:402-415`).

**Connected state.** Rows show Connected, Not connected, Reconnect, Requested (`rows.ts`; `broker-directory.tsx:581`). Key connections show "Connected with your key. Last checked 13 Sep." and a Re-check button (`composio.md:325-360`).

**Errors.** A refusal is drawn in place (`RefusalSaid`, `refusal-said.tsx`). Named failures include a redirect URI mismatch with a troubleshooting section (`google-drive.md:106-135`), "Reconnect" cards in chat, and broker key missing: a single "Browse apps — Not set up" row with no chevron (`composio.md:101-107`). Empty states: "No matches", "No apps" (`broker-directory.tsx:477-482`).

## 7. What needs their server, and what works locally

**Needs the multi-user server (skip for Conn):**
- Organizations, roles, admins versus members, app access requests, Shared account approvals, the team allowlist (`mcp-by-url.md:45-57`), per-team grants.
- Postgres tables: `mcp_servers`, `brokered_connections`, `app_access_requests`, the grant table, audit rows (`architecture.md:14-24`).
- The server-side vault with `KEY_ENCRYPTION_KEY`, and the public callback URL `OPENBOT_PUBLIC_URL` (`google-drive.md:51-56`, `architecture.md:489`).
- The Hono API, OpenAPI v2, Cedar policy engine (`README.md:439`).

**Works in a single-user desktop (OpenBot already runs it that way).**
- OpenBot Desktop is "personal edition": one person, no sign-in, one computer, Postgres in Docker (`docs/personal-edition.md:1-4`, `:28-34`). In it every press is "Connect" and adds and connects in one step (`broker-directory.tsx:89-95`; `connect-app.ts:15-25`).
- The catalogue as static data with the five auth kinds.
- DCR sign-in for MCP servers using the MCP SDK's own auth client.
- Personal-only connections, one account per app.
- Per-bot grants as a per-teammate allow-list.
- The tool effect field, name-based kind detection, and the four-answer approval card.
- The 8-state card, reduced to about four states for one person.

**Their desktop still needs a server and a broker key.** It starts the whole stack in Docker and provisions Composio through CopilotKit sign-in (`desktop-install.md:366-380`). Conn has no such backend, so the broker tier does not port directly.

## Not determined

- The catalogue file itself, its exact entry count, and the full field list. The server source is closed (published image).
- How token refresh, the MCP client and `callTool` are implemented, and how "always allow" rules are stored.
- Whether tests naming `linear`, `fireflies` and `brave` reflect shipping entries.
- Whether a per-tool "always ask" list exists as a distinct user feature.

---

# Mapping onto Conn

Conn today (verified in this repo):
- `src/shared/mcp-gallery.js` has 31 entries: 26 with `auth: 'oauth'`, 4 with `auth: 'none'` (Cloudflare docs, Context7, DeepWiki, Exa), 1 with `auth: 'token'` (GitHub, with a `token.cli`/`create` helper). The UI no longer shows them (commit `a4229f0`).
- `src/main/mcp-registry.js` keeps `~/.conn/mcp.json`. `launchList()` (`:136-145`) gives every session every server. Light teammates get none (`src/main/index.js:1666`).
- Native apps GitHub and Gmail use `src/main/app-connection.js` (grant file with a `teammates` allow-list), `src/main/marketplace-oauth.js` (client ids from env or a resources file), and `src/main/vault.js` (safeStorage).

| OpenBot piece | Conn today | Gap |
|---|---|---|
| Catalogue entry with one schema (`CatalogueAppEntry`) | `MCP_GALLERY`: id, name, auth, url, description, icon, optional `token`, `type` | No vendor, docs URL, `perInstance`, `oneStep`, read/write tool lists or category. Not shown in the UI |
| Auth kind `none` | gallery `auth:'none'` (4 entries) | Not shown |
| Auth kind `deployment-bearer` | gallery `auth:'token'` (GitHub only) | One entry. No vault-stored key flow in the generic path |
| Auth kind `user-oauth` with DCR | gallery `auth:'oauth'` through `mcp-remote` (26 entries) | Works, but no connected state, no reconnect, tokens sit in mcp-remote's cache, not the vault |
| `user-oauth` with an admin OAuth client | Native GitHub and Gmail with `marketplace-oauth.js` | Needs the owner's registered clients, one app at a time, about 18 files each |
| `builtin` | none | Not needed yet |
| App row (organization-level) | `~/.conn/mcp.json` entry | Fine for one user |
| Connection (person) | mcp-remote token cache, or the vault grant for native apps | No single "connected" status read |
| Grant to a Bot (per action) | `teammates` allow-list per native app. `launchList()` gives all servers to all | No per-teammate filter for gallery apps. No per-action grant |
| Tool effect read/write, destructive flag | none for MCP. Native apps are read-only by design | Gap. Needed before any write app ships |
| Approval card plus Always ask or Allow rules | Permission cards per session. Plan phase 6 lists rules (`plan.md:297`) | Rules per app tool not built |
| Gateway (grant, policy, audit) | None. Sessions get servers directly via `launchList` | Big gap. Conn cannot easily put a gateway in front of an agent CLI's own MCP client |
| Eight app states and chat card | none | Optional. Four states are enough |
| Browse UI: search, popular, categories | Marketplace Apps page shows native apps only | Gap, easy |
| Add custom MCP by URL with discovery | `mcp-registry.add()` exists | Verify UI path |
| Broker directory (Composio, Arcade, 1,500 apps) | none | Needs a third-party key and trust decision |
| Account mode Personal or Shared, requests, allowlist | n/a | Skip, single user |
| Tool name shortening to 64 chars | not handled | Needed only if a broker is added |

The key design difference. OpenBot routes every tool call through its own server, so it can classify and gate each call. Conn hands each agent CLI a list of MCP servers and the CLI talks to them directly. So Conn cannot check a call unless it stands in the middle. `src/main/mcp-proxy.js` already stands in the middle for each remote server (`launchList` runs it). That proxy is the natural place for grant and effect checks.

## Recommended smallest port, in order

Each step ships alone.

1. **One catalogue schema and generic rows.** Extend `MCP_GALLERY` entries with `vendor`, `docsUrl`, `category`, `oneStep` and `readTools` or `writeTools` (OpenBot's `CatalogueAppEntry`, `apps.yaml:1486-1525`). Show them again in Marketplace → Apps with one generic row component: search box, category chips, a Connect press that adds the server and signs in. No per-app code, so each new entry is one object. Verify the four `none` entries first with no account. *Owner needed:* signing in to real accounts to confirm the 26 DCR servers still accept Conn's client (Figma-style 403 is possible, `mcp-by-url.md:26-28`). Per project memory, the test run must use a throwaway HOME and not real accounts, so the owner does this part.

2. **Per-teammate access for every gallery app.** Generalise the `teammates` allow-list from `app-connection.js` so `launchList()` filters servers by the teammate being started. Default off for each teammate, like OpenBot ("nothing arrives switched on", `composio.md:220-222`). Light Claude teammates keep getting none. No owner action.

3. **Connected state.** One status read per app: not added, added and signed in, needs reconnect, token missing. Move mcp-remote token presence checks behind it. Show Reconnect in the row. No owner action.

4. **Effect classification in `mcp-proxy.js`.** Record each tool's `readOnlyHint` and `destructiveHint` at list time. Add per-entry `readTools` or `writeTools`. Rule: anything unknown is a write (`apps.yaml:944-950`). Show reads and writes in the app page with a switch per tool. No owner action.

5. **Approval rules per app tool.** "Always ask" and "Allow without asking" lists, with the four answers on the card, and name-based kinds (delete, send, share, pay) that always ask (`approvals.md:3-56`). This is Conn's plan phase 6 item. The card text is built from argument names, so it works for every app. No owner action.

6. **Keyed apps through the vault.** Entries with `auth: 'token'` get a generic token dialog backed by `vault.js`. Generalise the GitHub `token.cli` helper. Add `perInstance` with a host pattern check only when an entry needs it. No owner action, except real-account testing of each key.

7. **Optional broker tier, last.** Add a Browse directory that reads Composio with the user's own `COMPOSIO_API_KEY` stored in the vault. Reuse OpenBot's four connect kinds, and hide the 56 that need an operator OAuth app (`composio.md:459-470`). Treat it as opt-in, because Composio then holds the user's tokens (`composio.md:719-722`). Conn cannot ship a shared key without paying for and trusting everybody's accounts in one project. *Owner needed:* a Composio account and key, plus a decision on trust and cost. It needs the proxy gateway from step 4 and tool-name shortening.

8. **New native OAuth apps stay a separate track.** Anything that needs the owner's own registered OAuth client (Google, GitHub-style) stays as native work like Gmail, and needs the owner to register clients and sign in to real accounts. The generic path above makes most of these unnecessary.

**Skip entirely:** Shared accounts, access requests, organization allowlist, account-mode switch, Cedar policy, Postgres, public callback URL.
