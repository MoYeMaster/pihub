// The chosen model's provider quota in the chat composer's footer row (`ComposerParts`, slot "footer"): the same
// balance/window mark the model provider list shows, beside the model and thinking pickers. Nothing shows when there
// is no model chosen or nothing to query (no "!" fallback here). Polling uses the worker-reported models instead.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import { ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import { useHeld, useMe } from "@earendil-works/pi-roam/v1/web";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useMemo } from "react";
import { ActiveQuotaRefresh, ProviderQuotaBadge } from "./quota-client.tsx";
import { activeQuotaProviders } from "./quota-refresh.ts";

/** What the conversation's choice is read for: its model (provider and model id). */
const CHOICE_READ = ["model"] as const;

/** A composer part of the footer slot: the chosen model's provider quota, from the session's conversation choice. */
export function ChatQuota({ where }: ComposerButtonProps) {
	const me = useMe();
	if (me?.kind !== "person" || !me.owner || where.session === undefined) return null;
	return (
		<>
			<ChosenQuota session={where.session} conversation={where.conversation} />
			<RunningQuota session={where.session} />
		</>
	);
}

function ChosenQuota({
	session,
	conversation,
}: {
	session: SessionId;
	conversation: ComposerButtonProps["where"]["conversation"];
}) {
	const params = useMemo(
		() => (conversation === undefined ? undefined : { session, conversation }),
		[session, conversation],
	);
	const hold = useHeld(ConversationChoice, params, CHOICE_READ);
	const choice = hold.kind === "ready" ? hold.held.data.model : undefined;
	if (!choice) return null;
	return <ProviderQuotaBadge name={choice.model} provider={choice.provider} placement="composer" />;
}

const CONVERSATIONS_READ = ["conversations"] as const;

function RunningQuota({ session }: { session: SessionId }) {
	const agent = useSessionAgent(session, CONVERSATIONS_READ);
	if (agent.kind !== "ready") return null;
	// One provider may be used by several runs, including a subagent in another conversation tab.
	return [...activeQuotaProviders(agent.held.data.conversations.rows)].map(([provider, name]) => (
		<ActiveQuotaRefresh key={provider} provider={provider} name={name} />
	));
}
