# Credential vault

Settings → Vault lets the person add, replace and delete named credentials on
this computer. Use a descriptive name such as “GitHub work token”. Names are
metadata. Values are password inputs and are cleared when submitted or when
the dialog closes. The list never reveals or copies a saved value.

Electron 33's main-process safeStorage encrypts each value using the system
credential store. Keep the encrypted records in the current Electron profile,
separate from settings and project files. On Linux, refuse to save or decrypt
if Electron falls back to basic text storage. A locked or unavailable keyring
leaves saved records in place.

Use random IDs and one record per credential. Publish new and updated records
by atomic rename. Replacing an entry keeps its ID. A replacement racing a
deletion cannot recreate the deleted entry. Other windows read fresh records
when Vault opens.

Only the primary local renderer frame can list metadata or make changes over
IPC. Decryption is a main-process operation that resolves one credential by ID.
This PR does not connect any app or make credentials available to agents,
browser pages, tool results, or chat.
