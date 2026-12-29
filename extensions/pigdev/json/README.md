# JSON

Adds JSON and JSON with Comments (`.json`, `.jsonc`) highlighting, diagnostics and completion to Forge Editor. Set `"$schema": "./schema.json"` in the document to use a local schema for validation and completion. Remote schema URLs and catalogs are not fetched. The JSON server does not offer Go to Definition.

The first language-service request installs `vscode-langservers-extracted@4.10.0` into this Pi's data directory without npm lifecycle scripts. Highlighting works without the install. Set `FORGE_EDITOR_AUTO_INSTALL=0` to use only an existing installation.
