// PiHub's notification-area icon and menu on the existing WinUI HWND. Explorer can recreate the taskbar while the
// window is hidden, so register again on TaskbarCreated rather than making the window impossible to recover.
using System.Runtime.InteropServices;

namespace Pi;

enum TrayCommand : uint { Open = 1, Start, Stop, Restart, Quit }

/// <summary>The notification icon and its native menu, owned by the Pi window.</summary>
sealed unsafe partial class PiTray : IDisposable
{
	const uint Message = 0x8000 + 27;
	const uint AddIcon = 0, DeleteIcon = 2, SetVersion = 4;
	readonly nint window;
	readonly nint icon;
	readonly uint taskbarCreated = RegisterWindowMessage("TaskbarCreated");
	readonly PiHubServer server;
	readonly Action<TrayCommand> choose;
	bool disposed;

	/// <summary>Whether closing the window can safely hide it behind the tray icon.</summary>
	public bool Available { get; private set; }

	/// <summary>Adds the icon and hooks the window's existing subclass. If registration fails, Close still quits.</summary>
	public PiTray(WindowSubclass messages, PiHubServer server, Action<TrayCommand> choose)
	{
		window = messages.Window;
		this.server = server;
		this.choose = choose;
		icon = LoadImage(0, Path.Combine(AppContext.BaseDirectory, "Assets", AppPackage.Variant.Icon), 1, 0, 0, 0x50);
		Register();
		messages.Add(Receive);
	}

	/// <inheritdoc/>
	public void Dispose()
	{
		if (disposed) return;
		disposed = true;
		var data = Data();
		if (Available) ShellNotifyIcon(DeleteIcon, &data);
		Available = false;
		if (icon != 0) DestroyIcon(icon);
	}

	void Register()
	{
		if (icon == 0) return;
		var data = Data();
		data.Flags = 0x87; // MESSAGE | ICON | TIP | SHOWTIP
		data.Message = Message;
		data.Icon = icon;
		"PiHub".AsSpan().CopyTo(new Span<char>(data.Tip, 128));
		Available = ShellNotifyIcon(AddIcon, &data);
		if (!Available) return;
		data.Version = 4;
		if (ShellNotifyIcon(SetVersion, &data)) return;
		ShellNotifyIcon(DeleteIcon, &data);
		Available = false;
	}

	Notification Data() => new() { Size = (uint)sizeof(Notification), Window = window, Id = 1 };

	nint? Receive(uint message, nint wParam, nint lParam)
	{
		if (disposed) return null;
		if (taskbarCreated != 0 && message == taskbarCreated)
		{
			Register();
			if (!Available) choose(TrayCommand.Open);
			return null;
		}
		if (message != Message) return null;
		switch ((ushort)lParam)
		{
			case 0x400: // NIN_SELECT
			case 0x401: // NIN_KEYSELECT
				choose(TrayCommand.Open);
				break;
			case 0x007B: // WM_CONTEXTMENU
				ShowMenu(unchecked((short)wParam), unchecked((short)(wParam >> 16)));
				break;
		}
		return 0;
	}

	void ShowMenu(int x, int y)
	{
		nint menu = CreatePopupMenu();
		if (menu == 0) return;
		uint selected;
		try
		{
			AppendMenu(menu, 0x1, 0, server.Status);
			AppendMenu(menu, 0x800, 0, null); // separator
			Item("Open PiHub", TrayCommand.Open);
			if (server.OwnsServer)
			{
				Item("Stop server", TrayCommand.Stop);
				Item("Restart server", TrayCommand.Restart);
			}
			else Item("Start or connect", TrayCommand.Start, server.Stopping ? 0x1u : 0);
			Item("Quit PiHub", TrayCommand.Quit);
			SetForegroundWindow(window);
			// TPM_RETURNCMD | TPM_RIGHTBUTTON, then WM_NULL so the next click outside dismisses the menu.
			selected = TrackPopupMenu(menu, 0x102, x, y, 0, window, 0);
			PostMessage(window, 0, 0, 0);
		}
		finally
		{
			DestroyMenu(menu);
		}
		if (!disposed && selected != 0) choose((TrayCommand)selected);
		void Item(string title, TrayCommand command, uint flags = 0) => AppendMenu(menu, flags, (nuint)command, title);
	}

	[StructLayout(LayoutKind.Sequential)]
	struct Notification
	{
		public uint Size;
		public nint Window;
		public uint Id, Flags, Message;
		public nint Icon;
		public fixed char Tip[128];
		public uint State, StateMask;
		public fixed char Info[256];
		public uint Version;
		public fixed char InfoTitle[64];
		public uint InfoFlags;
		public Guid Guid;
		public nint BalloonIcon;
	}

	[LibraryImport("shell32.dll", EntryPoint = "Shell_NotifyIconW")]
	[return: MarshalAs(UnmanagedType.Bool)]
	private static partial bool ShellNotifyIcon(uint message, Notification* data);

	[LibraryImport("user32.dll", EntryPoint = "RegisterWindowMessageW", StringMarshalling = StringMarshalling.Utf16)]
	private static partial uint RegisterWindowMessage(string name);

	[LibraryImport("user32.dll", EntryPoint = "LoadImageW", StringMarshalling = StringMarshalling.Utf16)]
	private static partial nint LoadImage(nint module, string path, uint type, int width, int height, uint flags);

	[LibraryImport("user32.dll")]
	[return: MarshalAs(UnmanagedType.Bool)]
	private static partial bool DestroyIcon(nint icon);

	[LibraryImport("user32.dll")]
	private static partial nint CreatePopupMenu();

	[LibraryImport("user32.dll", EntryPoint = "AppendMenuW", StringMarshalling = StringMarshalling.Utf16)]
	[return: MarshalAs(UnmanagedType.Bool)]
	private static partial bool AppendMenu(nint menu, uint flags, nuint id, string? text);

	[LibraryImport("user32.dll")]
	private static partial uint TrackPopupMenu(nint menu, uint flags, int x, int y, int reserved, nint window, nint rect);

	[LibraryImport("user32.dll")]
	[return: MarshalAs(UnmanagedType.Bool)]
	private static partial bool DestroyMenu(nint menu);

	[LibraryImport("user32.dll")]
	[return: MarshalAs(UnmanagedType.Bool)]
	private static partial bool SetForegroundWindow(nint window);

	[LibraryImport("user32.dll", EntryPoint = "PostMessageW")]
	[return: MarshalAs(UnmanagedType.Bool)]
	private static partial bool PostMessage(nint window, uint message, nint wParam, nint lParam);
}
