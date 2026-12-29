// Formats quota reset countdowns for the hover card, with the 5h window kept to hours and minutes.

/** Formats the time left before a quota window resets; `now` is milliseconds since the epoch. */
export function quotaResetText(label: string, reset: string | undefined, now = Date.now()): string {
	const at = reset ? Date.parse(reset) : Number.NaN;
	const ms = Number.isFinite(at) ? at - now : undefined;
	if (ms === undefined) return "";
	if (ms <= 0) return "即将重置";
	if (ms < 3600000) return `${Math.max(1, Math.ceil(ms / 60000))}min后重置`;
	if (label === "5h") {
		const totalMinutes = Math.ceil(ms / 60000);
		return `${Math.floor(totalMinutes / 60)}h${totalMinutes % 60}min后重置`;
	}
	const weekly = label.startsWith("周");
	if (weekly) {
		const days = Math.floor(ms / 86400000);
		const hours = Math.floor((ms % 86400000) / 3600000);
		return `${days}d${hours}h后重置`;
	}
	return `${Math.floor(ms / 3600000)}h后重置`;
}
