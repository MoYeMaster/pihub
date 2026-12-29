// Parses file-manager drag data; the reference itself confers no read permission.
import { checkValue, obj, str } from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { Node } from "./canvas.ts";

const Reference = obj({ machine: MachineId, path: str({ min: 1, max: 32768 }) });

export function droppedReference(raw: string) {
	try {
		const value: unknown = JSON.parse(raw);
		return checkValue(Reference, value) === undefined ? (value as { machine: MachineId; path: string }) : undefined;
	} catch {
		return undefined;
	}
}

export function resourceKind(path: string): Node["kind"] {
	if (/\.(png|jpe?g|gif|webp|avif|bmp)$/i.test(path)) return "图片";
	if (/\.(mp4|webm|mov|ogv)$/i.test(path)) return "视频";
	if (/\.(mp3|wav|ogg|m4a|flac|aac)$/i.test(path)) return "音频";
	if (/\.(csv|tsv)$/i.test(path)) return "表格";
	if (/\.(obj|gltf|glb|stl)$/i.test(path)) return "3D";
	return "文档";
}
