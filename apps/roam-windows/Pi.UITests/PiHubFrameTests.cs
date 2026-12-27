// The PiHub system title bar must finish above the WebView's client area, regardless of the page's CSS.
using System.Diagnostics;
using System.Runtime.InteropServices;

namespace Pi.UITests;

[TestClass]
[DoNotParallelize]
public sealed partial class PiHubFrameTests
{
	[TestMethod]
	public void TheNativeTitleBarDoesNotOverlapTheClientArea()
	{
		string folder = PiApp.NewDataFolder();
		try
		{
			var start = PiApp.StartInfo(folder);
			start.ArgumentList.Add("--pihub");
			start.ArgumentList.Add("--dir");
			start.ArgumentList.Add(Path.Combine(folder, "no-server"));
			// The window frame is independent of Roam; do not start a server at all in this test.
			start.Environment.Remove("PIHUB_NODE");
			start.Environment.Remove("PIHUB_ROAM_CLI");
			using var process = Process.Start(start)!;
			using var app = PiApp.Attach(process, folder);
			Assert.AreEqual("PiHub", app.Window.Title);
			var bar = new TitleBarInfo { Size = (uint)Marshal.SizeOf<TitleBarInfo>() };
			Assert.IsTrue(GetTitleBarInfo(app.Handle, ref bar));
			Assert.IsTrue(bar.Bottom > bar.Top, "Windows owns a visible title bar.");
			Assert.IsTrue(app.ToScreen(0, 0).Y >= bar.Bottom, "The client area starts beneath the system caption.");
		}
		finally
		{
			if (Directory.Exists(folder)) Directory.Delete(folder, recursive: true);
		}
	}

	[StructLayout(LayoutKind.Sequential)]
	unsafe struct TitleBarInfo
	{
		public uint Size;
		public int Left, Top, Right, Bottom;
		public fixed uint State[6];
	}

	[LibraryImport("user32.dll")]
	[return: MarshalAs(UnmanagedType.Bool)]
	private static partial bool GetTitleBarInfo(nint window, ref TitleBarInfo info);
}
