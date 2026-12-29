// Renders a line-based Markdown checklist without storing a separate resource.
import { Markdown } from "@earendil-works/elanor-markdown/react";

export function Checklist({ body, toggle }: { body: string; toggle?: (body: string) => void }) {
	const lines = body.split("\n");
	return (
		<ul>
			{lines.map((line, index) => {
				const item = /^- \[([ xX])\] (.*)$/.exec(line);
				if (!line.trim()) return null;
				return (
					// biome-ignore lint/suspicious/noArrayIndexKey: a controlled checkbox refers to a source line.
					<li key={index}>
						{item ? (
							<label>
								<input
									type="checkbox"
									checked={item[1] !== " "}
									disabled={!toggle}
									onChange={(e) => {
										lines[index] = `- [${e.target.checked ? "x" : " "}] ${item[2]}`;
										toggle?.(lines.join("\n"));
									}}
								/>{" "}
								{item[2]}
							</label>
						) : (
							<Markdown text={line} />
						)}
					</li>
				);
			})}
		</ul>
	);
}
