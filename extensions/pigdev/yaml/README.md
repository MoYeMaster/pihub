# YAML

Adds YAML (`.yaml`, `.yml`) highlighting, diagnostics, completion and anchor navigation to Forge Editor. Point to a local schema with `# yaml-language-server: $schema=./schema.json` at the top of the document. Remote schema URLs and catalogs are not fetched.

The first language-service request installs `yaml-language-server@2.0.0` into this Pi's data directory without npm lifecycle scripts. Highlighting works without the install. Set `FORGE_EDITOR_AUTO_INSTALL=0` to use only an existing installation.
