# JavaScript and TypeScript

Adds JavaScript and TypeScript highlighting, diagnostics, completion and Go to Definition to Forge Editor, including JSX, TSX and the module suffixes `.mjs`, `.cjs`, `.mts` and `.cts`.

The first language-service request installs `typescript-language-server@4.4.1` and `typescript@5.8.3` into this Pi's data directory without npm lifecycle scripts. The existing Forge Editor cache for those pins is reused, and TypeScript's automatic type acquisition is disabled. Highlighting works without the install. Set `FORGE_EDITOR_AUTO_INSTALL=0` to use only an existing installation.
