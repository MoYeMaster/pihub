// The managed Pi opens the existing Roam target and retains its configured port, on a loopback listener.
using Pi.Core;

namespace Pi.Core.Tests;

[TestClass]
public sealed class PiHubRuntimeTests
{
	[TestMethod]
	public void CheckoutAndInstalledRuntimeBothStartTheForegroundCliOnLoopback()
	{
		const string node = @"C:\Program Files\nodejs\node.exe";
		const string checkout = @"D:\Pi Hub\apps\roam\src\bin.ts";
		const string installed = @"D:\Pi Hub\node_modules\@earendil-works\pi-roam\dist\pi-roam.js";
		const string directory = @"C:\Users\a b\Existing Pi";
		Assert.AreEqual($"\"{node}\" --conditions=source --disable-warning=ExperimentalWarning \"{checkout}\" " +
			"server --pi default --host 127.0.0.1", new PiHubRuntime(node, checkout).ServerCommand(new PiChoice.DefaultPi()));
		Assert.AreEqual($"\"{node}\" \"{installed}\" server --pi dev --host 127.0.0.1",
			new PiHubRuntime(node, installed).ServerCommand(new PiChoice.Named("dev")));
		Assert.AreEqual($"\"{node}\" \"{installed}\" server --dir \"{directory}\" --host 127.0.0.1",
			new PiHubRuntime(node, installed).ServerCommand(new PiChoice.InDirectory(directory)));
	}

	[TestMethod]
	public void RelativeOrMissingExecutablesCannotFallBackToPath()
	{
		foreach (string? path in new[] { "node.exe", Path.Combine(Path.GetTempPath(), Guid.NewGuid() + ".exe"), null })
		{
			var error = Assert.ThrowsExactly<ArgumentException>(() => PiHubRuntime.FromEnvironment(_ => path));
			StringAssert.Contains(error.Message, "PIHUB_NODE");
		}
	}

	[TestMethod]
	public void RuntimePathsDoNotPassThroughShellWrappers()
	{
		using var files = new RuntimeFiles();
		var runtime = PiHubRuntime.FromEnvironment(name => name == "PIHUB_NODE" ? files.Node : files.Cli);
		Assert.AreEqual(new PiHubRuntime(files.Node, files.Cli), runtime);
		var error = Assert.ThrowsExactly<ArgumentException>(() =>
			PiHubRuntime.FromEnvironment(name => name == "PIHUB_NODE" ? files.Node : files.Shim));
		StringAssert.Contains(error.Message, "PIHUB_ROAM_CLI");
	}

	sealed class RuntimeFiles : IDisposable
	{
		readonly string folder = Directory.CreateTempSubdirectory("pihub-runtime-").FullName;
		public string Node { get; }
		public string Cli { get; }
		public string Shim { get; }

		public RuntimeFiles()
		{
			Node = Path.Combine(folder, "node.exe");
			Cli = Path.Combine(folder, "pi-roam.js");
			Shim = Path.Combine(folder, "pi-roam.cmd");
			foreach (string file in new[] { Node, Cli, Shim }) File.WriteAllText(file, "");
		}

		public void Dispose() => Directory.Delete(folder, recursive: true);
	}
}
