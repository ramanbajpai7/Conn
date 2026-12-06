# Read-only Gmail

In Google Cloud, enable the Gmail API for a project and configure its OAuth consent screen. For an external app in testing, add the test mailbox under **Audience → Test users**. Create a **Desktop app** OAuth client and copy its client ID and client secret.

Open **Marketplace → Apps → Gmail → Connect** in Conn and enter both values under **Google OAuth credentials**. Continue to Google in the system browser and authorize the test mailbox. Conn requests `gmail.readonly` and saves the client and refresh token in the local Vault.

Grant a teammate access in **Manage Gmail**, then start a new chat with that teammate. Ask it to use the Inbox Triage skill on a small batch of unread email and prepare a suggested reply in Conn. The teammate can list or search messages and threads, then read them by ID.

Revoke the teammate's access and repeat the read in the same chat. The next call should fail. A teammate without a grant should have no Gmail tool in a new chat. Reconnect with both fields blank to reuse the saved client, or enter both values to replace it. Start a fresh chat after reconnecting. Reconnecting to the same mailbox retains teammate grants. Switching mailboxes clears those grants. Disconnect removes the connection and its saved credential from Conn.

Public distribution with the Gmail read-only scope requires following Google's verification process. During external testing, Google may expire the refresh token after seven days. See [Google's OAuth documentation](https://developers.google.com/identity/protocols/oauth2#expiration) and the [Gmail scope list](https://developers.google.com/workspace/gmail/api/auth/scopes).
