import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { command, thingPage } from "@earendil-works/pi-roam/v1/web";
import { BoardViewScreen } from "./board-view.tsx";
import { Canvas, CanvasView } from "./canvas.ts";
import { BoardKind, BoardView } from "./contract.ts";
import { DeleteSelection } from "./graph-commands.ts";
import { ResourceGraph } from "./graph-view.tsx";
import { ResourceGraphIcon, TaskBoardIcon } from "./icons.tsx";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	command(self, DeleteSelection);
	thingPage(self, Canvas, {
		title: messages.message("canvasTitle"),
		icon: ResourceGraphIcon,
		views: [
			{
				id: CanvasView,
				title: messages.message("canvasTitle"),
				area: "main",
				component: ResourceGraph,
				read: ["scene"],
				keepMounted: true,
			},
		],
	});
	thingPage(self, BoardKind, {
		title: messages.message("kindTitle"),
		icon: TaskBoardIcon,
		views: [
			{ id: BoardView, title: messages.message("view"), area: "main", component: BoardViewScreen, read: ["board"] },
		],
	});
	self.contribute(Translations, messages.translations);
});
