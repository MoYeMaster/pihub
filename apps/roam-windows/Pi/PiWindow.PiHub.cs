// The PiHub tray controls the existing window and its foreground server. The ordinary Roam viewer never hides to
// tray or gains a process controller.
using Microsoft.UI.Windowing;
using Pi.Core;

namespace Pi;

public sealed partial class PiWindow
{
	readonly PiHubServer? hub;
	PiTray? tray;
	bool quitting;

	void AttachHub(WindowSubclass messages)
	{
		if (hub is null) return;
		tray = new PiTray(messages, hub, command => Queued.Run(DispatcherQueue,
			() => Unawaited.Run(UseTrayAsync(command, hub), App.End)));
		hub.Changed += HubStatusChanged;
		AppWindow.Closing += (_, args) =>
		{
			if (quitting) return;
			args.Cancel = true;
			if (tray.Available) AppWindow.Hide();
			else Queued.Run(DispatcherQueue, () => Unawaited.Run(UseTrayAsync(TrayCommand.Quit, hub), App.End));
		};
	}

	void HubStatusChanged()
	{
		if (closed || quitting || hub is null) return;
		if (page?.State is WindowState.Shown && !hub.Ready) page.SignIn();
		else if (page is { } host) Show(host.State);
	}

	async Task UseTrayAsync(TrayCommand command, PiHubServer server)
	{
		if (closed || quitting) return;
		switch (command)
		{
			case TrayCommand.Open:
				AppWindow.Show();
				if (AppWindow.Presenter is OverlappedPresenter { State: OverlappedPresenterState.Minimized })
					windowed.Restore();
				Activate();
				break;
			case TrayCommand.Start:
				server.Start();
				break;
			case TrayCommand.Stop:
				await server.StopAsync();
				break;
			case TrayCommand.Restart:
				await server.StopAsync();
				if (!quitting) server.Start();
				break;
			case TrayCommand.Quit:
				quitting = true;
				await server.StopAsync();
				Close();
				break;
		}
	}
}
