import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { type EntryRecord, usePageSlot, useRegistry } from "@earendil-works/pi-roam/v1/web";
import {
	DecorateConversation,
	SessionParts,
	StepsPane,
	type StepsSpot,
	TranscriptPresentation,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useMemo } from "react";
import { ChatTimeline } from "./chat-timeline.tsx";
import { ChatTokenLabels } from "./chat-tokens.tsx";
import type { DockZone } from "./dock-splitter.tsx";
import { useProjectGit } from "./git-workbench.tsx";
import { CurrentProject, useProjectTabs } from "./project-tabs.tsx";

export function ChatPresentation({
	session,
	workspace,
	destination = "workspace",
	children,
}: {
	session: SessionId;
	workspace?: WorkspaceId;
	destination?: DockZone;
	children: ReactNode;
}) {
	const parts = useRegistry(SessionParts);
	const git = useProjectGit();
	const [current] = usePageSlot(CurrentProject);
	const place = workspace ?? current ?? undefined;
	const tabs = useProjectTabs(place, destination);
	const steps = parts?.find((part) => part.slot === "side" && part.part === StepsPane.part);

	const presentation = useMemo(
		() => ({
			Answer: ({ id }: { id: EntryRecord["id"] }) => <ChatTokenLabels session={session} id={id} />,
			Timeline: ({ scroller, conversation }: { scroller: HTMLElement | null; conversation: ConversationKey }) => (
				<ChatTimeline session={session} scroller={scroller} active={conversation} />
			),
			Steps: ({ spot }: { spot: StepsSpot }) =>
				steps?.slot === "side" ? (
					<div className="forge-ui-inline-steps">
						<steps.component
							session={session}
							conversation={spot.conversation}
							piece={steps.pieceOf(spot)}
							onPiece={() => {}}
						/>
					</div>
				) : null,
		}),
		[session, steps],
	);
	return (
		<div className="forge-ui-chat-presentation">
			<DecorateConversation
				value={
					git && place
						? (props) => (
								<git.ConversationChanges
									{...props}
									session={session}
									workspace={place}
									open={(target) => tabs.openConversationDiff({ ...target, workspace: place })}
								/>
							)
						: null
				}
			>
				<TranscriptPresentation value={presentation}>{children}</TranscriptPresentation>
			</DecorateConversation>
		</div>
	);
}

/** A subagent transcript's own presentation root: only its conversation changes, no main-conversation tokens or timeline. */
export function SubagentPresentation({
	session,
	workspace,
	destination = "workspace",
	children,
}: {
	session: SessionId;
	workspace?: WorkspaceId;
	destination?: DockZone;
	children: ReactNode;
}) {
	const git = useProjectGit();
	const [current] = usePageSlot(CurrentProject);
	const place = workspace ?? current ?? undefined;
	const tabs = useProjectTabs(place, destination);

	return (
		<div className="forge-ui-chat-presentation">
			<DecorateConversation
				value={
					git && place
						? (props) => (
								<git.ConversationChanges
									{...props}
									session={session}
									workspace={place}
									open={(target) => tabs.openConversationDiff({ ...target, workspace: place })}
								/>
							)
						: null
				}
			>
				{children}
			</DecorateConversation>
		</div>
	);
}
