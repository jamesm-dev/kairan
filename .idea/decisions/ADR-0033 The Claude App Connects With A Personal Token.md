---
title: ADR-0033 The Claude App Connects With A Personal Token
created: 2026-12-19
updated: 2026-12-19
tags: [adr, decision, access]
status: proposed
decision: Personal tokens in a request header for Claude Code, other MCP clients and the Claude app on personal plans; Team and Enterprise organizations wait for OAuth, which becomes its own epic; a live check with the real Claude app accepts this
supersedes:
superseded_by:
---

# ADR-0033 The Claude App Connects With A Personal Token

## Context

TSK-D545E7 in [[Agent Access]] asks whether the Claude app (claude.ai, Desktop, mobile) can reach
Kairan's MCP endpoint with a personal access token, or needs OAuth.
[[ADR-0009 Personal Access Tokens For Agents]] proposed tokens first, and OAuth only if the Claude app
needs it.

Facts read on 2026-12-19:

- Claude's connector documentation lists three ways a remote MCP server can let Claude in: OAuth 2.0,
  "a static credential" (an API key or bearer token that Claude sends in a request header on every
  call), and no authentication. "The same authentication infrastructure backs claude.ai, Claude Desktop,
  Claude mobile, Claude Code, and Cowork."
- Request headers on custom connectors are available "on Free, Pro, Max, Ultra, Team, and Enterprise
  plans". For a bearer token, the person enters `Bearer <token>` in an `authorization` header, or picks
  **API key** with **Send as: Authorization: Bearer** and enters the token alone.
- On Free, Pro, Max and Ultra, each person adds custom connectors to their own account. The Free plan
  allows one custom connector.
- On Team and Enterprise, only an Owner adds a custom connector, for the whole organization, and
  "every member's requests carry the same key. If your tools need to act as the individual user, use
  OAuth instead."
- Authentication settings can't be changed after a connector is added: to change a token, the person
  removes the connector and adds it again.
- Claude reaches the server from Anthropic's infrastructure, so the server must be reachable from the
  public internet over HTTPS on port 443. A local server can be tested through a tunnel such as
  Cloudflare Tunnel or ngrok. "There is no separate staging environment, so you test in production."
- Claude does not yet support MCP resource subscriptions.
- If OAuth is used, Claude needs: a `401` whose `WWW-Authenticate` points at protected resource
  metadata (RFC 9728); OAuth 2.1 with PKCE S256; a Client ID Metadata Document, used only when the
  authorization server advertises `client_id_metadata_document_supported: true` and `none` among its
  token endpoint auth methods, otherwise Dynamic Client Registration; the redirect
  `https://claude.ai/api/mcp/auth_callback`, plus a loopback redirect on any port for Claude Code;
  refresh tokens rotated for public clients; answers within 10 seconds (30 for a refresh).
- The MCP specification (2026-07-28) makes authorization optional. HTTP servers that support it
  SHOULD follow its OAuth 2.1 flow. Client ID Metadata Documents are a SHOULD; Dynamic Client
  Registration is deprecated as of that revision.
- Kairan has its own accounts with password sign-in ([[ADR-0003 Password Sign-In And Invite Links]]),
  not Supabase Auth, and runs on Netlify functions limited to 60 seconds. A production deploy costs 15
  of the 300 monthly free credits ([[ADR-0001 Same Hosting As Payday]]).

Sources, all read 2026-12-19: Claude's connector documentation (claude.com/docs/connectors: building/
authentication, custom/add-unlisted, building/testing), the MCP specification 2026-07-28 (basic/
authorization and its client-registration page), Supabase's OAuth server guide for MCP, and Claude
Code's MCP documentation (code.claude.com/docs/en/mcp).

## Options

| Option | Pros | Cons |
|---|---|---|
| Personal tokens in a request header | Already planned in ADR-0009; works in the Claude app on Free, Pro, Max and Ultra, in Claude Code and in other MCP clients; nothing new to build | On Team and Enterprise, one Owner-entered token is shared by everyone in the organization, so it cannot act as each person; tokens are copied by hand; a new token means re-adding the connector |
| An OAuth 2.1 sign-in server in Kairan | Each person signs in as themselves on every Claude plan; one click instead of copying a token; the flow the specification recommends | A sign-in server to build and secure: an authorize page on Kairan's password sign-in, a consent screen, token and refresh endpoints, client metadata handling, refresh rotation, audience checks; real tests need a public address |
| Supabase Auth's OAuth 2.1 server | Supabase hosts the authorization server | Its documentation describes agents signing in as Supabase Auth users, and Kairan's accounts are its own; Client ID Metadata Documents are not mentioned; ties agent sign-in to a sign-in system Kairan does not use |
| No authentication | Nothing to build | Anyone with the address acts on Kairan; out of the question |

## Decision

Proposed, for the owner to confirm:

1. **Phase 3 uses personal access tokens only**, sent as `Authorization: Bearer <token>`, as
   ADR-0009 proposed. They serve Claude Code
   (`claude mcp add --transport http kairan https://<kairan-address>/mcp --header "Authorization: Bearer <token>"`),
   any other MCP client, and the Claude app for people on Free, Pro, Max and Ultra plans, who add
   Kairan as a custom connector with the token in a request header.
2. **Claude Team and Enterprise organizations do not add a personal token as an organization
   connector.** Everyone in that organization would act as the token's owner, and Kairan has no
   documented way to tell their requests apart, and the record would name that one person for all of it.
   Kairan cannot prevent this, so it warns: on the token page where a new token is shown once, and on the
   how-to page. Each token shows when it was last used, so any use its person does not recognise stands out.
   People in those organizations use Claude Code with their own token until OAuth exists.
3. **OAuth 2.1 becomes its own epic**, outside Phase 3: Kairan as the authorization server, Client ID
   Metadata Documents first and Dynamic Client Registration as the fallback Claude still uses, PKCE
   S256, protected resource metadata, Claude's fixed redirect and Claude Code's loopback redirect,
   rotated refresh tokens, and tokens bound to Kairan's address. Personal tokens stay after it ships, for
   Claude Code and other MCP clients.
4. **A live check with the real Claude app moves this record to accepted.** It needs a public HTTPS
   address: either a deploy, which costs the owner credits and needs their yes, or a temporary tunnel
   to a local server, which exposes that computer while it runs and also needs their yes. The check is
   best done at the same deploy as the [[Live Notices]] spike, which needs a public HTTPS address too, so
   credits are spent once. The check: add the connector with a token; see Kairan's tools listed; call
   `read_document`; confirm the action is recorded as that person "via agent"; withdraw the token and
   confirm the next call is refused; open the same conversation on the mobile app. The deploy is the
   preferred route. A tunnel, if the owner prefers it, reaches only a production build, never the
   development server, holds demo data only, closes when the check ends, and its token is withdrawn
   afterwards.

## Consequences

- Phase 3 builds no sign-in server; [[Agent Access]] keeps its planned scope.
- People on Claude Team and Enterprise reach Kairan through Claude Code, not the Claude app, until the
  OAuth epic ships.
- Changing or withdrawing a token in the Claude app means removing the connector and adding it again.
  Withdrawing the token in Kairan cuts the connector off at once.
- The token is also stored by Anthropic for that connector: one more place it lives, which is why
  Kairan keeps only its fingerprint and it can be withdrawn. A token is at least 256 random bits from a
  secure source; its fingerprint is a SHA-256 hash, and Kairan finds a token by that hash and never keeps
  the token itself. People tell their tokens apart by the names they give them.
- The Claude app never receives pushed notices, because it does not support resource subscriptions.
  It hears about them when it asks, through `get_updates` or `get_pending`, as
  [[ADR-0024 Live Notices To People And Their Assistants]] point 4 already allows.
- Fixed tokens are allowed by the MCP specification, which makes authorization optional, but they are
  not the flow it recommends. Kairan accepts that knowingly until the OAuth epic.
- Until that epic, Kairan publishes no protected resource metadata, so no client starts a sign-in that
  does not exist.
- The MCP SDK's `requireBearerAuth` refuses a token with no expiry time, and Kairan's tokens have none
  until withdrawn, so Kairan checks the token itself and passes what it found to the SDK. It checks the
  database on every request, with nothing cached, which is what makes a withdrawal take effect on the next
  call, and it never invents an expiry date to satisfy the SDK.
- A token typed into a command stays in that computer's shell history, and one saved in a project's
  `.mcp.json` can end up in git. The how-to page says to add Kairan in Claude Code's default personal
  scope, and never to put a token in a project file.
- Revisit when Claude lets each member of a Team or Enterprise organization enter their own header
  value, when Anthropic changes request-header support, or when the first Team or Enterprise user asks.

## Related

- Builds on: [[ADR-0009 Personal Access Tokens For Agents]]
- Constraints: [[ADR-0001 Same Hosting As Payday]] · [[ADR-0003 Password Sign-In And Invite Links]] ·
  [[ADR-0024 Live Notices To People And Their Assistants]]
- Epics: [[Agent Access]] · [[Kairan Tools For Agents]] · [[Notices In The Assistant]] · [[Live Notices]]
