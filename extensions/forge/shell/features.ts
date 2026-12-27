// Workbench shortcuts for things the current project serves or lets this person make.
import { type KindName, plugin, type ThingId } from "@earendil-works/pi-roam/v1";

const features = [
	[plugin("forge.project").kindName("board"), "项目看板"],
	[plugin("forge.project").kindName("canvas"), "资源画布"],
	[plugin("pi.canvas").kindName("board"), "白板"],
	[plugin("forge.explorer").kindName("panel"), "项目文件"],
	[plugin("forge.git").kindName("panel"), "Git 管理"],
	[plugin("forge.runtime").kindName("panel"), "终端与进程"],
	[plugin("forge.sessions").kindName("panel"), "会话管理"],
	[plugin("forge.usage").kindName("panel"), "用量中心"],
] as const;

type Thing = { kind: KindName; thing: ThingId; name: string };
type FeatureEntry = { kind: "open"; thing: ThingId; name: string } | { kind: "make"; feature: KindName; name: string };

export function featureEntries(things: readonly Thing[], makes: readonly KindName[]): FeatureEntry[] {
	const entries: FeatureEntry[] = [];
	for (const [feature, name] of features) {
		const rows = things.filter((thing) => thing.kind === feature);
		if (rows.length) {
			for (const row of rows) entries.push({ kind: "open", thing: row.thing, name: row.name });
		} else if (makes.includes(feature)) {
			entries.push({ kind: "make", feature, name });
		}
	}
	return entries;
}
