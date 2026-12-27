// The PiHub controller for a normal Roam target. The page may connect to the existing authenticated server;
// process controls only use this window's foreground child. State changes stay on the dispatcher.
using System.ComponentModel;
using Pi.Core;

namespace Pi;

/// <summary>The Windows desktop's managed Pi and its authenticated channel.</summary>
sealed class PiHubServer : IPiChannel
{
	readonly PiChoice target;
	readonly string directory;
	readonly LocalPiChannel external;
	readonly Action<Exception> onError;
	Run? active;
	Task stop = Task.CompletedTask;
	bool stopping;

	/// <summary>The profile key does not change between starts of the server.</summary>
	public string Key => PiDataDirectory.Key(directory);

	/// <summary>The current status (no CLI output or secrets).</summary>
	public string Status { get; private set; } = "PiHub server is stopped.";

	/// <summary>Whether a start or restart would interrupt a stop already under way.</summary>
	public bool Stopping => stopping;

	/// <summary>Whether the window owns a server it can stop, including during startup.</summary>
	public bool OwnsServer => active is not null;

	/// <summary>Whether the current server answered a request on its authenticated local channel.</summary>
	public bool Ready { get; private set; }

	/// <summary>Raised on the dispatcher after the server's status changes.</summary>
	public event Action? Changed;

	/// <summary>Uses the same directories and profile key as the Roam viewer for the selected Pi.</summary>
	public PiHubServer(PiChoice.PiHub choice, Action<Exception> onError)
	{
		target = choice.Target;
		this.onError = onError;
		directory = PiDataDirectory.RealPath(choice.DataDirectory(PiDataDirectory.LocalPis())!);
		external = new LocalPiChannel(directory, Key);
	}

	/// <inheritdoc/>
	public Task<Uri> ConnectAsync(CancellationToken cancellation) =>
		AskAsync(channel => channel.ConnectAsync(cancellation));

	/// <inheritdoc/>
	public Task<Uri> OwnerLinkAsync(CancellationToken cancellation) =>
		AskAsync(channel => channel.OwnerLinkAsync(cancellation));

	async Task<Uri> AskAsync(Func<LocalPiChannel, Task<Uri>> ask)
	{
		if (stopping) throw new LocalPiException(LocalPiFailure.NoPi, "PiHub is stopping the server");
		var run = active;
		var answer = await ask(run?.Channel ?? external);
		if (active != run || stopping) throw new LocalPiException(LocalPiFailure.NoPi, "the server changed");
		if (run is null && !Ready)
		{
			Ready = true;
			Report("Connected to an externally managed Pi Roam server.");
		}
		return answer;
	}

	/// <summary>Uses an existing server, or starts the selected Pi through the configured foreground CLI.</summary>
	public void Start()
	{
		if (active is not null || stopping) return;
		try
		{
			if (LocalPiChannel.IsHeld(directory))
			{
				Report("Using the running Pi Roam server. Its process is managed outside PiHub.");
				return;
			}
			// A pre-rename Roam server uses another pipe for the same store. Refuse rather than opening the store twice.
			if (LocalPiChannel.IsHeldByLegacyBuild(directory))
				throw new ArgumentException("An older Pi Roam server is already using this Pi. Close that server first.");
			Ready = false;
			var runtime = PiHubRuntime.FromEnvironment(Environment.GetEnvironmentVariable);
			var job = PiJob.Start(runtime, target);
			var run = new Run(job, new LocalPiChannel(directory, Key, job.Owns), job.WaitAsync(CancellationToken.None));
			active = run;
			Report("Starting PiHub server…");
			Unawaited.Run(WatchAsync(run), onError);
		}
		catch (ArgumentException error)
		{
			Report(error.Message);
		}
		catch (Exception error) when (error is Win32Exception or IOException or InvalidOperationException or
			UnauthorizedAccessException)
		{
			Report("Couldn't start PiHub. Check its configured runtime and data directory.");
		}
	}

	/// <summary>Requests a clean stop, then closes only the desktop's job if the server does not exit in time.</summary>
	public Task StopAsync() => active is { } run ? stop = StopAsync(run) : stop;

	async Task StopAsync(Run run)
	{
		active = null;
		Ready = false;
		stopping = true;
		run.Watching.Cancel();
		Report("Stopping PiHub server…");
		bool exited = await EndAsync(run);
		stopping = false;
		Report(exited ? "PiHub server is stopped." : "The PiHub server did not exit in time.");
	}

	async Task WatchAsync(Run run)
	{
		using var watching = run.Watching;
		using var deadline = CancellationTokenSource.CreateLinkedTokenSource(watching.Token);
		deadline.CancelAfter(TimeSpan.FromSeconds(60));
		try
		{
			using var probe = new PeriodicTimer(TimeSpan.FromMilliseconds(250));
			do
			{
				if (active != run || run.Exited.IsCompleted) break;
				try
				{
					await run.Channel.ConnectAsync(deadline.Token);
					if (active == run)
					{
						Ready = true;
						Report("PiHub server is running.");
					}
					break;
				}
				catch (LocalPiException error) when (error.Failure == LocalPiFailure.Unexpected && active == run)
				{
					await StopAsync();
					Report("The managed server did not report a compatible private listener.");
					return;
				}
				catch (Exception error) when (error is LocalPiException or IOException or UnauthorizedAccessException) { }
			} while (await probe.WaitForNextTickAsync(deadline.Token));
			await run.Exited.WaitAsync(watching.Token);
			if (active != run) return;
			active = null;
			Ready = false;
			int exitCode = run.Job.ExitCode;
			run.Job.Dispose();
			Report(exitCode == 0 ? "PiHub server stopped." : $"PiHub server exited with code {exitCode}.");
		}
		catch (OperationCanceledException) when (active != run) { }
		catch (OperationCanceledException) when (deadline.IsCancellationRequested)
		{
			await StopAsync();
			Report("PiHub server did not become ready. Check the CLI runtime and data directory, then start it again.");
		}
	}

	static async Task<bool> EndAsync(Run run)
	{
		using var graceful = new CancellationTokenSource(TimeSpan.FromSeconds(5));
		try
		{
			if (!run.Exited.IsCompleted) await run.Channel.StopOwnedAsync(graceful.Token);
			await run.Exited.WaitAsync(graceful.Token);
		}
		catch (Exception error) when (error is LocalPiException or IOException or UnauthorizedAccessException or
			OperationCanceledException) { }
		finally
		{
			run.Job.EndJob();
		}
		try
		{
			await run.Exited.WaitAsync(TimeSpan.FromSeconds(2));
			return true;
		}
		catch (TimeoutException)
		{
			return false;
		}
		finally
		{
			run.Job.Dispose();
		}
	}

	void Report(string status)
	{
		Status = status;
		Changed?.Invoke();
	}

	sealed record Run(PiJob Job, LocalPiChannel Channel, Task Exited)
	{
		public CancellationTokenSource Watching { get; } = new();
	}
}
