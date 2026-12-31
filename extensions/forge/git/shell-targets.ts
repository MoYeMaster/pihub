// Recognize literal file operands only. Never execute, expand or interpret a script to infer its outputs.
import { dependencyLock } from "./tracking.ts";

export function shellTargets(command: string): string[] {
	if (command.length > 16384 || /[\r\n`$]/.test(command)) return [];
	const tokens: string[] = [];
	const lexer = /\s+|'[^']*'|"[^"]*"|>>?|[^\s'"<>;&|()#]+/y;
	while (lexer.lastIndex < command.length) {
		const token = lexer.exec(command)?.[0];
		if (!token) return [];
		if (!token.trim()) continue;
		if (/^['"]/.test(token)) {
			if (lexer.lastIndex < command.length && !/[\s>]/.test(command[lexer.lastIndex]!)) return [];
			tokens.push(token.slice(1, -1));
		} else tokens.push(token);
	}
	const name = tokens.shift()?.toLowerCase();
	const args = tokens.filter((part) => part !== "--");
	let files: string[] = [];
	if (["echo", "printf", "cat", "write-output"].includes(name ?? "") && /^>>?$/.test(args.at(-2) ?? "")) files = args.slice(-1);
	else if (name === "sed" && args[0] === "-i" && /^s(.).+\1.*\1[gi0-9]*$/.test(args[1] ?? "")) files = args.slice(2);
	else if (name === "rm" || name === "touch") files = args[0] === "-f" ? args.slice(1) : args;
	else if (name === "cp" || name === "mv") {
		const operands = args[0] === "-f" ? args.slice(1) : args;
		if (operands.length === 2) files = name === "mv" ? operands : operands.slice(1);
	} else if (name === "set-content" || name === "add-content" || name === "remove-item" || name === "out-file") {
		const index = args.findIndex((arg) => /^-(literalpath|path|filepath)$/i.test(arg));
		files = args.slice(index + 1, index + 2);
	}
	if (files.length > 32 || files.some((file) => !file || /^[-~]|[*?<>\[\]{},]|[\\/]$/.test(file))) return [];
	return [...new Set(files.filter((file) => !dependencyLock(file)))];
}
