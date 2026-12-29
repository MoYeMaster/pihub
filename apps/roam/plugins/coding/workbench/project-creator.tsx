import { Button } from "@earendil-works/elanor-react";
import { idOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { Machine, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { Files } from "@earendil-works/pi-roam/v1/files";
import { isLocalWindowsPage, ProjectFolderDialog } from "@earendil-works/pi-roam/v1/folder-picker";
import type { Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddThing,
	ErrorLine,
	FolderOpenIcon,
	PrivateChoice,
	SheetFrame,
	useAction,
	useHeld,
	useThing,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { useState } from "react";

function useProjectFolderPicker(workspace: WorkspaceId) {
	const isLocalWindows = isLocalWindowsPage();
	const picker = useHeld(ProjectFolderDialog, isLocalWindows ? {} : undefined, [] as const);
	const devices = useThings(workspace, { kind: ThisDevice });
	const device = devices.kind === "ready" ? devices.rows.at(-1) : undefined;
	const machine = device ? idOf(Machine, device) : undefined;
	const hostFiles = useHeld(Files, machine ? { workspace, machine } : undefined, [] as const);
	const dialog = picker.kind === "ready" ? picker.held : undefined;
	const files = hostFiles.kind === "ready" ? hostFiles.held : undefined;
	const action = useAction(dialog);
	return {
		pending: action.pending,
		error: action.error,
		machine,
		waiting:
			isLocalWindows &&
			(picker.kind === "loading" ||
				(dialog !== undefined && (devices.kind === "loading" || hostFiles.kind === "loading"))),
		choose:
			machine && dialog && files
				? (start: string | undefined, picked: (value: Location) => void) => {
						void action
							.run(async (ctx) => {
								const value = await dialog.plain.choose({ start }, ctx);
								return value.folder
									? { machine, folder: await files.plain.folder({ path: value.folder }, ctx) }
									: undefined;
							})
							.then((result) => {
								if (result.kind === "done" && result.value) picked(result.value);
							});
					}
				: undefined,
	};
}

export function ProjectCreator({
	workspace,
	close,
	created,
}: {
	workspace: WorkspaceId;
	close: () => void;
	created: (id: WorkspaceId) => void;
}) {
	const picker = useProjectFolderPicker(workspace);
	const place = useWorkspace(workspace, [] as const);
	const nearest = useNearestDefaults(workspace);
	const models = useSessionModels(workspace, "new");
	const make = place.kind === "ready" ? place.held.can.make : undefined;
	const action = useAction(place.kind === "ready" ? place.held : undefined);
	const [location, setLocation] = useState<Location>();
	const [name, setName] = useState("");
	const [model, setModel] = useState<ModelChoice | null>();
	const [privateProject, setPrivate] = useState(false);
	if (picker.waiting)
		return (
			<SheetFrame title="新建项目" onClose={close}>
				<p>正在打开项目表单…</p>
			</SheetFrame>
		);
	if (!picker.choose)
		return (
			<AddThing
				workspace={workspace}
				start={{ kind: Project.name }}
				onClose={close}
				onAdded={(added) => {
					if (added.kind === "workspace") created(added.workspace);
					else close();
				}}
			/>
		);
	const value = model === undefined ? (nearest.kind === "ready" ? (nearest.defaults?.model ?? null) : null) : model;
	const ready =
		!!make && !!location && !!name.trim() && nearest.kind === "ready" && !action.pending && !picker.pending;
	return (
		<SheetFrame title="新建项目" onClose={close}>
			<form
				className="forge-ui-project-picker"
				onSubmit={(event) => {
					event.preventDefault();
					if (!ready) return;
					void action
						.run((ctx) =>
							make.makeWorkspace(
								{
									kind: Project.name,
									name: name.trim(),
									input: {
										folder: location.folder,
										machine: location.machine,
										model: value,
										...(privateProject ? { private: true } : {}),
									},
								},
								ctx,
							),
						)
						.then((result) => {
							if (result.kind === "done") created(result.value.workspace);
						});
				}}
			>
				<label htmlFor="forge-new-project-name">项目名称</label>
				<input id="forge-new-project-name" value={name} onChange={(event) => setName(event.currentTarget.value)} />
				<Button
					type="button"
					hierarchy="tertiary"
					iconStart={<FolderOpenIcon />}
					disabled={picker.pending || action.pending}
					onClick={() => picker.choose?.(location?.folder, setLocation)}
				>
					选择项目文件夹
				</Button>
				{location && <p data-forge-selected-project-folder="">{location.folder}</p>}
				<ModelPicker
					models={models.kind === "ready" ? models.rows : undefined}
					value={value}
					onChange={setModel}
					variant="rows"
				/>
				<PrivateChoice checked={privateProject} onChange={setPrivate} />
				<ErrorLine text={picker.error ?? action.error ?? (nearest.kind === "failed" ? nearest.error : undefined)} />
				<Button type="submit" disabled={!ready}>
					创建项目
				</Button>
			</form>
		</SheetFrame>
	);
}

export function ProjectFolderSetting({ workspace }: { workspace: WorkspaceId }) {
	const picker = useProjectFolderPicker(workspace);
	const listed = useThings(workspace, { kind: SessionDefaultsKind, from: "here" });
	const row = listed.kind === "ready" ? listed.rows.at(-1) : undefined;
	const held = useThing(SessionDefaultsKind, workspace, row ? idOf(SessionDefaultsKind, row) : undefined, [
		"defaults",
	] as const);
	const object = held.kind === "ready" ? held.held : undefined;
	const edit = object?.can.edit;
	const action = useAction(object);
	if (!picker.choose || !edit || !object) return null;
	const location = object.data.defaults.location;
	if (location?.kind === "folder" && location.location.machine !== picker.machine) return null;
	return (
		<div className="forge-ui-project-folder-setting">
			<Button
				hierarchy="tertiary"
				iconStart={<FolderOpenIcon />}
				disabled={picker.pending || action.pending}
				onClick={() =>
					picker.choose?.(
						location?.kind === "folder" ? location.location.folder : undefined,
						(location) =>
							void action.run((ctx) => edit.setFields({ location: { kind: "folder", location } }, ctx)),
					)
				}
			>
				选择项目文件夹
			</Button>
			<ErrorLine text={picker.error ?? action.error} />
		</div>
	);
}
