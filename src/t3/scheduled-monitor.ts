/**
 * Live view of T3 Code's scheduled tasks, for Scheduled keys.
 *
 * Subscribes to `scheduledTasks.subscribe`, the stream behind T3's
 * Settings → Scheduled tasks list (read scope, so the plugin's read-only
 * "rpc" credential is enough). T3 sends the whole list at once, and again
 * whenever any task changes, so there is no polling. The stream (on the
 * shared read-only socket, see `rpc-session.ts`) is open only while a
 * Scheduled key is on a deck, and while it is down nothing it reported is
 * kept: a key never shows a stale countdown.
 *
 * "Run now" is a separate call (`scheduledTasks.runNow`); it needs the
 * orchestration:operate scope, so it goes through the actions credential.
 */
import { EventEmitter } from "node:events";

import { LOADING, parseTaskList, type ScheduledSnapshot } from "../scheduled.ts";
import type { RpcAccess } from "./rpc.ts";
import type { RpcSession, RpcStream } from "./rpc-session.ts";
import { rpcOnce } from "./usage-monitor.ts";

const RECONNECT_MIN_MS = 2_000;
const RECONNECT_MAX_MS = 30_000;
/** A subscription that sent no list by then is given up on. */
const FIRST_CHUNK_TIMEOUT_MS = 20_000;
/** T3 answers once the run has been handed to its thread, which can take a moment. */
const RUN_NOW_TIMEOUT_MS = 30_000;

export class ScheduledMonitor extends EventEmitter<{ change: [ScheduledSnapshot]; log: [string] }> {
	readonly #rpc: RpcSession;
	/** The subscription, from the moment it is asked for (the socket may still be opening). */
	#stream: RpcStream | undefined;
	#running = false;
	/** Only subscribe while a Scheduled key is on a deck. */
	#wanted = false;
	/** Bumped by every connect, restart and stop; stale callbacks check it and bow out. */
	#generation = 0;
	#retryMs = RECONNECT_MIN_MS;
	#timer: NodeJS.Timeout | undefined;
	/** Gives up on a subscription that sends nothing. */
	#firstChunk: NodeJS.Timeout | undefined;

	snapshot: ScheduledSnapshot = LOADING;

	constructor(rpc: RpcSession) {
		super();
		this.#rpc = rpc;
	}

	setWanted(wanted: boolean): void {
		if (wanted === this.#wanted) return;
		this.#wanted = wanted;
		this.#sync();
	}

	start(): void {
		if (this.#running) return;
		this.#running = true;
		this.#sync();
	}

	stop(): void {
		this.#running = false;
		this.#sync();
	}

	/** Subscribe again now (the T3 location changed, or the plugin signed in again). */
	restart(): void {
		if (!this.#running || !this.#wanted) return;
		this.#teardown();
		// The list belonged to the old subscription (maybe another T3 home): nothing of it stays while the new one answers.
		this.#set(LOADING);
		this.#retryMs = RECONNECT_MIN_MS;
		this.#connect();
	}

	/** T3 is reachable again: if the stream is down and waiting to retry, retry now with a fresh backoff. */
	kick(): void {
		if (!this.#running || !this.#wanted || this.#stream) return;
		this.#retryMs = RECONNECT_MIN_MS;
		this.#connect();
	}

	#sync(): void {
		if (this.#running && this.#wanted) {
			if (!this.#stream && !this.#timer) this.#connect();
			return;
		}
		this.#teardown();
		this.#set(LOADING);
	}

	/** Ends the subscription and cancels a pending retry. */
	#teardown(): void {
		this.#generation++;
		clearTimeout(this.#timer);
		this.#timer = undefined;
		clearTimeout(this.#firstChunk);
		const stream = this.#stream;
		this.#stream = undefined;
		stream?.cancel();
	}

	#set(next: ScheduledSnapshot): void {
		if (next.state === this.snapshot.state && next.tasks.length === 0 && this.snapshot.tasks.length === 0) return;
		this.snapshot = next;
		this.emit("change", next);
	}

	#connect(): void {
		if (!this.#running || !this.#wanted) return;
		const generation = ++this.#generation;
		clearTimeout(this.#timer);
		this.#timer = undefined;
		clearTimeout(this.#firstChunk);
		const firstChunk = (this.#firstChunk = setTimeout(() => {
			if (generation !== this.#generation) return;
			this.emit("log", "scheduled tasks stream: no list after 20 s, reconnecting");
			const stream = this.#stream;
			this.#stream = undefined;
			stream?.cancel();
			this.#down();
		}, FIRST_CHUNK_TIMEOUT_MS));
		this.#stream = this.#rpc.stream("scheduledTasks.subscribe", {}, {
			onChunk: (values) => {
				if (generation !== this.#generation) return;
				// Each item is the whole list; the last good one is the truth.
				let tasks = null;
				for (const item of values) tasks = parseTaskList(item) ?? tasks;
				if (!tasks) {
					this.emit("log", "scheduled tasks stream: skipped an item that wasn't a task list");
					return;
				}
				clearTimeout(firstChunk);
				this.#retryMs = RECONNECT_MIN_MS;
				this.snapshot = { state: "live", tasks };
				this.emit("change", this.snapshot);
			},
			onEnd: (end) => {
				clearTimeout(firstChunk);
				if (generation !== this.#generation) return; // replaced by restart() or stop()
				this.#stream = undefined;
				if (end.kind === "exit") this.emit("log", `scheduled tasks stream ended: ${JSON.stringify(end.exit ?? null).slice(0, 200)}`);
				else if (end.kind === "unavailable") this.emit("log", `scheduled tasks stream: ${end.error.message}`);
				this.#down();
			},
		});
	}

	/** The stream is gone: forget the tasks and retry with backoff. */
	#down(): void {
		this.#set({ state: "down", tasks: [] });
		if (!this.#running || !this.#wanted) return;
		clearTimeout(this.#timer);
		this.#timer = setTimeout(() => {
			this.#timer = undefined;
			this.#connect();
		}, this.#retryMs);
		this.#retryMs = Math.min(RECONNECT_MAX_MS, this.#retryMs * 2);
	}
}

/**
 * Runs a task now, the way T3's own "Run now" does. Needs an "operate"
 * RpcAccess (it refuses before any socket or token while actions are off).
 * T3 refuses webhook tasks; the caller checks first.
 */
export async function runScheduledTaskNow(access: RpcAccess, id: string): Promise<void> {
	await rpcOnce(await access.open(), "scheduledTasks.runNow", { id }, RUN_NOW_TIMEOUT_MS);
}
