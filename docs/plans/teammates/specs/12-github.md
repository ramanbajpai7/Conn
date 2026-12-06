# Read-only GitHub

Connect GitHub once under Marketplace → Apps using a saved Vault token and
one github.com repository. Conn checks the token and verifies that it can
list issues and pull requests before saving the connection. A new connection
starts with no teammate access. Manage GitHub lets the person grant or revoke
access for each teammate separately. Disconnecting leaves the Vault token in
place. Changing the repository clears existing grants.

Only a teammate with a grant can call the tool. Claude uses its in-process
connection. Conn's MCP server uses a per-session capability in addition to
the window's bridge credentials. The host checks the caller and the latest
grants on every call. A revoked grant, deleted teammate, or deleted credential
stops an existing session from reading. New access is picked up when the
teammate starts a new chat.

Expose one read tool for issue and pull request lists and a single item by
number. The desktop fixes the API origin, repository and HTTP method. Model
input selects only the resource kind, state, page and item number. GitHub
tokens stay in main and are resolved for each call.

Existing GitHub MCP entries remain in the MCP server list. The Marketplace
GitHub card uses the Vault-backed connection. GitHub writes, polling, comments,
and GitHub Enterprise are outside this change.
