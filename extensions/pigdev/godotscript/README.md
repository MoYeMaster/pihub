# Godot Script

Godot Script adds `.gd` syntax highlighting and Godot 4 language server support to Forge Editor. Highlighting works
without Godot running.

## Install and use

From the checkout root, run `npm --prefix extensions ci --omit=dev --ignore-scripts`, then add the absolute
`extensions/` folder once in **Plugins → Add plugin**. Enable `forge.editor` and `pigdev.godotscript`.

On the Pi server's machine, open the project in the Godot editor and leave it running with its language server
listening on port `6005`. Open a `.gd` file in the same project in Forge. The nearest `project.godot` inside the
workspace determines the project root. Forge connects to `127.0.0.1:6005`; it does not start or stop Godot.

If the port is not listening, syntax highlighting still works, but language-server features are unavailable. If you
have multiple Godot projects open, make sure the editor listening on port `6005` is running the project you're editing
in Forge. The former `pigdev.godotscript.json` executable setting and `PIGDEV_GODOT_EXECUTABLE` are no longer used.
