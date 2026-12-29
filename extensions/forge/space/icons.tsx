// Distinct project-tree and tab icons for the task board and resource graph.
export function ResourceGraphIcon() {
	return (
		<svg
			aria-hidden="true"
			data-space-icon="graph"
			width="18"
			height="18"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.65"
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			<path d="M8.5 8.5h2.8a2.2 2.2 0 0 1 2.2 2.2v2.6a2.2 2.2 0 0 0 2.2 2.2h1.8m-9-7v7a2 2 0 0 1-2 2H4" />
			<rect x="2.75" y="3.75" width="6" height="5.5" rx="1.35" />
			<rect x="16.75" y="13.25" width="4.5" height="5.5" rx="1.25" />
			<circle cx="3.5" cy="17.5" r="1.25" />
		</svg>
	);
}

export function TaskBoardIcon() {
	return (
		<svg
			aria-hidden="true"
			data-space-icon="board"
			width="18"
			height="18"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.65"
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			<rect x="3" y="4.5" width="18" height="15" rx="2.25" />
			<path d="M9 5v14m6-14v14M5.75 8.5h.5m-.5 3.5h.5m5.5-3.5h.5m5.5 1 1 1 1.5-2" />
		</svg>
	);
}
