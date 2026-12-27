// The explicit runtime for PiHub's foreground Pi Roam server. No PATH lookup, shell or supervisor.
namespace Pi.Core;

/// <summary>The trusted Node and Pi Roam CLI entry point named by the person who launches PiHub.</summary>
public sealed record PiHubRuntime(string Node, string Cli)
{
	/// <summary>Reads the runtime paths at the environment boundary, or says which one is invalid.</summary>
	public static PiHubRuntime FromEnvironment(Func<string, string?> get) => new(
		FilePath(get("PIHUB_NODE"), "PIHUB_NODE", ".exe"),
		FilePath(get("PIHUB_ROAM_CLI"), "PIHUB_ROAM_CLI", ".ts", ".js", ".mjs"));

	/// <summary>The exact command line for Windows, using only Pi Roam's foreground and loopback options.</summary>
	public string ServerCommand(PiChoice target)
	{
		// Preserve Roam's distinction: --pi keeps config and data in their usual locations; --dir does not.
		string arguments = target switch
		{
			PiChoice.DefaultPi => "--pi default",
			PiChoice.Named or PiChoice.InDirectory => target.Arguments(),
			_ => throw new ArgumentException("PiHub needs a valid Pi Roam target.", nameof(target)),
		};
		return $"{PiChoice.QuotePath(Node)} {SourceFlags()}{PiChoice.QuotePath(Cli)} server {arguments} --host 127.0.0.1";
	}

	string SourceFlags() => Cli.EndsWith(".ts", StringComparison.OrdinalIgnoreCase)
		? "--conditions=source --disable-warning=ExperimentalWarning "
		: "";

	static string FilePath(string? path, string variable, params string[] extensions)
	{
		if (path is null || !Path.IsPathFullyQualified(path) || path.Contains('"') ||
			!extensions.Contains(Path.GetExtension(path), StringComparer.OrdinalIgnoreCase) || !File.Exists(path))
			throw new ArgumentException(
				$"Set {variable} to the absolute path of a trusted {string.Join(" or ", extensions)} file.");
		return Path.GetFullPath(path);
	}
}
