export function csvRows(text: string) {
	const rows: string[][] = [];
	let row: string[] = [],
		cell = "",
		quote = false;
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (c === '"') {
			if (quote && text[i + 1] === '"') {
				cell += '"';
				i++;
			} else quote = !quote;
		} else if (c === "," && !quote) {
			row.push(cell);
			cell = "";
		} else if (c === "\n" && !quote) {
			row.push(cell.replace(/\r$/, ""));
			rows.push(row);
			row = [];
			cell = "";
			if (rows.length === 1000) return rows;
		} else cell += c;
	}
	if (cell || row.length) {
		row.push(cell);
		rows.push(row);
	}
	return rows;
}
