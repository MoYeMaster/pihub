import { cp } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { BACKGROUND_CONTEXT, invalid, type Context } from "@earendil-works/pi-roam/v1";
import type { MachineHost } from "@earendil-works/pi-roam/v1/server/environments";

export function must<T>(result: { ok: true; value: T } | { ok: false; error: Error }): T {
  if (!result.ok) throw result.error;
  return result.value;
}

export async function fileExists(host: MachineHost, path: string, ctx: Context) {
  const entry = await host.env.fileInfo(path, ctx);
  if (entry.ok) return true;
  if (entry.error.code === "not_found") return false;
  throw entry.error;
}

export function validateFileName(host: MachineHost, name: string) {
  if (/[/\\\x00-\x1f]/.test(name) || (host.platform === "windows" &&
    (/[<>:"|?*]|[. ]$/.test(name) || /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i.test(name)))) {
    throw invalid("args", "名称无效");
  }
}

function command(host: MachineHost, win: string, cmd: string, source: string, target: string, cwd: string, ctx: Context) {
  const args = host.platform === "windows"
    ? ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference = 'Stop'; " + win]
    : ["/bin/sh", "-c", cmd];
  return host.env.exec(args, { cwd, env: { FORGE_SOURCE: source, FORGE_TARGET: target }, timeout: 120000 }, ctx);
}

export async function moveEntry(host: MachineHost, source: string, target: string, cwd: string, isFolder: boolean, ctx: Context) {
  if (source === target) return;
  const dirOrFile = isFolder ? "Directory" : "File";
  const moved = must(await command(host,
    `[IO.${dirOrFile}]::Move($env:FORGE_SOURCE, $env:FORGE_TARGET)`,
    '[ ! -e "$FORGE_TARGET" ] && [ ! -L "$FORGE_TARGET" ] && mv -n "$FORGE_SOURCE" "$FORGE_TARGET"',
    source, target, cwd, ctx));
  if (moved.exitCode !== 0 || (host.platform !== "windows" && await fileExists(host, source, ctx))) {
    throw invalid("args", "无法移动条目。请确认目标未被占用，且两个目录都可写。");
  }
}

export async function changeWindowsCase(host: MachineHost, source: string, target: string, parent: string, isFolder: boolean, ctx: Context) {
  const staging = must(await host.env.joinPath([parent, `.forge-rename-${randomUUID()}`], ctx));
  must(await host.env.createDir(staging, { recursive: false }, ctx));
  const pending = must(await host.env.joinPath([staging, "item"], ctx));
  try {
    await moveEntry(host, source, pending, parent, isFolder, ctx);
    try {
      await moveEntry(host, pending, target, parent, isFolder, ctx);
    } catch (error) {
      try {
        await moveEntry(host, pending, source, parent, isFolder, BACKGROUND_CONTEXT);
      } catch {
        throw invalid("args", `无法还原原名。原条目保留在 ${pending}`);
      }
      throw error;
    }
  } finally {
    // Never remove the original entry if it could not be restored.
    const remaining = await host.env.fileInfo(pending, BACKGROUND_CONTEXT);
    if (!remaining.ok && remaining.error.code === "not_found") {
      await host.env.remove(staging, { recursive: true, force: true }, BACKGROUND_CONTEXT);
    }
  }
}

export async function copyEntry(host: MachineHost, source: string, target: string, directory: string, isFolder: boolean, local: boolean, ctx: Context) {
  const stage = must(await host.env.joinPath([directory, `.forge-copy-${randomUUID()}`], ctx));
  must(await host.env.createDir(stage, { recursive: false }, ctx));
  try {
    const pending = must(await host.env.joinPath([stage, "item"], ctx));
    if (local) {
      await cp(source, pending, { recursive: isFolder, dereference: false, verbatimSymlinks: true, force: false, errorOnExist: true });
    } else {
      const copyWindows = isFolder
        ? '& robocopy.exe $env:FORGE_SOURCE $env:FORGE_TARGET /E /XJ /SL /R:0 /W:0; if ($LASTEXITCODE -ge 8) { exit 1 }; exit 0'
        : '[IO.File]::Copy($env:FORGE_SOURCE, $env:FORGE_TARGET, $false)';
      const copied = must(await command(host, copyWindows,
        'cp -PR "$FORGE_SOURCE" "$FORGE_TARGET"', source, pending, directory, ctx));
      if (copied.exitCode !== 0) throw invalid("args", "无法复制条目");
    }
    ctx.abortSignal?.throwIfAborted();
    await moveEntry(host, pending, target, directory, isFolder, ctx);
  } finally {
    // This unique directory belongs to this call. The destination is never part of cleanup.
    await host.env.remove(stage, { recursive: true, force: true }, BACKGROUND_CONTEXT);
  }
}

export async function copyName(host: MachineHost, entry: string, directory: string, isFolder: boolean, ctx: Context) {
  const dot = isFolder ? -1 : entry.lastIndexOf(".");
  const stem = dot > 0 ? entry.slice(0, dot) : entry;
  const extension = dot > 0 ? entry.slice(dot) : "";
  for (let index = 1; index <= 1000; index++) {
    const suffix = index === 1 ? " - 副本" : ` - 副本 (${index})`;
    const name = `${stem.slice(0, Math.max(1, 255 - extension.length - suffix.length))}${suffix}${extension}`;
    const target = must(await host.env.joinPath([directory, name], ctx));
    if (!await fileExists(host, target, ctx)) return target;
  }
  throw invalid("args", "无法为副本分配名称");
}

