// Local, static mesh preview. Render only on resize and interaction, and release GPU resources on tab close.
import type { FileViewerProps } from "@earendil-works/pi-roam/v1/web/files";
import { useEffect, useRef } from "react";
import {
	Box3,
	DirectionalLight,
	DoubleSide,
	HemisphereLight,
	Line,
	LoadingManager,
	Mesh,
	MeshStandardMaterial,
	type Object3D,
	PerspectiveCamera,
	Points,
	Scene,
	Texture,
	Vector3,
	WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import styles from "./preview.module.css";

type ModelData = { bytes: ArrayBuffer; extension: string };

// Validate allocation counts before Three builds typed arrays. A tiny JSON header can describe a huge mesh.
function checkGltf(bytes: ArrayBuffer) {
	const view = new DataView(bytes);
	const binary = view.getUint32(0, true) === 0x46546c67;
	const header = binary ? new Uint8Array(bytes, 20, view.getUint32(12, true)) : new Uint8Array(bytes);
	const doc: unknown = JSON.parse(new TextDecoder().decode(header));
	if (!doc || typeof doc !== "object") throw Error();
	let budget = 96 * 1024 * 1024;
	if ("bufferViews" in doc) {
		if (!Array.isArray(doc.bufferViews)) throw Error();
		for (const item of doc.bufferViews) {
			if (!Number.isSafeInteger(item.byteLength) || item.byteLength < 0) throw Error();
			budget -= item.byteLength;
		}
	}
	if ("accessors" in doc) {
		if (!Array.isArray(doc.accessors)) throw Error();
		for (const item of doc.accessors) {
			if (!Number.isSafeInteger(item.count) || item.count < 0) throw Error();
			if (item.bufferView === undefined || item.sparse) budget -= item.count * 64;
		}
	}
	if (budget < 0) throw Error();
}

export async function parseModel({ bytes, extension }: ModelData): Promise<Object3D> {
	if (extension === "obj") return new OBJLoader().parse(new TextDecoder().decode(bytes));
	if (extension === "stl") {
		// The binary loader allocates from the face count in the header, even for malformed files.
		if (
			bytes.byteLength < 84 ||
			(84 + new DataView(bytes).getUint32(80, true) * 50 !== bytes.byteLength &&
				!Array.from({ length: 5 }, (_, i) => new TextDecoder().decode(bytes.slice(i, i + 5))).includes("solid"))
		)
			throw Error();
		const geometry = new STLLoader().parse(bytes);
		return new Mesh(geometry, new MeshStandardMaterial({ color: 0x95b9dc, side: DoubleSide }));
	}
	checkGltf(bytes);
	const manager = new LoadingManager();
	manager.setURLModifier((url) => {
		if (/^(data:|blob:)/i.test(url)) return url;
		throw Error("仅支持内嵌资源");
	});
	return (await new GLTFLoader(manager).parseAsync(bytes, "")).scene;
}

function dispose(root: Object3D) {
	const textures = new Set<Texture>();
	root.traverse((node) => {
		if (!(node instanceof Mesh || node instanceof Line || node instanceof Points)) return;
		node.geometry.dispose();
		for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
			for (const value of Object.values(material)) if (value instanceof Texture) textures.add(value);
			material.dispose();
		}
	});
	for (const texture of textures) {
		texture.dispose();
		if (texture.image instanceof ImageBitmap) texture.image.close();
	}
}

export function Model({ model, onStatus }: { model: ModelData; onStatus: FileViewerProps["onStatus"] }) {
	const canvas = useRef<HTMLCanvasElement>(null);
	const controls = useRef<OrbitControls | null>(null);
	useEffect(() => {
		const element = canvas.current;
		if (!element) return;
		let closed = false;
		let renderer: WebGLRenderer | undefined;
		let observer: ResizeObserver | undefined;
		let object: Object3D | undefined;
		void parseModel(model)
			.then((root) => {
				if (closed) return dispose(root);
				object = root;
				const scene = new Scene();
				const box = new Box3().setFromObject(root);
				const diameter = box.getSize(new Vector3()).length();
				if (!Number.isFinite(diameter) || diameter <= 0) throw Error();
				root.position.sub(box.getCenter(new Vector3()));
				scene.scale.setScalar(2 / diameter);
				const light = new DirectionalLight(0xffffff, 2.5);
				light.position.set(3, 5, 4);
				scene.add(root, light, new HemisphereLight(0xffffff, 0x9199aa, 2));
				const camera = new PerspectiveCamera(42, 1, 0.01, 200);
				camera.position.set(1.8, 1.2, 2.3);
				const view = new WebGLRenderer({ canvas: element, antialias: true, alpha: true });
				renderer = view;
				view.setPixelRatio(Math.min(window.devicePixelRatio, 2));
				const orbit = new OrbitControls(camera, element);
				controls.current = orbit;
				orbit.minDistance = 0.1;
				orbit.maxDistance = 60;
				const render = () => view.render(scene, camera);
				orbit.addEventListener("change", render);
				const resize = () => {
					const { clientWidth: width, clientHeight: height } = element;
					if (!width || !height) return;
					camera.aspect = width / height;
					camera.zoom = Math.min(1, camera.aspect);
					camera.updateProjectionMatrix();
					view.setSize(width, height, false);
					render();
				};
				resize();
				observer = new ResizeObserver(resize);
				observer.observe(element);
			})
			.catch(() => {
				if (!closed) onStatus({ kind: "failed", text: "无法显示模型，请检查文件、内嵌资源和 WebGL 2 支持。" });
			});
		return () => {
			closed = true;
			observer?.disconnect();
			controls.current?.dispose();
			controls.current = null;
			if (object) dispose(object);
			renderer?.dispose();
		};
	}, [model, onStatus]);
	return (
		<div className={styles.model}>
			<canvas aria-label="3D 模型" ref={canvas} />
			<header>
				<span>拖动旋转 · 滚轮缩放 · 右键平移</span>
				<button type="button" onClick={() => controls.current?.reset()}>
					重置视角
				</button>
			</header>
		</div>
	);
}
