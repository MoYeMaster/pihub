// Trial packaging only. The Windows job compiles the current source and the native x64 daemon.
// Use the production dependency lock and real npm tarballs, not the checkout's node_modules links.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { workspaceDependencies } from "../apps/roam/scripts/release-local.ts";
import { releaseLock } from "../apps/roam/scripts/release-lock.ts";
import { REPOSITORY, ROAM } from "../apps/roam/scripts/build-release.ts";

const base = resolve(process.argv[2] ?? "");
if (!process.argv[2] || existsSync(base)) throw new Error("Specify a new temporary output folder");
const server = join(base, "server");
const tarballs = join(base, "tarballs");
const runtime = join(base, "runtime");
mkdirSync(server, {recursive:true});
mkdirSync(tarballs);
mkdirSync(runtime);
const npmCli = join(dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
if (!existsSync(npmCli)) throw new Error("Cannot locate the npm CLI shipped with the build's Node");
const read = (p) => JSON.parse(readFileSync(p,"utf8"));
const put = (p,v) => writeFileSync(p,JSON.stringify(v,null,2)+"\n");
function npm(cwd,args,quiet=false) {
  return execFileSync(process.execPath,[npmCli,...args,"--ignore-scripts"],{cwd,encoding:"utf8",stdio:["ignore",quiet?"pipe":"inherit","inherit"]});
}
const manifest=read(join(ROAM,"package.json"));
const ws=await workspaceDependencies(manifest.dependencies);
const archives=new Map();
for(const dir of [ROAM,...ws.map(p=>p.directory)]) {
  const [packed]=JSON.parse(npm(dir,["pack","--json","--pack-destination",tarballs],true));
  archives.set(packed.name,{spec:"file:../tarballs/"+packed.filename,integrity:packed.integrity});
}
const envPack=archives.get("@earendil-works/pi-env");
if(!envPack) throw new Error("pi-env missing from runtime workspace package list");
// The source build includes a genuine x64 executable. Other remote platforms are intentionally omitted in this trial.
if(!existsSync(join(REPOSITORY,"packages/env/bin/pi-env-windows-x64/pi-env.exe"))) throw new Error("Missing x64 daemon");
const coreConsumer={private:true,type:"module",dependencies:{[manifest.name]:archives.get(manifest.name).spec},overrides:Object.fromEntries([...archives].filter(([name])=>name!==manifest.name).map(([name,p])=>[name,p.spec]))};
put(join(server,"package.json"),coreConsumer);
const lock=releaseLock(read(join(REPOSITORY,"package-lock.json")),"apps/roam",archives);
put(join(server,"package-lock.json"),lock);
npm(server,["ci","--omit=dev","--no-fund","--no-audit"]);
if (!existsSync(join(server,"node_modules/@earendil-works/pi-env/bin/pi-env-windows-x64/pi-env.exe"))) throw new Error("Packed Windows daemon missing");
// This is ready-to-run, not a consumer npm project that needs the temporary tarballs.
rmSync(join(server,"package-lock.json"));
rmSync(join(server,"node_modules/.package-lock.json"),{force:true});
put(join(server,"package.json"),{name:"pighub-server-windows-trial",private:true,type:"module",version:manifest.version});
const filesIn = (root) => readdirSync(root,{recursive:true,withFileTypes:true}).filter(e=>e.isFile()).map(e=>join(e.parentPath,e.name));
const measure = (root)=>filesIn(root).reduce((count,p)=>count+statSync(p).size,0);
const core=measure(server);
const hostPackage=measure(join(server,"node_modules/@earendil-works/pi-roam"));
const daemon=statSync(join(server,"node_modules/@earendil-works/pi-env/bin/pi-env-windows-x64/pi-env.exe")).size;
// Preserve PigHub's original plugin files and their runtime package resolution; don't ship tests, dev deps or checkout links.
const ext=join(server,"extensions");
cpSync(join(REPOSITORY,"extensions"),ext,{recursive:true,filter:(src)=>{
  const parts=relative(join(REPOSITORY,"extensions"),src).split(/[\\/]/);
  return !parts.some(p=>p==="test"||p==="node_modules"||p===".git");
}});
const preview=join(ext,"forge/preview");
npm(ext,["ci","--omit=dev","--no-audit","--no-fund"]);
npm(preview,["ci","--omit=dev","--no-audit","--no-fund"]);
// The peer host is the one built from the current source in server/node_modules: never ship a second registry Roam.
for(const root of [ext,preview]) {
  rmSync(join(root,"node_modules/@earendil-works/pi-roam"),{recursive:true,force:true});
  rmSync(join(root,"node_modules/.package-lock.json"),{force:true});
}
const pluginBytes=measure(ext);
writeFileSync(join(server,"pi-roam.cmd"),'@echo off\r\nsetlocal\r\nset "PIGHUB_NODE=%~dp0node.exe"\r\nif not exist "%PIGHUB_NODE%" set "PIGHUB_NODE=node.exe"\r\n"%PIGHUB_NODE%" "%~dp0node_modules\\@earendil-works\\pi-roam\\dist\\pi-roam.js" %*\r\nexit /b %ERRORLEVEL%\r\n');
writeFileSync(join(server,"README-TRIAL.txt"),[
 "PigHub Windows x64 trial (unsigned, not formal release).",
 "Source: "+(process.env.GITHUB_SHA??"local"),
 "Unzip the separate Node runtime into this directory (node.exe next to pi-roam.cmd), or install Node 26.15.1+ on PATH.",
 "Use pi-roam.cmd --version; create an isolated test instance with pi-roam.cmd --dir D:\\PigHubTrialData --port 0.",
 "To use in Desktop, set PI_DESKTOP_CLI to the absolute path of this pi-roam.cmd before launching Desktop.",
 "Plugins are included as installable directory sources, not enabled automatically; use 'pi-roam.cmd plugin install <absolute source> --dir <test data> --yes'.",
 "Independent sources: extensions\\forge\\ui, git, usage, explorer, space, preview; shared source: extensions.",
 "The server ships the x64 Windows daemon only. Other remote-platform binaries, external Git, language runtimes, optional LSP tools, credentials and user data are not included.",
 "Do not point this trial at an active development data directory. Use a separate fixture; no overwrite of existing instance is needed."
].join("\r\n")+"\r\n");
cpSync(process.execPath, join(runtime,"node.exe"));
const nodeLicense=join(dirname(process.execPath),"LICENSE");
if(existsSync(nodeLicense)) cpSync(nodeLicense,join(runtime,"LICENSE"));
const runtimeBytes=measure(runtime);
put(join(base,"contents.json"),{commit:process.env.GITHUB_SHA??"local",roam_package_bytes:hostPackage,windows_daemon_bytes:daemon,core_stage_bytes:core,extensions_bytes:pluginBytes,server_without_node_bytes:measure(server),node_runtime_bytes:runtimeBytes,server_files:filesIn(server).length,architecture:process.arch,platform:process.platform});
console.log(readFileSync(join(base,"contents.json"),"utf8"));
