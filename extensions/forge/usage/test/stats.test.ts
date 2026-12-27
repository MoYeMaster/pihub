// The compatibility reader combines model samples with the ledger and invalidates unchanged-worker caching on append.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { it } from "node:test";
import { scanUsage } from "../stats.ts";

it("does not duplicate old records when a worker appends, and omits the session after archive", (t) => {
	const dir = mkdtempSync(join(tmpdir(), "forge-usage-stats-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const session = join(dir, "workers", "session");
	mkdirSync(join(dir, "server"));
	mkdirSync(session, { recursive: true });
	using server = new DatabaseSync(join(dir, "server", "store.sqlite"));
	server.exec(`create table "pi.things.store:pi.things.workspaces" (workspace text, kind text, name text, parent text, archived int, madeAt int);
		insert into "pi.things.store:pi.things.workspaces" values ('root', 'pi.things.pi', 'Pi', null, 0, 1),
		('project', 'pi.coding.project', 'Project', 'root', 0, 2), ('session', 'pi.sessions.session', 'Session', 'project', 0, 3);`);
	using worker = new DatabaseSync(join(session, "store.sqlite"));
	worker.exec(`pragma journal_mode=wal;
		create table "pi.harness.durable:entries" (id integer primary key, record text);
		create table chord_documents (id text, namespace text, kind text, retired_at int);
		create table chord_revisions (document_id text, kind text, seq int, content text);
		insert into chord_documents values ('usage', 'main', 'pi.usage', null);
		insert into chord_revisions values ('usage', 'base', 1, '{"models":{"fake/one":{"input":7}},"tools":{"read":{"output":2}}}');`);
	const append = worker.prepare('insert into "pi.harness.durable:entries" values (?, ?)');
	for (const id of [1, 2]) {
		append.run(
			id,
			JSON.stringify({
				model: [
					{
						role: "assistant",
						provider: "fake",
						model: "one",
						timestamp: id,
						responseId: `r${id}`,
						usage: { input: 7 },
					},
				],
			}),
		);
		const result = scanUsage(dir);
		assert.equal(result.more, false);
		assert.equal(result.timings.sessionsRead, 1);
		assert.deepEqual(
			result.sessions.map(({ place, samples, ledger }) => ({
				place,
				ids: samples.map((s) => s.id),
				ledger: ledger.map(({ model, totalTokens }) => [model, totalTokens]),
			})),
			[
				{
					place: "project",
					ids: id === 1 ? ["r1"] : ["r1", "r2"],
					ledger: [
						["one", 7],
						["read", 2],
					],
				},
			],
		);
		assert.equal(scanUsage(dir).timings.sessionsCached, 1);
	}
	server.exec("update \"pi.things.store:pi.things.workspaces\" set archived = 1 where workspace = 'session'");
	assert.deepEqual(scanUsage(dir).sessions, []);
});
