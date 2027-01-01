// The PigHub mark (`/v1/web`): the pixel π of pi's mark turned into a pig head (ears on top, snout in the P's top bar
// and eyes under the ears) in the PigHub pinks, drawn inline (crisp at any size).
// Written with `createElement`: `/v1/web` loads as plain modules (Node strips types but runs no JSX).

import { createElement } from "react";

/** The mark's cells: fill, width, height, x, y. One grid unit is one block of pi's 4 x 4 mark; the ears rise 0.25. */
const CELLS = [
	["#f9bcb9", 0.75, 0.25, 0.25, -0.25],
	["#f9bcb9", 0.75, 0.25, 2, -0.25],
	["#f7a29d", 3, 1, 0, 0],
	["#f7a29d", 1, 1, 2, 1],
	["#ff94c4", 1, 3, 0, 1],
	["#ff94c4", 1, 1, 1, 2],
	["#ffb7dc", 1, 2, 3, 2],
	["#1b1b1b", 0.25, 0.25, 0.25, 0.125],
	["#1b1b1b", 0.25, 0.25, 2.5, 0.125],
	["#fde0da", 1, 0.25, 1, 0.625],
	["#fde0da", 0.75, 0.5, 1.125, 0.5],
	["#b34a68", 0.1875, 0.25, 1.28125, 0.625],
	["#b34a68", 0.1875, 0.25, 1.53125, 0.625],
] as const;

/** The PigHub mark at `size` px; decorative (its control names it). */
export function PiMark({ size }: { readonly size: number }) {
	return createElement(
		"svg",
		{
			"aria-hidden": "true",
			height: size,
			shapeRendering: "crispEdges",
			viewBox: "0 -0.25 4 4.25",
			width: size,
			xmlns: "http://www.w3.org/2000/svg",
		},
		// Children as arguments, not a list: they need no keys.
		...CELLS.map(([fill, width, height, x, y]) => createElement("rect", { fill, height, width, x, y })),
	);
}
