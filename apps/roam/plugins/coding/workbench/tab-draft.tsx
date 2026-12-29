import { type SessionId, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { type LocationChoice, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { firstOffered, ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { FirstLogin, LocationPicker, useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	AttachDrop,
	Composer,
	type ComposerHandle,
	type ComposerProps,
	TranscriptColumn,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useRef, useState } from "react";

export function TabDraft({
	place,
	id,
	onStarted,
}: {
	place: WorkspaceId;
	id: string;
	onStarted: (session: SessionId) => void;
}) {
	const held = useWorkspace(place, ["info", "makes"] as const);
	const nearest = useNearestDefaults(place);
	const offered = useSessionModels(place, "new");
	const models = offered.kind === "ready" ? offered.rows : undefined;
	const defaults = nearest.kind === "ready" ? nearest.defaults : undefined;
	const [choice, setChoice] = useState<ModelChoice | null>();
	const [location, setLocation] = useState<LocationChoice>();
	const [askModel, setAskModel] = useState(false);
	const composer = useRef<ComposerHandle>(null);
	const model = choice === undefined ? (defaults?.model ?? firstOffered(models)) : choice;
	const workLocation = location ?? defaults?.location;
	const send: ComposerProps["send"] = async (_parts, _how, context, handOver) => {
		if (held.kind === "failed") throw new Error(held.error);
		if (nearest.kind === "failed") throw new Error(nearest.error);
		if (offered.kind === "failed") throw new Error(offered.error);
		if (held.kind === "loading" || nearest.kind === "loading" || offered.kind === "loading") {
			throw new Error("正在加载项目和模型，请稍后再试。");
		}
		const make =
			held.kind === "ready" && held.held.data.makes.includes(SessionWorkspace.name) ? held.held.can.make : undefined;
		if (!make) throw new Error("当前项目无法新建会话。");
		if (!model) {
			setAskModel(true);
			throw new Error("请选择会话模型。");
		}
		if (!handOver) throw new Error("消息暂时无法发送。");
		const created = await make.makeWorkspace(
			{
				kind: SessionWorkspace.name,
				name: "新会话",
				input: {
					model,
					nameFromFirstMessage: true,
					...(defaults?.shared === false ? { shared: false } : {}),
					...(location === undefined ? {} : { location }),
				},
			},
			context,
		);
		const session = sessionOf(created.workspace);
		handOver(session);
		onStarted(session);
	};
	return (
		<AttachDrop to={composer}>
			<div className="forge-ui-tab-composer">
				<TranscriptColumn>
					<div className="forge-ui-draft-location">
						{held.kind === "ready" && <span>{held.held.data.info.name}</span>}
						<LocationPicker
							takes="choice"
							look="pill"
							workspace={place}
							value={workLocation ?? null}
							onChange={setLocation}
						/>
					</div>
					{askModel && !model && <FirstLogin workspace={place} />}
					<Composer
						ref={composer}
						draft={`forge.ui/${id}`}
						where={{ workspace: place }}
						location={
							workLocation?.kind === "folder"
								? workLocation.location
								: workLocation === undefined
									? undefined
									: null
						}
						send={send}
						footer={
							<ModelPicker
								addProvidersAt={place}
								models={models}
								onChange={setChoice}
								value={model}
								variant="ghost"
							/>
						}
					/>
				</TranscriptColumn>
			</div>
		</AttachDrop>
	);
}
