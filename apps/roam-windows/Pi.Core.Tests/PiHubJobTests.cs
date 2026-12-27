// Opt-in Windows integration: exercise the real Roam CLI and real Windows process/pipe ownership without a screen.
using Pi.Core;

namespace Pi.Core.Tests;

[TestClass]
public sealed class PiHubJobTests
{
	public TestContext TestContext { get; set; } = null!;

	[TestMethod]
	public async Task TheManagedCliAnswersOnLoopbackAndCannotStopAnotherServer()
	{
		if (!OperatingSystem.IsWindows() || Environment.GetEnvironmentVariable("PIHUB_TEST_REAL_ROAM") != "1")
			Assert.Inconclusive("Set PIHUB_TEST_REAL_ROAM=1 with a configured Windows PiHub runtime to run this test.");
		var runtime = PiHubRuntime.FromEnvironment(Environment.GetEnvironmentVariable);
		string root = PiDataDirectory.RealPath(Directory.CreateTempSubdirectory("pihub-jobs-").FullName);
		string own = Path.Combine(root, "own");
		string other = Path.Combine(root, "other");
		using var deadline = CancellationTokenSource.CreateLinkedTokenSource(TestContext.CancellationToken);
		deadline.CancelAfter(TimeSpan.FromSeconds(60));
		try
		{
			var target = new PiChoice.InDirectory(own);
			using var ownJob = PiJob.Start(runtime, target);
			using var otherJob = PiJob.Start(runtime, new PiChoice.InDirectory(other));
			var ownChannel = new LocalPiChannel(own, own, ownJob.Owns);
			var otherChannel = new LocalPiChannel(other, other, otherJob.Owns);
			var otherOrigin = await WaitReadyAsync(otherChannel, otherJob, deadline.Token);
			var ownOrigin = await WaitReadyAsync(ownChannel, ownJob, deadline.Token);
			Assert.AreNotEqual(otherOrigin, ownOrigin);
			var hub = new PiHubServer(new PiChoice.PiHub(target), error => Assert.Fail(error.ToString()));
			hub.Start();
			Assert.AreEqual(ownOrigin, await hub.ConnectAsync(deadline.Token));
			Assert.IsFalse(hub.OwnsServer, "A running Roam is connected, not managed by PiHub.");
			await hub.StopAsync();
			Assert.AreEqual(ownOrigin, await ownChannel.ConnectAsync(deadline.Token),
				"PiHub Stop never stops an external instance.");
			var refused = await Assert.ThrowsExactlyAsync<LocalPiException>(
				() => new LocalPiChannel(other, other, ownJob.Owns).StopOwnedAsync(deadline.Token));
			Assert.AreEqual(LocalPiFailure.Unproven, refused.Failure);
			await ownChannel.StopOwnedAsync(deadline.Token);
			await ownJob.WaitAsync(deadline.Token);
			Assert.AreEqual(0, ownJob.ExitCode);
			Assert.AreEqual(otherOrigin, await otherChannel.ConnectAsync(deadline.Token));
			using var restarted = PiJob.Start(runtime, target);
			var restartedChannel = new LocalPiChannel(own, own, restarted.Owns);
			Assert.AreEqual(ownOrigin, await WaitReadyAsync(restartedChannel, restarted, deadline.Token),
				"Restart keeps the same Pi directory and its chosen port.");
			await restartedChannel.StopOwnedAsync(deadline.Token);
			await restarted.WaitAsync(deadline.Token);
			otherJob.EndJob();
			await otherJob.WaitAsync(deadline.Token);
		}
		finally
		{
			Directory.Delete(root, recursive: true);
		}
	}

	static async Task<Uri> WaitReadyAsync(LocalPiChannel channel, PiJob job, CancellationToken cancellation)
	{
		using var probe = new PeriodicTimer(TimeSpan.FromMilliseconds(100));
		var exited = job.WaitAsync(cancellation);
		do
		{
			if (exited.IsCompleted && !cancellation.IsCancellationRequested)
				Assert.Fail($"Roam CLI exited with {job.ExitCode} before its pipe was ready.");
			try
			{
				return await channel.ConnectAsync(cancellation);
			}
			catch (Exception error) when (error is IOException or LocalPiException) { }
		} while (await probe.WaitForNextTickAsync(cancellation));
		throw new TimeoutException("The Roam CLI did not begin listening.");
	}
}
