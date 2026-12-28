# Godot Script

Godot Script adds `.gd` syntax highlighting and Godot 4 language server support to Forge Editor. Highlighting works
without Godot installed.

## Install and use

From the checkout root, run `npm --prefix extensions ci --omit=dev --ignore-scripts`, then add the absolute
`extensions/` folder once in **Plugins → Add plugin**. This source provides both `forge.editor` and
`pigdev.godotscript`; don't add those subfolders separately. Enable both plugins.

On the Pi server's machine, put the Godot 4 editor on `PATH` as `godot`, `godot4`, or `godot-mono` (`.exe` on Windows),
or set `PIGDEV_GODOT_EXECUTABLE` in the Pi server's environment to the editor's full path. Use the editor executable
itself, not the Windows `_console` launcher. For the Windows install used here, set this before starting Pi Roam:

```powershell
$env:PIGDEV_GODOT_EXECUTABLE = 'D:\Godot\4.8\Godot_v4.8-stable_win64.exe'
```

An already running server must be restarted with that environment; applying plugins doesn't change it.

Open a `.gd` file in a local workspace that contains its `project.godot`. The nearest `project.godot` inside the
workspace determines the project. Forge starts a headless Godot editor for the project on demand. It runs in recovery
mode, connects over a free local TCP port, and throws away its temporary user settings when it stops. Godot still
imports the project and can write its `.godot` cache. Self-contained Godot installs (`._sc_` or `_sc_` beside the
executable) aren't supported for LSP because they bypass temporary settings.
