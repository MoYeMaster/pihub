import { csharpPlugin } from "./plugin.ts";

/** A matching project type loads local projects instead of an enclosing solution. */
export type ProjectDetector = (files: readonly string[]) => boolean;

export const ProjectDetectors = csharpPlugin.registry<ProjectDetector, readonly ProjectDetector[]>(
	"project-detectors",
	{ version: 1 },
);
