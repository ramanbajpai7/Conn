# Read-only Gmail

Configure a Google Desktop app OAuth client for Conn. For an external app in testing, add the test mailbox under **Audience → Test users**. [Release configuration](../../../../CONTRIBUTING.md#configure-marketplace-browser-sign-in)

Open **Marketplace → Apps → Gmail → Connect**, select **Continue to Google**, and authorize the test mailbox in the browser. Builds without a configured client offer **Use a custom OAuth client** for local testing. Conn requests `gmail.readonly` and saves the client and refresh token in the local Vault.

Grant a teammate access in **Manage Gmail**, then start a new chat with that teammate. Ask it to use the Inbox Triage skill on a small batch of unread email and prepare a suggested reply in Conn. The teammate can list or search messages and threads, then read them by ID.

Revoke the teammate's access and repeat the read in the same chat. The next call should fail. A teammate without a grant should have no Gmail tool in a new chat. Reconnect through Google and then start a fresh chat. Reconnecting to the same mailbox retains teammate grants. Switching mailboxes clears those grants. Disconnect removes the connection and its saved credential from Conn.

Public distribution with the Gmail read-only scope requires following Google's verification process. During external testing, Google may expire the refresh token after seven days. See [Google's OAuth documentation](https://developers.google.com/identity/protocols/oauth2#expiration) and the [Gmail scope list](https://developers.google.com/workspace/gmail/api/auth/scopes).
