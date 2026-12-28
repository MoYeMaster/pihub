# Godot Script

Godot Script adds `.gd` syntax highlighting and Godot 4 language server support to Forge Editor. Highlighting works
without Godot installed.

## Install and use

From the checkout root, run `npm --prefix extensions ci --omit=dev --ignore-scripts`, then add the absolute
`extensions/` folder once in **Plugins → Add plugin**. This source provides both `forge.editor` and
`pigdev.godotscript`; don't add those subfolders separately. Enable both plugins.

In the Pi server's config folder (beside `pi.json`), add `pigdev.godotscript.json` with the editor's absolute path.
The file is read when the next Godot language server starts. Use the editor executable itself, not the Windows
`_console` launcher:

```json
{ "executable": "D:\\Godot\\4.8\\Godot_v4.8-stable_win64.exe" }
```

If the file doesn't set a path, the plugin checks `PIGDEV_GODOT_EXECUTABLE` in the Pi server's environment, then
looks for `godot`, `godot4`, or `godot-mono` (`.exe` on Windows) on `PATH`.

Open a `.gd` file in a local workspace that contains its `project.godot`. The nearest `project.godot` inside the
workspace determines the project. Forge starts a headless Godot editor for the project on demand. It runs in recovery
mode, connects over a free local TCP port, and throws away its temporary user settings when it stops. Godot still
imports the project and can write its `.godot` cache. Self-contained Godot installs (`._sc_` or `_sc_` beside the
executable) aren't supported for LSP because they bypass temporary settings.
