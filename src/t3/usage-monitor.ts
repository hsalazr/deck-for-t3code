/**
 * Reads provider usage limits from T3 Code.
 *
 * Usage limits aren't on the MCP endpoint; T3's UI gets them from the
 * `server.getConfig` RPC on the `/ws` socket (Effect RPC, JSON frames).
 * Each refresh is a request on the plugin's shared read-only socket (see
 * `rpc-session.ts`), opened with a one-time ticket from
 * POST /api/auth/websocket-ticket when it isn't open already. T3 itself only
 * re-probes usage every few minutes, so this polls every 5 minutes, and backs off further while T3's
 * `checkedAt` doesn't move. Pressing a Usage key refreshes at once.
 *
 * Hub accounts (CLIProxyAPI) are not in `server.getConfig`; T3 sends them only
 * as `usageLimitSourcesUpdated` events on `subscribeServerConfig` when asked
 * with `usageLimitSources: true`. Each refresh therefore opens that stream
 * instead, takes the snapshot (the same providers `getConfig` returns) and
 * the first sources event (the server emits the current set right after the
 * snapshot), and ends that stream. Nothing of it stays open between
 * refreshes. If the stream fails, the refresh falls back to `server.getConfig`.
 *
 * Nothing old is shown as current: hub accounts a refresh couldn't read (no
 * sources event, the `getConfig` fallback, or their hub reported an error) are
 * kept but marked `stale`, and when the thread monitor loses T3 (`setOnline`)
 * the whole snapshot goes stale at once instead of at the next refresh.
 */
import { EventEmitter } from "node:events";

import { hubKey, type HubAccount, type HubStatus, type ResetCredits, type UsageProvider, type UsageUnavailable, type UsageWindow } from "../usage.ts";
import { closeQuietly, handleFrame, request } from "./rpc.ts";
import { couldNotConnect, type RpcSession, type RpcStream } from "./rpc-session.ts";

export const REFRESH_MS = 5 * 60_000;
/** Longest wait while T3 keeps reporting the same `checkedAt`. */
export const REFRESH_MAX_MS = 20 * 60_000;
const RETRY_MS = 30_000;
const RPC_TIMEOUT_MS = 15_000;
/** The config snapshot waits on T3's editor probes, so the stream gets longer than a plain request. */
const STREAM_TIMEOUT_MS = 20_000;
/** After the snapshot, how long to wait for the sources event; the server sends it straight away, from a cache. */
const HUB_GRACE_MS = 4_000;

/** Next delay: back to 5 min when T3 re-probed since last time, doubled (up to 20 min) when it didn't. */
export function nextRefreshDelay(previousDelay: number, previousChecked: string | undefined, checked: string): number {
	if (previousChecked === undefined || previousChecked !== checked) return REFRESH_MS;
	return Math.min(REFRESH_MAX_MS, Math.max(REFRESH_MS, previousDelay * 2));
}

/** One string for every provider's `checkedAt`, to tell whether T3 re-probed. */
export const checkedKey = (providers: readonly UsageProvider[]): string =>
	providers.map((p) => `${p.instanceId}=${p.checkedAt ?? ""}`).sort().join(",");

export interface UsageSnapshot {
	ok: boolean;
	detail?: string;
	/** T3's own providers first, then hub accounts (those have `hub` set). */
	providers: UsageProvider[];
	/** Hubs T3 reported, with whether each failed. */
	hubs?: HubStatus[];
	fetchedAt: number;
}

/** What one refresh learned. `hub` is undefined when T3 didn't say (older server, or the sources event was late). */
export interface UsageRead {
	providers: UsageProvider[];
	hub?: { accounts: UsageProvider[]; hubs: HubStatus[] };
}

export class UsageMonitor extends EventEmitter<{ change: [UsageSnapshot]; log: [string] }> {
	readonly #rpc: RpcSession;
	#timer: NodeJS.Timeout | undefined;
	#running = false;
	#busy = false;
	/** Only poll while a Usage key is on the deck. */
	#wanted = false;
	#delay = REFRESH_MS;
	#checked: string | undefined;
	readonly #hubGraceMs: number;
	/** Last hub accounts T3 reported, kept when a refresh can't tell. */
	#hub: { accounts: UsageProvider[]; hubs: HubStatus[] } = { accounts: [], hubs: [] };
	/** What the thread monitor last said about T3; starts true so the first poll's "ok" doesn't refresh twice. */
	#online = true;
	/** A refresh asked for while one was running: run again when it ends, so the answer is from after the ask. */
	#again = false;

	snapshot: UsageSnapshot = { ok: false, detail: "Loading…", providers: [], fetchedAt: 0 };

	constructor(rpc: RpcSession, opts: { hubGraceMs?: number } = {}) {
		super();
		this.#rpc = rpc;
		this.#hubGraceMs = opts.hubGraceMs ?? HUB_GRACE_MS;
	}

	setWanted(wanted: boolean): void {
		if (wanted === this.#wanted) return;
		this.#wanted = wanted;
		if (wanted) this.refresh();
		else clearTimeout(this.#timer);
	}

	start(): void {
		this.#running = true;
		if (this.#wanted) void this.#tick();
	}

	stop(): void {
		this.#running = false;
		clearTimeout(this.#timer);
	}

	/** Refresh now (a Usage key press, a Usage key appeared, or T3 is back). */
	refresh(): void {
		if (!this.#running) return;
		if (this.#busy) {
			this.#again = true;
			return;
		}
		clearTimeout(this.#timer);
		this.#delay = REFRESH_MS;
		void this.#tick();
	}

	/**
	 * Whether the thread monitor reaches T3 (its connection is "ok"). Losing it
	 * marks what this has stale now, not after the next refresh (up to 20
	 * minutes away); getting it back refreshes at once.
	 */
	setOnline(online: boolean): void {
		if (online === this.#online) return;
		this.#online = online;
		if (online) return this.refresh();
		const loading = this.snapshot.fetchedAt === 0 && this.snapshot.detail === "Loading…";
		if (!this.snapshot.ok && !loading) return;
		this.snapshot = { ...this.snapshot, ok: false, detail: "T3 offline" };
		this.emit("change", this.snapshot);
	}

	async #tick(): Promise<void> {
		if (this.#busy || !this.#wanted) return;
		this.#busy = true;
		let delay = REFRESH_MS;
		try {
			const read = await this.#fetch();
			if (read.hub) this.#hub = read.hub;
			const accounts = hubAccounts(this.#hub, read.hub !== undefined);
			const providers = [...read.providers, ...accounts];
			this.snapshot = { ok: true, providers, hubs: this.#hub.hubs, fetchedAt: Date.now() };
			const checked = checkedKey(providers);
			delay = this.#delay = nextRefreshDelay(this.#delay, this.#checked, checked);
			this.#checked = checked;
			// Hub accounts this refresh couldn't read are on screen as stale: try again soon, not in up to 20 minutes.
			if (!read.hub && accounts.length > 0) delay = RETRY_MS;
		} catch (error) {
			delay = RETRY_MS;
			this.snapshot = { ...this.snapshot, ok: false, detail: (error as Error).message };
			this.emit("log", `usage refresh failed: ${(error as Error).message}`);
		} finally {
			this.#busy = false;
			this.emit("change", this.snapshot);
			if (this.#again) {
				this.#again = false;
				this.#delay = REFRESH_MS;
				delay = 0;
			}
			if (this.#running && this.#wanted) this.#timer = setTimeout(() => void this.#tick(), delay);
		}
	}

	async #fetch(): Promise<UsageRead> {
		try {
			return await readConfigStream(this.#rpc, this.#hubGraceMs);
		} catch (error) {
			// Failing to connect (T3 down, token refused) is the same for both calls, so it isn't retried.
			if (couldNotConnect(error)) throw error;
			this.emit("log", `usage stream failed, using server.getConfig: ${(error as Error).message}`);
		}
		return { providers: parseProviders(await this.#rpc.call("server.getConfig", {}, { timeoutMs: RPC_TIMEOUT_MS })) };
	}
}

/**
 * The hub accounts to show: all of them marked stale when this refresh didn't
 * read the hubs (`fresh` false), else those of a hub that reported an error.
 */
export function hubAccounts(hub: { accounts: readonly UsageProvider[]; hubs: readonly HubStatus[] }, fresh: boolean): UsageProvider[] {
	const failed = new Set(hub.hubs.filter((h) => h.error).map((h) => h.id));
	return hub.accounts.map((a) => (!fresh || (a.hub && failed.has(a.hub.sourceId)) ? { ...a, stale: true as const } : a));
}

/**
 * Asks for `subscribeServerConfig` with `usageLimitSources: true`, collects
 * the snapshot and the first sources event, and ends the stream. The snapshot
 * is required; the sources event is waited for `graceMs` and may be missing.
 * Chunks are acked by the session, as the server's window requires.
 */
export function readConfigStream(rpc: Pick<RpcSession, "stream">, graceMs = HUB_GRACE_MS): Promise<UsageRead> {
	return new Promise((resolve, reject) => {
		let config: unknown;
		let sources: unknown;
		let grace: NodeJS.Timeout | undefined;
		let done = false;
		let stream: RpcStream | undefined;
		const timer = setTimeout(() => finish(new Error("subscribeServerConfig timed out")), STREAM_TIMEOUT_MS);
		function finish(error: Error | null): void {
			if (done) return;
			done = true;
			clearTimeout(timer);
			clearTimeout(grace);
			stream?.cancel();
			if (error && config === undefined) return reject(error);
			// With the snapshot but no sources: T3 didn't say, so the caller keeps what it had.
			const hub = Array.isArray(sources) ? parseHubs(sources) : undefined;
			resolve({ providers: parseProviders(config), hub });
		}
		stream = rpc.stream("subscribeServerConfig", { usageLimitSources: true }, {
			onChunk: (values) => {
				for (const item of values) {
					const e = item as { type?: unknown; config?: unknown; payload?: { sources?: unknown } } | null;
					if (e?.type === "snapshot" && config === undefined && e.config && typeof e.config === "object") {
						config = e.config;
						grace = setTimeout(() => finish(null), graceMs);
					} else if (e?.type === "usageLimitSourcesUpdated" && sources === undefined) sources = e.payload?.sources;
				}
				if (config !== undefined && Array.isArray(sources)) finish(null);
			},
			onEnd: (end) => {
				if (end.kind === "exit") finish(new Error(`subscribeServerConfig ended: ${JSON.stringify(end.exit?.cause ?? end.exit ?? null).slice(0, 200)}`));
				else if (end.kind === "closed") finish(new Error(`subscribeServerConfig: ${end.error.message}`));
				else finish(end.error);
			},
		});
	});
}

/** One RPC request on a fresh socket; resolves with the Exit value. */
export function rpcOnce(ws: WebSocket, tag: string, payload: unknown, timeoutMs = RPC_TIMEOUT_MS): Promise<unknown> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => finish(new Error(`${tag} timed out`)), timeoutMs);
		let done = false;
		function finish(error: Error | null, value?: unknown): void {
			if (done) return;
			done = true;
			clearTimeout(timer);
			closeQuietly(ws);
			if (error) reject(error);
			else resolve(value);
		}
		ws.onopen = () => {
			try {
				ws.send(request("1", tag, payload));
			} catch (error) {
				finish(error as Error);
			}
		};
		ws.onmessage = (event) => {
			try {
				const frame = handleFrame(ws, event.data);
				if (frame?._tag !== "Exit" || frame.requestId !== "1") return;
				if (frame.exit?._tag === "Success") finish(null, frame.exit.value);
				else finish(new Error(`${tag} failed: ${JSON.stringify(frame.exit?.cause ?? frame.exit ?? null).slice(0, 200)}`));
			} catch (error) {
				finish(error as Error);
			}
		};
		ws.onerror = () => finish(new Error(`${tag}: WebSocket error`));
		ws.onclose = (event) => finish(new Error(`${tag}: socket closed (${event.code})`));
	});
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() !== "" ? v : undefined);

/** Names for the drivers T3 Code ships (`PROVIDER_DISPLAY_NAMES` in its contracts); the server normally sends a `displayName` too. */
export const DRIVER_NAMES: Record<string, string> = {
	claudeAgent: "Claude",
	codex: "Codex",
	cursor: "Cursor",
	opencode: "OpenCode",
	antigravity: "Antigravity",
	grok: "Grok",
	fx: "fx",
	kiro: "Kiro",
	muse: "Muse Code",
	pi: "Pi",
	acpRegistry: "ACP Registry",
};

/** A driver T3 knows about and this plugin doesn't: "someNewAgent" → "Some New Agent". */
export function driverName(driver: string): string {
	const known = DRIVER_NAMES[driver];
	if (known) return known;
	const words = driver.replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(/[\s_-]+/).filter(Boolean);
	return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ") || "Provider";
}

/** Windows with a string id and a finite percentage; everything else T3 might add is dropped. */
function parseWindows(raw: unknown): UsageWindow[] {
	const out: UsageWindow[] = [];
	for (const w of Array.isArray(raw) ? raw : []) {
		if (!isObject(w)) continue;
		const id = str(w.id);
		if (!id || typeof w.usedPercent !== "number" || !Number.isFinite(w.usedPercent)) continue;
		const modelIds = Array.isArray(w.modelIds) ? w.modelIds.filter((m): m is string => typeof m === "string") : [];
		out.push({
			id,
			label: str(w.label) ?? id,
			usedPercent: w.usedPercent,
			...(str(w.kind) ? { kind: str(w.kind) } : {}),
			...(str(w.resetsAt) ? { resetsAt: str(w.resetsAt) } : {}),
			...(typeof w.windowDurationMins === "number" && Number.isFinite(w.windowDurationMins) ? { windowDurationMins: w.windowDurationMins } : {}),
			...(modelIds.length > 0 ? { modelIds } : {}),
		});
	}
	return out;
}

const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const validTime = (v: unknown): string | undefined => (typeof v === "string" && Number.isFinite(Date.parse(v)) ? v : undefined);

/**
 * `usageLimits.resetCredits`: the total, or the sum of its options when the
 * total is missing. Undefined for none, so the renderer draws nothing.
 */
export function parseResetCredits(raw: unknown): ResetCredits | undefined {
	if (!isObject(raw)) return undefined;
	const options = (Array.isArray(raw.options) ? raw.options : []).filter(isObject);
	const total = count(raw.availableCount) || options.reduce((sum, o) => sum + count(o.availableCount), 0);
	if (total <= 0) return undefined;
	// The server's own "next" date, else the earliest date among options that still have tickets.
	const dates = options.filter((o) => count(o.availableCount) > 0).flatMap((o) => validTime(o.expiresAt) ?? []);
	const next = validTime(raw.nextExpiresAt) ?? dates.sort((a, b) => Date.parse(a) - Date.parse(b))[0];
	return { count: total, ...(next ? { nextExpiresAt: next } : {}) };
}

function parseUnavailable(raw: unknown, needsUsageAccess?: unknown): UsageUnavailable | undefined {
	if (needsUsageAccess === true) return { reason: "needsAccess" };
	const reason = isObject(raw) ? raw.reason : undefined;
	return reason === "unsupported" || reason === "probeFailed" ? { reason } : undefined;
}

/** The parts of a `usageLimits` object a key needs. Null when there is no object (a disabled provider). */
function parseLimits(raw: unknown): Pick<UsageProvider, "checkedAt" | "windows" | "resetCredits" | "unavailable"> | null {
	if (!isObject(raw)) return null;
	const resetCredits = parseResetCredits(raw.resetCredits);
	const unavailable = parseUnavailable(raw.unavailable, raw.needsUsageAccess);
	return { checkedAt: str(raw.checkedAt), windows: parseWindows(raw.windows), ...(resetCredits ? { resetCredits } : {}), ...(unavailable ? { unavailable } : {}) };
}

/**
 * T3's providers. One with a `usageLimits` object is kept even with no
 * windows, so a key set to it can say why; one without (disabled) is not.
 * Two providers that end up with one name get their instance id appended.
 */
export function parseProviders(config: unknown): UsageProvider[] {
	const raw = isObject(config) ? config.providers : undefined;
	const out: UsageProvider[] = [];
	for (const p of Array.isArray(raw) ? raw : []) {
		if (!isObject(p)) continue;
		const limits = parseLimits(p.usageLimits);
		if (!limits) continue;
		const driver = str(p.driver);
		const instanceId = str(p.instanceId) ?? str(p.id) ?? driver ?? "provider";
		out.push({ instanceId, ...(driver ? { driver } : {}), displayName: str(p.displayName) ?? driverName(driver ?? instanceId), ...limits });
	}
	const names = new Map<string, number>();
	for (const p of out) names.set(p.displayName, (names.get(p.displayName) ?? 0) + 1);
	return out.map((p) => ((names.get(p.displayName) ?? 0) > 1 ? { ...p, displayName: `${p.displayName} · ${p.instanceId}` } : p));
}

/**
 * Hub and HTTP quota accounts from a `usageLimitSourcesUpdated` payload. Each
 * becomes a provider-like entry keyed by `hubKey`, named for its plan
 * ("Codex Plus"), quota label, or hub: never its email.
 */
export function parseHubs(sources: unknown): { accounts: UsageProvider[]; hubs: HubStatus[] } {
	const accounts: UsageProvider[] = [];
	const hubs: HubStatus[] = [];
	for (const source of Array.isArray(sources) ? sources : []) {
		if (!isObject(source)) continue;
		const sourceId = str(source.id);
		if (!sourceId) continue;
		const hubLabel = str(source.label) ?? sourceId;
		const sourceCheckedAt = str(source.checkedAt);
		hubs.push({ id: sourceId, label: hubLabel, ...(str(source.error) ? { error: true } : {}) });
		for (const a of Array.isArray(source.accounts) ? source.accounts : []) {
			if (!isObject(a)) continue;
			const accountId = str(a.id);
			const limits = parseLimits(a.usageLimits);
			if (!accountId || !limits) continue;
			const rawDriver = str(a.driver);
			const driver = driverName(rawDriver ?? "");
			const plan = str(a.plan);
			const hub: HubAccount = {
				sourceId,
				hubLabel,
				driver,
				...(rawDriver ? { driverId: rawDriver } : {}),
				name: accountId.replace(/\.json$/i, ""),
				...(str(a.email) ? { email: str(a.email) } : {}),
				...(plan ? { plan } : {}),
			};
			accounts.push({
				instanceId: hubKey(sourceId, accountId, str(a.workspaceId)),
				...(rawDriver ? { driver: rawDriver } : {}),
				displayName: plan ? `${driver} ${plan}` : hubLabel,
				...limits,
				hub,
			});
		}
		for (const q of Array.isArray(source.quotaAccounts) ? source.quotaAccounts : []) {
			if (!isObject(q)) continue;
			const accountId = str(q.id);
			if (!accountId) continue;
			const label = str(q.label) ?? accountId;
			const windows = parseWindows(q.windows);
			const hub: HubAccount = { sourceId, hubLabel, driver: "", name: label };
			accounts.push({
				instanceId: hubKey(sourceId, `quota:${accountId}`),
				displayName: label,
				checkedAt: sourceCheckedAt,
				windows,
				hub,
			});
		}
	}
	return { accounts, hubs };
}
