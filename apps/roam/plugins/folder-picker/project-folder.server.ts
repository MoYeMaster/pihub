import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { type FacetHost, forbidden, invalid, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { admitOwner } from "@earendil-works/pi-roam/v1/server";
import { ProjectFolderDialog } from "./project-folder.ts";

const run = promisify(execFile);
let showing = false;

// IFileDialog with PICKFOLDERS displays the same Explorer-style picker as a modern Open dialog.
// biome-ignore lint/complexity/noUselessStringRaw: preserve the embedded Windows script verbatim.
const pick = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class ForgeFolderDialog {
  [ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItem {
    void BindToHandler();
    void GetParent();
    void GetDisplayName(uint kind, out IntPtr name);
  }

  [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFileDialog {
    [PreserveSig] int Show(IntPtr parent);
    void SetFileTypes();
    void SetFileTypeIndex();
    void GetFileTypeIndex();
    void Advise();
    void Unadvise();
    void SetOptions(uint options);
    void GetOptions(out uint options);
    void SetDefaultFolder(IShellItem folder);
    void SetFolder(IShellItem folder);
    void GetFolder();
    void GetCurrentSelection();
    void SetFileName();
    void GetFileName();
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
    void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
    void SetFileNameLabel();
    void GetResult(out IShellItem item);
  }

  [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
  static extern int SHCreateItemFromParsingName(string path, IntPtr context, ref Guid iid, out IShellItem item);

  delegate IntPtr WindowHook(int code, IntPtr window, IntPtr info);
  [DllImport("user32.dll")]
  static extern IntPtr SetWindowsHookEx(int kind, WindowHook callback, IntPtr module, uint thread);
  [DllImport("user32.dll")]
  static extern bool UnhookWindowsHookEx(IntPtr hook);
  [DllImport("user32.dll")]
  static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr window, IntPtr info);
  [DllImport("user32.dll")]
  static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
  [DllImport("user32.dll")]
  static extern bool SetForegroundWindow(IntPtr window);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern int GetWindowText(IntPtr window, System.Text.StringBuilder text, int length);
  [DllImport("kernel32.dll")]
  static extern uint GetCurrentThreadId();

  static int ShowInFront(IFileDialog dialog, string title) {
    var hook = IntPtr.Zero;
    WindowHook onActivate = (code, window, info) => {
      if (code == 5) { // HCBT_ACTIVATE on the dialog's STA thread.
        var name = new System.Text.StringBuilder(256);
        GetWindowText(window, name, name.Capacity);
        if (name.ToString() == title) {
          SetWindowPos(window, new IntPtr(-1), 0, 0, 0, 0, 0x13u);
          SetForegroundWindow(window);
        }
      }
      return CallNextHookEx(hook, code, window, info);
    };
    hook = SetWindowsHookEx(5, onActivate, IntPtr.Zero, GetCurrentThreadId());
    try { return dialog.Show(IntPtr.Zero); }
    finally {
      if (hook != IntPtr.Zero) UnhookWindowsHookEx(hook);
      GC.KeepAlive(onActivate);
    }
  }

  public static string Choose(string start, string title, string accept) {
    var type = Type.GetTypeFromCLSID(new Guid("dc1c5a9c-e88a-4dde-a5a1-60f82a20aef7"));
    var dialog = (IFileDialog)Activator.CreateInstance(type);
    try {
      dialog.SetOptions(0x20u | 0x40u | 0x800u | 0x8u);
      dialog.SetTitle(title);
      dialog.SetOkButtonLabel(accept);
      if (!String.IsNullOrEmpty(start)) {
        IShellItem initial;
        var iid = typeof(IShellItem).GUID;
        if (SHCreateItemFromParsingName(start, IntPtr.Zero, ref iid, out initial) >= 0) {
          try { dialog.SetFolder(initial); } finally { Marshal.ReleaseComObject(initial); }
        }
      }
      int shown = ShowInFront(dialog, title);
      if (shown == unchecked((int)0x800704C7)) return null;
      Marshal.ThrowExceptionForHR(shown);
      IShellItem item;
      dialog.GetResult(out item);
      try {
        IntPtr name;
        item.GetDisplayName(0x80058000u, out name);
        try { return Marshal.PtrToStringUni(name); } finally { Marshal.FreeCoTaskMem(name); }
      } finally { Marshal.ReleaseComObject(item); }
    } finally { Marshal.ReleaseComObject(dialog); }
  }
}
'@
$folder = [ForgeFolderDialog]::Choose($env:FORGE_PICK_START, $env:FORGE_PICK_TITLE, $env:FORGE_PICK_ACCEPT)
if ($null -ne $folder) { [Console]::Out.Write($folder) }
`;

export function serveProjectFolderDialog(host: FacetHost<PiRoamPrincipal>) {
	host.serve(
		ProjectFolderDialog,
		() => ({
			choose: async ({ start, general }, ctx) => {
				if (process.platform !== "win32") throw forbidden("当前机器没有 Windows 文件夹选择器");
				if (showing) throw invalid("args", "请先关闭正在打开的文件夹选择窗口");
				showing = true;
				try {
					const command = Buffer.from(pick, "utf16le").toString("base64");
					const executable = resolve(
						process.env.SystemRoot ?? "C:\\Windows",
						"System32",
						"WindowsPowerShell",
						"v1.0",
						"powershell.exe",
					);
					const { stdout } = await run(executable, ["-NoProfile", "-STA", "-EncodedCommand", command], {
						windowsHide: true,
						encoding: "utf8",
						signal: ctx.abortSignal,
						env: {
							...process.env,
							FORGE_PICK_START: start ?? "",
							FORGE_PICK_TITLE: general ? "选择文件夹" : "选择项目文件夹",
							FORGE_PICK_ACCEPT: "选择文件夹",
						},
					});
					return stdout ? { folder: stdout } : {};
				} catch (error) {
					ctx.abortSignal?.throwIfAborted();
					const details = error instanceof Error && "stderr" in error ? String(error.stderr) : "";
					const code = details.match(/HRESULT (?:E_[A-Z]+|0x[0-9a-f]+)/i)?.[0];
					throw invalid(
						"args",
						code ? `无法打开 Windows 文件夹选择窗口（${code}）` : "无法打开 Windows 文件夹选择窗口",
					);
				} finally {
					showing = false;
				}
			},
		}),
		{ admit: admitOwner },
	);
}
