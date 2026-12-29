# HTML and CSS

Adds HTML (`.html`, `.htm`) and CSS (`.css`) highlighting and completion to Forge Editor. The servers provide CSS diagnostics and definitions, plus diagnostics and definitions in supported embedded HTML content such as inline scripts.

The first language-service request installs `vscode-langservers-extracted@4.10.0` into this Pi's data directory without npm lifecycle scripts. Highlighting works without the install. Set `FORGE_EDITOR_AUTO_INSTALL=0` to use only an existing installation.
