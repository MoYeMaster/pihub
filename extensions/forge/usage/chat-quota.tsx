// The chosen model's provider quota in the chat composer's footer row (`ComposerParts`, slot "footer"): the same
// balance/window mark the model provider list shows, beside the model and thinking pickers. Nothing shows when there
// is no model chosen or nothing to query (no "!" fallback here).

import { ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useMemo } from "react";
import { ProviderQuotaBadge } from "./quota-client.tsx";

/** What the conversation's choice is read for: its model (provider and model id). */
const CHOICE_READ = ["model"] as const;

/** A composer part of the footer slot: the chosen model's provider quota, from the session's conversation choice. */
export function ChatQuota({ where }: ComposerButtonProps) {
	const session = where.session;
	const conversation = where.conversation;
	const params = useMemo(
		() => (session === undefined || conversation === undefined ? undefined : { session, conversation }),
		[session, conversation],
	);
	const hold = useHeld(ConversationChoice, params, CHOICE_READ);
	const choice = hold.kind === "ready" ? hold.held.data.model : undefined;
	if (!choice) return null;
	return <ProviderQuotaBadge name={choice.model} provider={choice.provider} placement="composer" />;
}
