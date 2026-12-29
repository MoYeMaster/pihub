// Resource graph camera and rectangle selection do not depend on a browser.
import assert from "node:assert/strict";
import { it } from "node:test";
import { bounds, fit, overlaps, rectangle, toWorld, zoomAt } from "../graph-geometry.ts";

it("keeps the same graph point under the cursor while zooming", () => {
	const camera = { x: -40, y: 125, zoom: 0.5 };
	const cursor = { x: 100, y: 80 };
	assert.deepEqual(toWorld(cursor, zoomAt(camera, cursor, 2)), toWorld(cursor, camera));
});

it("fits all resources and supports marquee selection in either drag direction", () => {
	const boxes = [
		{ x: -100, y: 50, w: 200, h: 100 },
		{ x: 240, y: 140, w: 220, h: 160 },
	];
	const full = bounds(boxes);
	assert.deepEqual(full, { x: -100, y: 50, w: 560, h: 250 });
	assert.deepEqual(fit(full, 656, 346), { x: 148, y: -2, zoom: 1 });
	const selection = rectangle({ x: 90, y: 130 }, { x: 10, y: 70 });
	assert.deepEqual(
		boxes.filter((box) => overlaps(selection, box)),
		[boxes[0]],
	);
});
