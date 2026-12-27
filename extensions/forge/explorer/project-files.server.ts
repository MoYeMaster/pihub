import { open } from "node:fs/promises";
import { allow, callerKeyOf, constant, type Ctx, type FacetHost, deny, forbidden, invalid, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { callerOfPrincipal, givesTo, placedFolder, Things } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { inFolders, placeAccess } from "@earendil-works/pi-roam/v1/server/files";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { ProjectFileWrites } from "./project-files.ts";
import { changeWindowsCase, copyEntry, copyName, fileExists, moveEntry, must, validateFileName } from "./file-operations.ts";

const busy = new Set<string>();

export function serveProjectFileWrites(host: FacetHost<PiRoamPrincipal>) {
  host.serve(ProjectFileWrites, ({ workspace, machine }, _principal, _access, self) => {
    const things = self.get(Things, {});
    const connections = self.registry(MachineConnections);
    async function withinProject<T>(ctx: Ctx<PiRoamPrincipal>, operation: (scope: {
      host: NonNullable<Awaited<ReturnType<typeof reachMachine>>>;
      onDevice: boolean;
      folder: (path: string) => Promise<string>;
      entry: (directory: string, name: string) => Promise<string>;
    }) => Promise<T>): Promise<T> {
      if (busy.has(machine)) throw invalid("args", "此机器上的文件操作尚未完成");
      busy.add(machine);
      try {
        const { location } = await nearestDefaults(workspace, ctx);
        const answer = await things.answerOf({ workspace, thing: machine, callerKey: callerKeyOf({ kind: "server" }) }, ctx);
        const onDevice = answer?.kind === ThisDevice.name;
        const defaultMachine = location?.kind === "folder" ? location.location.machine : location?.kind === "scratch" ? location.machine : undefined;
        if (defaultMachine ? machine !== defaultMachine : !onDevice) throw forbidden("机器不属于当前项目");
        const host = await reachMachine(things, connections.value, workspace, machine, ctx);
        if (!host) throw forbidden("项目机器不可用");
        const base = location?.kind === "folder" ? location.location.folder : host.home;
        const baseFolder = must(await placedFolder(host.env, base, ctx));
        const folder = async (path: string) => {
          const placed = must(await placedFolder(host.env, path, ctx));
          if (!inFolders([baseFolder], placed)) throw forbidden("目标不在当前项目目录内");
          return placed;
        };
        const entry = async (directory: string, name: string) => {
          validateFileName(host, name);
          return must(await host.env.joinPath([directory, name], ctx));
        };
        return await operation({ host, onDevice, folder, entry });
      } finally {
        busy.delete(machine);
      }
    }
    return {
      create: ({ directory, name, kind }, ctx) => withinProject(ctx, async ({ host, onDevice, folder, entry }) => {
        const parent = await folder(directory);
        const path = await entry(parent, name);
        if (await fileExists(host, path, ctx)) throw invalid("args", "同名文件或文件夹已存在");
        if (kind === "folder") {
          must(await host.env.createDir(path, { recursive: false }, ctx));
        } else if (onDevice) {
          const file = await open(path, "wx");
          await file.close();
        } else {
          const command = host.platform === "windows"
            ? ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
              "[IO.File]::Open($env:FORGE_NEW_PATH, [IO.FileMode]::CreateNew).Dispose()"]
            : ["/bin/sh", "-c", 'set -C; : > "$FORGE_NEW_PATH"'];
          const result = must(await host.env.exec(command, { cwd: parent, env: { FORGE_NEW_PATH: path }, timeout: 10000 }, ctx));
          if (result.exitCode !== 0) throw invalid("args", "文件创建失败。目标可能已存在，或当前目录不可写。");
        }
        return null;
      }),
      rename: ({ source, name }, ctx) => withinProject(ctx, async ({ host, folder, entry }) => {
        const parent = await folder(source.directory);
        const from = await entry(parent, source.name);
        const to = await entry(parent, name);
        if (from === to) return { path: to };
        const info = must(await host.env.fileInfo(from, ctx));
        const isFolder = info.kind === "directory";
        if (await fileExists(host, to, ctx)) {
          const caseOnly = host.platform === "windows" && (isFolder || info.kind === "file") &&
            source.name.toLowerCase() === name.toLowerCase() &&
            must(await host.env.canonicalPath(from, ctx)) === must(await host.env.canonicalPath(to, ctx));
          if (!caseOnly) throw invalid("args", "同名文件或文件夹已存在");
          await changeWindowsCase(host, from, to, parent, isFolder, ctx);
        } else {
          await moveEntry(host, from, to, parent, isFolder, ctx);
        }
        return { path: to };
      }),
      paste: ({ source, directory, mode }, ctx) => withinProject(ctx, async ({ host, onDevice, folder, entry }) => {
        const parent = await folder(source.directory);
        const destination = await folder(directory);
        const from = await entry(parent, source.name);
        const info = must(await host.env.fileInfo(from, ctx));
        const isFolder = info.kind === "directory";
        if (isFolder && inFolders([from], destination)) throw invalid("args", "文件夹不能放入自身或其子目录");
        if (mode === "move" && parent === destination) return { path: from };
        if (mode === "copy" && !onDevice && info.kind === "symlink") throw invalid("args", "远程机器上的链接不能复制");
        const to = mode === "copy" && parent === destination
          ? await copyName(host, source.name, destination, isFolder, ctx) : await entry(destination, source.name);
        if (await fileExists(host, to, ctx)) throw invalid("args", "同名文件或文件夹已存在");
        if (mode === "copy") await copyEntry(host, from, to, destination, isFolder, onDevice, ctx);
        else await moveEntry(host, from, to, destination, isFolder, ctx);
        return { path: to };
      }),
      remove: ({ source }, ctx) => withinProject(ctx, async ({ host, folder, entry }) => {
        const path = await entry(await folder(source.directory), source.name);
        const info = must(await host.env.fileInfo(path, ctx));
        must(await host.env.remove(path, { recursive: info.kind === "directory", force: false }, ctx));
        return null;
      }),
    };
  }, {
    admit: (at, principal, self) => {
      const caller = callerOfPrincipal(principal);
      if (caller.kind !== "person") return constant(deny("仅限用户操作"));
      return self.derive([placeAccess(at, caller, self), givesTo(self, at.workspace, caller)], ([access, granted]) =>
        access.kind === "use" && granted[at.workspace]?.ticks.includes("rename")
          ? allow({}) : deny("需要项目编辑和机器使用权限"));
    },
  });
}
