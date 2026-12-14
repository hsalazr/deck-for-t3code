/**
 * One read-only `/ws` socket shared by everything that reads from T3 Code's
 * RPC server: the shell stream, scheduled tasks, context snapshots, usage
 * limits, updates and the Dictate key's shortcut lookup.
 *
 * Effect RPC multiplexes requests on one socket by request id, and T3's own
 * UI keeps every stream on a single socket. Its server runs each request in
 * a fiber of its own, keyed by (socket, request id), with no per-socket limit;
 * a second request with an id still in flight is ignored, so ids here count up
 * per socket and are never reused. Per request:
 * - `Chunk` frames are acked by `handleFrame` (the server waits for each ack
 *   before sending that request's next chunk, so a slow subscriber holds up
 *   only its own stream), and `Ping` is answered;
 * - `Exit` ends that request only: a stream T3 refuses or ends doesn't touch
 *   the others;
 * - `cancel()` sends `Interrupt`, which stops that request's fiber on the server.
 *
 * The socket opens on the first request and closes `idleMs` after the last
 * one ends. When it drops (or can't be opened), every request on it ends with
 * `kind: "closed"` (or `"unavailable"`) and each subscriber reconnects on its
 * own schedule by making its request again, which opens a new socket.
 *
 * Before a request joins the socket, the session checks it is still the right
 * one: a socket opened for another T3 home, or before a sign-out, is dropped
 * first (its other requests end and resubscribe).
 *
 * Only for the read-only "rpc" credential: the actions token keeps a socket
 * per command (see `dispatch` and `runScheduledTaskNow`).
 */
import { EventEmitter } from "node:events";

import type { CredentialKind, T3Location, TokenStore } from "./auth.ts";
import { closeQuietly, handleFrame, type RpcFrame } from "./rpc.ts";

/** What the session needs of an RpcAccess (tests pass a fake). */
export interface SocketSource {
	readonly kind?: CredentialKind;
	readonly location?: () => T3Location;
	readonly tokens?: Pick<TokenStore, "signedOut">;
	open(): Promise<WebSocket>;
}

/**
 * How a request ended:
 * - `exit`: T3 answered with an Exit frame (success or failure);
 * - `closed`: the socket dropped or never finished opening;
 * - `unavailable`: no socket could be opened (T3 not running, token refused…); `error` is what `RpcAccess.open()` threw.
 */
export type RpcEnd = { kind: "exit"; exit: RpcFrame["exit"] } | { kind: "closed"; error: Error } | { kind: "unavailable"; error: Error };

export interface StreamHandlers {
	/** One Chunk frame's values (already acked). */
	onChunk(values: unknown[]): void;
	/** Called once, unless the request was cancelled first. */
	onEnd(end: RpcEnd): void;
}

export interface RpcStream {
	/** Stops the request (Interrupt, if it was sent). No `onEnd` follows. */
	cancel(): void;
}

/** The socket gave up on opening after this long. */
export const OPEN_TIMEOUT_MS = 15_000;
/** The socket stays this long after its last request, so back-to-back calls share it. */
export const IDLE_MS = 5_000;
const CALL_TIMEOUT_MS = 15_000;

interface Entry {
	readonly conn: Connection;
	readonly id: string;
	readonly tag: string;
	readonly payload: unknown;
	readonly handlers: StreamHandlers;
	sent: boolean;
	ended: boolean;
}

interface Connection {
	ws?: WebSocket;
	home?: string;
	ready: boolean;
	closed: boolean;
	nextId: number;
	readonly entries: Map<string, Entry>;
	openTimer?: NodeJS.Timeout;
	idleTimer?: NodeJS.Timeout;
}

const unavailable = new WeakSet<object>();

/** The error is RpcAccess.open()'s: no socket could be opened at all. */
export const couldNotConnect = (error: unknown): boolean => typeof error === "object" && error !== null && unavailable.has(error);

export class RpcSession extends EventEmitter<{ log: [string] }> {
	readonly #source: SocketSource;
	readonly #idleMs: number;
	#conn: Connection | undefined;

	constructor(source: SocketSource, opts: { idleMs?: number } = {}) {
		super();
		if (source.kind === "operate") throw new Error("the actions token keeps its own socket per command; RpcSession is read-only");
		this.#source = source;
		this.#idleMs = opts.idleMs ?? IDLE_MS;
	}

	/** Starts a request whose chunks go to `handlers` until it ends or is cancelled. */
	stream(tag: string, payload: unknown, handlers: StreamHandlers): RpcStream {
		const conn = this.#connection();
		const entry: Entry = { conn, id: String(conn.nextId++), tag, payload, handlers, sent: false, ended: false };
		conn.entries.set(entry.id, entry);
		clearTimeout(conn.idleTimer);
		conn.idleTimer = undefined;
		if (conn.ready) this.#send(entry);
		return { cancel: () => this.#cancel(entry) };
	}

	/** One request; resolves with its Exit value. */
	call(tag: string, payload: unknown, opts: { timeoutMs?: number } = {}): Promise<unknown> {
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				handle.cancel();
				reject(new Error(`${tag} timed out`));
			}, opts.timeoutMs ?? CALL_TIMEOUT_MS);
			const handle = this.stream(tag, payload, {
				onChunk: () => undefined,
				onEnd: (end) => {
					clearTimeout(timer);
					if (end.kind === "exit") {
						if (end.exit?._tag === "Success") resolve(end.exit.value);
						else reject(new Error(`${tag} failed: ${JSON.stringify(end.exit?.cause ?? end.exit ?? null).slice(0, 200)}`));
					} else if (end.kind === "closed") reject(new Error(`${tag}: ${end.error.message}`));
					else reject(end.error);
				},
			});
		});
	}

	/** The current socket if it still fits (same T3 home, not signed out), else a new one. */
	#connection(): Connection {
		const current = this.#conn;
		if (current && !current.closed) {
			const why = this.#stale(current);
			if (!why) return current;
			this.#fail(current, { kind: "closed", error: new Error(why) });
		}
		const conn: Connection = { ready: false, closed: false, nextId: 1, entries: new Map() };
		this.#conn = conn;
		void this.#open(conn);
		return conn;
	}

	#stale(conn: Connection): string | undefined {
		if (this.#source.tokens?.signedOut) return "signed out";
		const home = this.#source.location?.().home;
		if (home !== conn.home) return "T3 home changed";
		return undefined;
	}

	async #open(conn: Connection): Promise<void> {
		conn.home = this.#source.location?.().home;
		let ws: WebSocket;
		try {
			ws = await this.#source.open();
		} catch (error) {
			const failure = error instanceof Error ? error : new Error(String(error));
			unavailable.add(failure);
			this.#fail(conn, { kind: "unavailable", error: failure });
			return;
		}
		if (conn.closed) {
			closeQuietly(ws);
			return;
		}
		conn.ws = ws;
		conn.openTimer = setTimeout(() => this.#fail(conn, { kind: "closed", error: new Error(`socket didn't open within ${OPEN_TIMEOUT_MS / 1000} s`) }), OPEN_TIMEOUT_MS);
		ws.onopen = () => {
			if (conn.closed) return;
			clearTimeout(conn.openTimer);
			conn.ready = true;
			for (const entry of [...conn.entries.values()]) this.#send(entry);
		};
		ws.onmessage = (event) => this.#frame(conn, event.data);
		ws.onerror = () => undefined; // onclose follows
		ws.onclose = (event) => this.#fail(conn, { kind: "closed", error: new Error(`socket closed (${event?.code})`) });
	}

	#send(entry: Entry): void {
		if (entry.ended || entry.sent) return;
		entry.sent = true;
		try {
			entry.conn.ws!.send(JSON.stringify({ _tag: "Request", id: entry.id, tag: entry.tag, payload: entry.payload, headers: [] }));
		} catch (error) {
			this.#fail(entry.conn, { kind: "closed", error: new Error(`send failed: ${(error as Error).message}`) });
		}
	}

	#frame(conn: Connection, data: unknown): void {
		if (conn.closed || !conn.ws) return;
		let frame: RpcFrame | null;
		try {
			frame = handleFrame(conn.ws, data);
		} catch {
			return; // the ack or pong couldn't be sent: the socket is closing, onclose follows
		}
		if (!frame) return;
		if (frame._tag === "Defect") {
			this.emit("log", `T3 Code reported a protocol error: ${JSON.stringify((frame as { defect?: unknown }).defect ?? null).slice(0, 200)}`);
			return;
		}
		const entry = typeof frame.requestId === "string" ? conn.entries.get(frame.requestId) : undefined;
		if (!entry) return;
		if (frame._tag === "Chunk") {
			this.#deliver(entry, () => entry.handlers.onChunk(Array.isArray(frame.values) ? frame.values : []));
		} else if (frame._tag === "Exit") {
			this.#end(entry);
			this.#deliver(entry, () => entry.handlers.onEnd({ kind: "exit", exit: frame.exit }));
		}
	}

	/** A subscriber's bug stays its own. */
	#deliver(entry: Entry, fn: () => void): void {
		try {
			fn();
		} catch (error) {
			this.emit("log", `${entry.tag}: handler failed: ${(error as Error)?.message ?? String(error)}`);
		}
	}

	#end(entry: Entry): void {
		entry.ended = true;
		entry.conn.entries.delete(entry.id);
		this.#idle(entry.conn);
	}

	#cancel(entry: Entry): void {
		if (entry.ended) return;
		const { conn } = entry;
		if (entry.sent && conn.ready && !conn.closed) {
			try {
				conn.ws!.send(JSON.stringify({ _tag: "Interrupt", requestId: entry.id }));
			} catch {
				// closing anyway
			}
		}
		this.#end(entry);
	}

	#idle(conn: Connection): void {
		if (conn.closed || conn.entries.size > 0) return;
		clearTimeout(conn.idleTimer);
		if (this.#idleMs <= 0) return this.#close(conn);
		conn.idleTimer = setTimeout(() => {
			if (conn.entries.size === 0) this.#close(conn);
		}, this.#idleMs);
	}

	/** Nothing left on it: close quietly. */
	#close(conn: Connection): void {
		if (conn.closed) return;
		conn.closed = true;
		if (this.#conn === conn) this.#conn = undefined;
		clearTimeout(conn.openTimer);
		clearTimeout(conn.idleTimer);
		closeQuietly(conn.ws);
	}

	/** The socket is gone: every request on it ends, each subscriber decides when to come back. */
	#fail(conn: Connection, end: RpcEnd): void {
		if (conn.closed) return;
		const entries = [...conn.entries.values()];
		conn.entries.clear();
		this.#close(conn);
		for (const entry of entries) {
			entry.ended = true;
			this.#deliver(entry, () => entry.handlers.onEnd(end));
		}
	}
}
