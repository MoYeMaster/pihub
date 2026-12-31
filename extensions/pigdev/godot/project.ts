/** Both markers must be regular files in the same directory. */
export function isGodotCSharp(files: readonly string[]): boolean {
	return files.includes("project.godot") && files.some((name) => /^.+\.csproj$/i.test(name));
}
