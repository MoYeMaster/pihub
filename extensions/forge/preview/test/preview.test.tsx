// Real browser XML decoding, plugin registration and mesh loaders, without an external document service.
// roam-test: server ../../extensions/test/forge-editor.node.ts
import assert from "node:assert/strict";
import { it } from "node:test";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { useRegistry } from "@earendil-works/pi-roam/v1/web";
import { FileViewers, type ViewedFile } from "@earendil-works/pi-roam/v1/web/files";
import { strToU8, zipSync } from "fflate";
import { useState } from "react";
import { parseModel } from "../model.tsx";
import { Office, readOffice } from "../office.tsx";

const builtIns = ["preferences", "transcript", "mentions", "files", "translations"] as const;

function archive(entries: Record<string, string>) {
	return zipSync(Object.fromEntries(Object.entries(entries).map(([path, value]) => [path, strToU8(value)])));
}

function Registered({ file }: { file: ViewedFile }) {
	const viewers = useRegistry(FileViewers);
	const [error, setError] = useState<string>();
	const extension = file.name.split(".").at(-1)?.toLowerCase() ?? "";
	const Viewer = Array.from(viewers?.values() ?? []).find(({ value }) => value.extensions.includes(extension))?.value
		.component;
	return (
		Viewer && (
			<>
				<Viewer file={file} onStatus={(status) => setError(status.kind === "failed" ? status.text : undefined)} />
				{error && <output>{error}</output>}
			</>
		)
	);
}

it("rejects oversized previews without requesting a download", async () => {
	const page = await componentPage({ builtIns });
	let requests = 0;
	page.render(
		<Registered
			file={{
				name: "huge.glb",
				path: "/huge.glb",
				size: 25 * 1024 * 1024,
				url: async () => {
					requests++;
					return "";
				},
				page: async () => "",
				text: async () => undefined,
			}}
		/>,
	);
	await page.screen.findByText(/24 MiB/);
	assert.equal(requests, 0);
});

it("opens Word via the registered viewer without interpreting document markup", async () => {
	const page = await componentPage({ builtIns });
	const data = archive({
		"word/document.xml":
			'<w:document xmlns:w="word"><w:body><w:p><w:r><w:t>&lt;script&gt;正文</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:t>表格</w:t></w:p></w:tc></w:tr></w:tbl></w:body></w:document>',
	});
	const url = URL.createObjectURL(new Blob([data.slice()]));
	try {
		page.render(
			<Registered
				file={{
					name: "a.DOCX",
					path: "/a.DOCX",
					size: data.length,
					url: async () => url,
					page: async () => "",
					text: async () => undefined,
				}}
			/>,
		);
		await page.screen.findByText("<script>正文");
		assert.equal(page.screen.getByText("表格").tagName, "TD");
	} finally {
		URL.revokeObjectURL(url);
	}
});

it("follows workbook relationships, sparse column references, shared strings and cached formula results", async () => {
	const page = await componentPage({ builtIns });
	const content = readOffice(
		archive({
			"xl/workbook.xml": '<workbook xmlns:r="rel"><sheets><sheet name="销售" r:id="s"/></sheets></workbook>',
			"xl/_rels/workbook.xml.rels":
				'<Relationships><Relationship Id="s" Target="worksheets/sheet4.xml"/></Relationships>',
			"xl/sharedStrings.xml": "<sst><si><t>合计</t></si></sst>",
			"xl/worksheets/sheet4.xml":
				'<worksheet><row r="8"><c r="A8" t="s"><v>0</v></c><c r="C8"><f>7+3</f><v>10</v></c></row></worksheet>',
		}),
		"xlsx",
	);
	page.render(<Office content={content} />);
	const row = (await page.screen.findByText("合计")).closest("tr");
	assert.deepEqual(
		Array.from(row?.cells ?? [], (cell) => cell.textContent),
		["8", "合计", "", "10"],
	);
});

it("orders slides by presentation and rejects DTDs", async () => {
	await componentPage({ builtIns });
	const content = readOffice(
		archive({
			"ppt/presentation.xml":
				'<presentation xmlns:r="rel"><sldId id="20" r:id="b"/><sldId id="21" r:id="a"/></presentation>',
			"ppt/_rels/presentation.xml.rels":
				'<Relationships><Relationship Id="a" Target="slides/slide1.xml"/><Relationship Id="b" Target="slides/slide2.xml"/></Relationships>',
			"ppt/slides/slide1.xml": "<p><t>Last</t></p>",
			"ppt/slides/slide2.xml": "<p><t>First</t></p>",
		}),
		"pptx",
	);
	assert.deepEqual(content.pages[0].blocks, [{ kind: "paragraph", text: "First" }]);
	assert.throws(() => readOffice(archive({ "word/document.xml": "<!DOCTYPE test><test/>" }), "docx"));
});

it("parses OBJ geometry and refuses external glTF buffers", async () => {
	await componentPage({ builtIns });
	const bytes = new TextEncoder().encode("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n").buffer;
	assert.equal((await parseModel({ bytes, extension: "obj" })).children.length, 1);
	const gltf = {
		asset: { version: "2.0" },
		buffers: [{ uri: "other.bin", byteLength: 36 }],
		bufferViews: [{ buffer: 0, byteLength: 36 }],
		accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] }],
		meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
		nodes: [{ mesh: 0 }],
		scenes: [{ nodes: [0] }],
	};
	await assert.rejects(
		parseModel({ bytes: new TextEncoder().encode(JSON.stringify(gltf)).buffer, extension: "gltf" }),
		/内嵌资源/,
	);
});
