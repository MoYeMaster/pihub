// A bounded OOXML content reader. Only text and embedded raster images reach the page, never markup or external links.
import { type Unzipped, unzipSync } from "fflate";
import { useEffect, useState } from "react";
import styles from "./preview.module.css";

type Block = { kind: "paragraph"; text: string } | { kind: "table"; rows: string[][] } | { kind: "image"; image: Blob };
type Page = { name: string; blocks: Block[] };
export type OfficeContent = { pages: Page[]; clipped: boolean };

function elements(root: Document | Element, tag: string) {
	return Array.from(root.getElementsByTagNameNS("*", tag));
}

function attr(node: Element, key: string) {
	return Array.from(node.attributes).find((a) => a.localName === key && a.namespaceURI)?.value;
}

function xml(files: Unzipped, path: string) {
	const data = files[path];
	if (!data || data.length > 8 * 1024 * 1024) throw Error();
	const source = new TextDecoder("utf-8", { fatal: true }).decode(data);
	if (source.includes("<!DOCTYPE")) throw Error();
	const doc = new DOMParser().parseFromString(source, "application/xml");
	if (doc.querySelector("parsererror") || doc.getElementsByTagName("*").length > 160000) throw Error();
	return doc;
}

// Resolve package-relative relationship IDs, not filenames guessed from the tab/slide number.
function relationships(files: Unzipped, path: string) {
	const parts = path.split("/");
	const name = parts.pop();
	const rels = `${parts.join("/")}/_rels/${name}.rels`;
	const paths = new Map<string, string>();
	if (files[rels]) {
		for (const rel of elements(xml(files, rels), "Relationship")) {
			if (rel.getAttribute("TargetMode") === "External") continue;
			const target = rel.getAttribute("Target");
			const id = rel.getAttribute("Id");
			if (!target || !id || /[:\\]/.test(target)) continue;
			const resolved = new URL(target, `https://package.invalid/${path}`);
			if (resolved.origin === "https://package.invalid")
				paths.set(id, decodeURIComponent(resolved.pathname.slice(1)));
		}
	}
	return paths;
}

function text(node: Element) {
	return elements(node, "t")
		.map((run) => run.textContent)
		.join("");
}

function sheet(doc: Document, strings: string[], content: OfficeContent): Block {
	const rows: string[][] = [];
	const source = elements(doc, "row");
	if (source.length > 300) content.clipped = true;
	for (const row of source.slice(0, 300)) {
		const values = [row.getAttribute("r") ?? String(rows.length + 1)];
		for (const cell of elements(row, "c")) {
			let column = 0;
			for (const char of cell.getAttribute("r")?.match(/^[A-Z]+/)?.[0] ?? "")
				column = column * 26 + char.charCodeAt(0) - 64;
			if (!column) column = values.length;
			if (column > 52) {
				content.clipped = true;
				continue;
			}
			const raw = elements(cell, "v")[0]?.textContent;
			const type = cell.getAttribute("t");
			const formula = elements(cell, "f")[0]?.textContent;
			const value =
				type === "s"
					? (strings[Number(raw)] ?? "")
					: type === "inlineStr"
						? text(cell)
						: type === "b"
							? raw === "1"
								? "TRUE"
								: "FALSE"
							: (raw ?? (formula ? `=${formula}` : ""));
			if (value.length > 512) content.clipped = true;
			values[column] = value.length > 512 ? `${value.slice(0, 512)}…` : value;
		}
		rows.push(values);
	}
	const width = rows.reduce((max, row) => Math.max(row.length, max), 1);
	rows.unshift(
		Array.from({ length: width }, (_, i) =>
			i === 0 ? "" : (i > 26 ? "A" : "") + String.fromCharCode(65 + ((i - 1) % 26)),
		),
	);
	for (const row of rows) row.length = width;
	return { kind: "table", rows };
}

function documentBlocks(
	files: Unzipped,
	path: string,
	doc: Document,
	content: OfficeContent,
	images: Map<string, Blob>,
) {
	const rels = relationships(files, path);
	const blocks: Block[] = [];
	let cells = 0;
	let imageBytes = 0;
	for (const node of doc.getElementsByTagName("*")) {
		if (blocks.length >= 3000) {
			content.clipped = true;
			break;
		}
		if (node.localName === "tbl") {
			if (node.parentElement?.closest("*|tbl")) continue;
			const rows: string[][] = [];
			for (const row of elements(node, "tr")) {
				const columns = elements(row, "tc");
				cells += columns.length + 1;
				if (cells > 12000) {
					content.clipped = true;
					break;
				}
				rows.push(columns.map(text));
			}
			blocks.push({ kind: "table", rows });
		} else if (node.localName === "p" && !node.parentElement?.closest("*|tbl")) {
			const value = text(node);
			if (value) blocks.push({ kind: "paragraph", text: value });
		} else if (node.localName === "blip") {
			const target = rels.get(attr(node, "embed") ?? "");
			const data = target && files[target];
			if (target && data && /\.(png|jpe?g)$/i.test(target)) {
				imageBytes += data.length;
				if (imageBytes > 16 * 1024 * 1024) {
					content.clipped = true;
					continue;
				}
				let image = images.get(target);
				if (!image) {
					image = new Blob([data.slice()], { type: /png$/i.test(target) ? "image/png" : "image/jpeg" });
					images.set(target, image);
				}
				blocks.push({ kind: "image", image });
			}
		}
	}
	return blocks;
}

export function readOffice(data: Uint8Array, extension: string): OfficeContent {
	const root =
		extension === "docx" ? "word/document.xml" : extension === "xlsx" ? "xl/workbook.xml" : "ppt/presentation.xml";
	const folder = root.slice(0, root.indexOf("/") + 1);
	let budget = 32 * 1024 * 1024;
	let entries = 0;
	const files = unzipSync(data, {
		filter: (entry) => {
			if (++entries > 4096) throw Error();
			if (!entry.name.startsWith(folder) || !/\.(xml|rels|png|jpe?g)$/i.test(entry.name)) return false;
			if (entry.originalSize < 0 || entry.size < 0) throw Error();
			budget -= Math.max(entry.size, entry.originalSize);
			if (budget < 0) throw Error();
			return true;
		},
	});
	const doc = xml(files, root);
	const images = new Map<string, Blob>();
	const content: OfficeContent = { pages: [], clipped: false };
	if (extension === "docx") {
		content.pages.push({ name: "Word", blocks: documentBlocks(files, root, doc, content, images) });
	} else {
		const workbook = extension === "xlsx";
		const strings =
			workbook && files["xl/sharedStrings.xml"] ? elements(xml(files, "xl/sharedStrings.xml"), "si").map(text) : [];
		const rels = relationships(files, root);
		const items = elements(doc, workbook ? "sheet" : "sldId");
		if (items.length > 100) content.clipped = true;
		const seen = new Set<string>();
		for (const item of items.slice(0, 100)) {
			const path = rels.get(attr(item, "id") ?? "");
			if (!path || seen.has(path) || !files[path]) {
				content.clipped = true;
				continue;
			}
			seen.add(path);
			const page = xml(files, path);
			const name = item.getAttribute("name") ?? `幻灯片 ${content.pages.length + 1}`;
			const blocks = workbook ? [sheet(page, strings, content)] : documentBlocks(files, path, page, content, images);
			content.pages.push({ name, blocks });
		}
	}
	if (!content.pages.length) throw Error();
	return content;
}

function Picture({ image }: { image: Blob }) {
	const [src, set] = useState<string>();
	useEffect(() => {
		const url = URL.createObjectURL(image);
		set(url);
		return () => URL.revokeObjectURL(url);
	}, [image]);
	return <img alt="文档插图" loading="lazy" src={src} />;
}

export function Office({ content }: { content: OfficeContent }) {
	const [index, select] = useState(0);
	const page = content.pages[index] ?? content.pages[0];
	return (
		<div className={styles.document}>
			<header>
				<select aria-label="工作表或幻灯片" value={index} onChange={(e) => select(Number(e.target.value))}>
					{content.pages.map((item, i) => (
						<option key={item.name} value={i}>
							{item.name}
						</option>
					))}
				</select>
				<span>只读 · 内容预览{content.clipped && " · 仅显示部分内容"}</span>
			</header>
			<article key={page.name}>
				{!page.blocks.length && <p>没有可显示的文字或图片。</p>}
				{page.blocks.map((block, i) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: A read-only page has fixed block positions.
					<ContentBlock key={i} block={block} />
				))}
			</article>
		</div>
	);
}

function ContentBlock({ block }: { block: Block }) {
	switch (block.kind) {
		case "paragraph":
			return <p>{block.text}</p>;
		case "image":
			return <Picture image={block.image} />;
		case "table":
			return (
				<table>
					<tbody>
						{block.rows.map((row, r) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: Row and column coordinates are immutable.
							<tr key={r}>
								{Array.from(row, (value, c) => (
									// biome-ignore lint/suspicious/noArrayIndexKey: Empty cells also keep their column coordinates.
									<td key={c}>{value}</td>
								))}
							</tr>
						))}
					</tbody>
				</table>
			);
	}
}
