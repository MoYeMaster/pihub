export type Commit = { id: string; parents: string[]; title: string; author: string; date: string; refs: string };
export function lanes(commits: Commit[]) {
	let pending: string[] = [];
	return commits.map((commit) => {
		if (!pending.includes(commit.id)) pending.push(commit.id);
		const before = [...pending],
			column = before.indexOf(commit.id);
		pending.splice(column, 1, ...commit.parents.filter((id) => !pending.includes(id)));
		const edges = before
			.flatMap((id, i) =>
				(id === commit.id ? commit.parents : [id]).map((to) => ({
					from: i,
					to: pending.indexOf(to),
					branch: id === commit.id,
				})),
			)
			.filter((e) => e.to >= 0);
		return { commit, column, edges, count: Math.max(before.length, pending.length) };
	});
}
