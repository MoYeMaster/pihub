// Destinations of the activity bar, shared by the bar and its visibility preferences.
import {
	CallSplitIcon,
	ChatBubbleIcon,
	DescriptionIcon,
	FolderOpenIcon,
	PublishedWithChangesIcon,
	ShapesIcon,
} from "@earendil-works/pi-roam/v1/web";

export const activities = [
	{ id: "items", title: "项目条目", Icon: FolderOpenIcon },
	{ id: "files", title: "文件管理", Icon: DescriptionIcon },
	{ id: "conversations", title: "对话管理", Icon: ChatBubbleIcon },
	{ id: "changes", title: "更改", Icon: PublishedWithChangesIcon },
	{ id: "git", title: "Git 管理", Icon: CallSplitIcon },
	{ id: "plugins", title: "插件", Icon: ShapesIcon },
] as const;

export type ActivityId = (typeof activities)[number]["id"];
