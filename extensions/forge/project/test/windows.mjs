// Test process only. On Windows Pi's fixtures need directory links without Developer Mode.
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";

if (process.platform === "win32") {
	const link = fs.symlink;
	fs.symlink = async (src, dst, type) => {
		try {
			return await link(src, dst, type);
		} catch (error) {
			if (error.code !== "EPERM" || !(await fs.stat(src)).isDirectory()) throw error;
			return link(src, dst, "junction");
		}
	};
	syncBuiltinESMExports();
}
