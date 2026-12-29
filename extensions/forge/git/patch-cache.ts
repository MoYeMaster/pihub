// Coalesces immutable patch reads without retaining failed requests or unbounded patch text.
export class PatchCache {
	private readonly pending = new Map<string, Promise<string>>();
	private readonly ready = new Map<string, string>();

	/** Returns the same pending read for concurrent callers, and reuses successful patches. */
	read(key: string, load: () => Promise<string>): Promise<string> {
		const cached = this.ready.get(key);
		if (cached !== undefined) {
			this.ready.delete(key);
			this.ready.set(key, cached);
			return Promise.resolve(cached);
		}
		const existing = this.pending.get(key);
		if (existing) return existing;
		const request = Promise.resolve().then(load).then((patch) => {
			this.ready.set(key, patch);
			if (this.ready.size > 12) this.ready.delete(this.ready.keys().next().value!);
			return patch;
		}).finally(() => this.pending.delete(key));
		this.pending.set(key, request);
		return request;
	}
}
