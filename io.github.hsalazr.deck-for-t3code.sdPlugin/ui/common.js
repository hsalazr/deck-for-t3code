// Minimal property-inspector bridge (no external dependencies).
// Stream Deck calls connectElgatoStreamDeckSocket when the inspector opens.
const PI = {
  socket: null, uuid: null, action: null, settings: {}, global: {},
  onSettings: () => {}, onGlobal: () => {},
  /** Handlers for sendToPropertyInspector messages, by `type`. */
  handlers: {},
  /** Runs once the socket is open. */
  ready: [],
  send(event, payload) {
    if (!this.socket || this.socket.readyState !== 1) return;
    this.socket.send(JSON.stringify({ event, context: this.uuid, action: this.action, payload }));
  },
  setSettings(patch) { this.settings = { ...this.settings, ...patch }; this.send("setSettings", this.settings); },
  setGlobal(patch) { this.global = { ...this.global, ...patch }; this.send("setGlobalSettings", this.global); },
  toPlugin(payload) { this.send("sendToPlugin", payload); },
  on(type, fn) { (this.handlers[type] ??= []).push(fn); },
  whenReady(fn) { if (this.socket?.readyState === 1) fn(); else this.ready.push(fn); },
};

window.connectElgatoStreamDeckSocket = (port, uuid, registerEvent, _info, actionInfo) => {
  const info = JSON.parse(actionInfo);
  PI.uuid = uuid;
  PI.action = info.action;
  PI.settings = info.payload?.settings ?? {};
  PI.socket = new WebSocket(`ws://127.0.0.1:${port}`);
  PI.socket.onopen = () => {
    PI.socket.send(JSON.stringify({ event: registerEvent, uuid }));
    PI.send("getGlobalSettings");
    PI.onSettings(PI.settings);
    for (const fn of PI.ready.splice(0)) fn();
  };
  PI.socket.onmessage = (msg) => {
    const data = JSON.parse(msg.data);
    if (data.event === "didReceiveGlobalSettings") { PI.global = data.payload.settings ?? {}; PI.onGlobal(PI.global); }
    else if (data.event === "didReceiveSettings") { PI.settings = data.payload.settings ?? {}; PI.onSettings(PI.settings); }
    else if (data.event === "sendToPropertyInspector") for (const fn of PI.handlers[data.payload?.type] ?? []) fn(data.payload);
  };
};

const DEFAULT_MESSAGES = ["continue", "summarize where you are", "run the tests and report", "explain the last change", "what's left to do?", "write a handoff note"];
const DEFAULTS = { pollSeconds: 2, recentHours: 8, showSnoozed: false, flashOnDone: true, flashOnFailed: true, animation: "smooth", showLabels: false, threadStyle: "detailed", t3Home: "", t3AppBundleId: "",
  actionsEnabled: false, messages: DEFAULT_MESSAGES.join("\n") };

// ---------- Connection (top of every inspector) ----------

const REASONS = {
  "not-installed": "T3 Code isn't installed",
  "bad-home": "Check T3 home",
  "not-running": "Open T3 Code",
  "cli-missing": "T3 CLI missing",
  "sign-in-failed": "Sign-in failed",
  "signed-out": "Signed out",
  "server-error": "T3 Code error",
};

/** What to do about each reason, shown under the status. */
const GUIDANCE = {
  "not-installed": "Install T3 Code, or, if it keeps its data somewhere else, set T3 home under Advanced connection settings.",
  "bad-home": "T3 home must be the folder T3 Code keeps its data in, as an absolute path (a leading ~/ is fine). Fix it under Advanced connection settings, or clear it to use ~/.t3.",
  "not-running": "Open T3 Code. The keys connect on their own.",
  "cli-missing": "Open T3 Code once so it installs its command-line tool.",
  "sign-in-failed": "Press Sign in again. If it keeps failing, the plugin's log says why.",
  "signed-out": "Press Sign in again to resume. Nothing is minted until you do.",
  "server-error": "The plugin's log has the details.",
};

/**
 * Wording for a `{type:"signedOut"}` reply: `ok` means the plugin signed out,
 * `failed` counts tokens T3 Code hasn't revoked yet (they are retried later).
 */
function signOutText(msg) {
  if (!msg.ok) return { text: "Sign-out failed — see logs", tone: "bad" };
  if (msg.failed > 0) return { text: `Signed out — ${msg.failed} token${msg.failed === 1 ? "" : "s"} will be revoked later`, tone: "ok" };
  return { text: "Signed out", tone: "ok" };
}

/** The reason of a `{type:"status"}` reply; `connection` may be a kind string or a Connection object. */
function statusReason(msg) {
  const kind = typeof msg.connection === "string" ? msg.connection : msg.connection?.kind;
  if (kind === "ok" || kind === "connecting") return undefined;
  if (msg.signedOut) return "signed-out";
  return msg.reason ?? msg.connection?.reason ?? undefined;
}

/** Human wording for a `{type:"status"}` reply. */
function statusText(msg) {
  const kind = typeof msg.connection === "string" ? msg.connection : msg.connection?.kind;
  // On standby (no key shows threads) the plugin only checks that T3 Code's server is there.
  if (kind === "ok") return { text: msg.standby ? "T3 Code is running" : "Connected", tone: "ok" };
  if (msg.signedOut) return { text: REASONS["signed-out"], tone: "" };
  if (kind === "connecting") return { text: "Connecting to T3 Code…", tone: "" };
  const reason = statusReason(msg);
  if (reason && REASONS[reason]) return { text: REASONS[reason], tone: "bad" };
  return { text: kind === "error" ? "T3 Code error" : "T3 Code isn't reachable", tone: "bad" };
}

/** What to do about a status reply; "" when connected or still connecting. */
function statusGuidance(msg) {
  const reason = statusReason(msg);
  return reason ? (GUIDANCE[reason] ?? "") : "";
}

/** The plugin's detail line under the status; "" when connected, and when signed out (the guidance says the same). */
function statusDetail(msg) {
  if (statusText(msg).tone === "ok" || statusReason(msg) === "signed-out") return "";
  return msg.detail || msg.connection?.detail || "";
}

/** The Sign in again button shows when signed out, or when sign-in failed (pressing it just tries again). */
function offersSignIn(msg) {
  const reason = statusReason(msg);
  return reason === "signed-out" || reason === "sign-in-failed";
}

/** Connection section at the top; asks the plugin every 3 s while the inspector is open. */
function mountStatus() {
  const section = document.createElement("section");
  section.className = "connection";
  section.innerHTML = `<h3>Connection</h3>
    <div class="status-row"><span class="dot"></span><span class="text">Checking T3 Code…</span></div>
    <div class="detail" hidden></div>
    <div class="hint wide guidance" hidden></div>
    <div class="signin-row" hidden><button type="button" data-sign="in">Sign in again</button> <span class="result sign-result"></span></div>`;
  document.body.prepend(section);
  const row = section.querySelector(".status-row");
  const textEl = section.querySelector(".text");
  const detailEl = section.querySelector(".detail");
  const guidanceEl = section.querySelector(".guidance");
  const signRow = section.querySelector(".signin-row");
  registerSignButton(section.querySelector("[data-sign=in]"));
  let answered = false;
  PI.on("status", (msg) => {
    answered = true;
    const { text, tone } = statusText(msg);
    row.className = `status-row ${tone}`;
    textEl.textContent = text;
    const detail = statusDetail(msg);
    detailEl.textContent = detail;
    detailEl.hidden = !detail;
    const guidance = statusGuidance(msg);
    guidanceEl.textContent = guidance;
    guidanceEl.hidden = !guidance;
    signRow.hidden = !offersSignIn(msg);
    // A bad T3 home is fixed in a folded section: open it.
    const advanced = document.getElementById("advanced");
    if (advanced && statusReason(msg) === "bad-home") advanced.open = true;
  });
  const ask = () => PI.toPlugin({ type: "status" });
  PI.whenReady(() => {
    ask();
    setInterval(ask, 3000);
    setTimeout(() => { if (!answered) textEl.textContent = "No answer from the plugin yet"; }, 7000);
  });
}

// ---------- Global settings ----------

const GLOBALS_HTML = `
  <h3>Permissions · All decks</h3>
  <div class="row"><label>Thread actions</label><div class="check"><input type="checkbox" data-global="actionsEnabled" id="ae"><label for="ae">Enable thread actions and scheduled runs</label></div></div>
  <div class="hint">Lets keys change T3 Code: the Thread Actions page (stop, snooze, settle, send messages to your agents) and holding a Scheduled key to run its task now. This turns on the 24-hour actions token. Off: those keys stay dimmed, nothing is sent and the token is revoked.</div>
  <div class="row"><label>Dictate</label><div class="check"><input type="checkbox" data-global="dictationEnabled" id="de"><label for="de">Enable Dictate on all decks</label></div></div>
  <div class="hint">Lets every Dictate key press T3 Code's dictation shortcut in T3 Code, and nothing else. Off: Dictate keys do nothing.</div>
  <details id="display">
    <summary>Thread display · All decks</summary>
    <div class="row"><label>Show idle for</label><select data-global="recentHours"><option value="0">Active threads only</option><option value="1">1 hour</option><option value="4">4 hours</option><option value="8">8 hours</option><option value="24">1 day</option><option value="72">3 days</option></select></div>
    <div class="row" style="align-items:start"><label>Highlight when</label><div>
      <div class="note">An agent needs input: always (blinks amber)</div>
      <div class="check"><input type="checkbox" data-global="flashOnDone" id="d"><label for="d">A run finishes (solid green, no blink)</label></div>
      <div class="check"><input type="checkbox" data-global="flashOnFailed" id="f"><label for="f">A run fails (blinks red)</label></div>
    </div></div>
    <div class="row"><label>Status label</label><div class="check"><input type="checkbox" data-global="showLabels" id="sl"><label for="sl">Show WORKING / DONE / … above the title (a ! ✕ ✓ mark in Glance)</label></div></div>
    <div class="row"><label>Thread keys</label><select data-global="threadStyle"><option value="detailed">Detailed: title, project, status</option><option value="glance">Glance: big state and title</option></select></div>
    <div class="row"><label>Animation</label><select data-global="animation"><option value="smooth">Blink and spin</option><option value="off">Off (steady colors)</option></select></div>
    <div class="row"><label>Snoozed</label><div class="check"><input type="checkbox" data-global="showSnoozed" id="s"><label for="s">Show snoozed threads</label></div></div>
  </details>
  <details id="advanced">
    <summary>Advanced connection settings</summary>
    <div class="row"><label>T3 home</label><input type="text" data-global="t3Home" placeholder="~/.t3, or a lone ~/.t3-* folder"></div>
    <div class="hint">Only if T3 Code keeps its data somewhere other than <code>~/.t3</code>: an absolute path (a leading <code>~/</code> is fine).</div>
    <div class="row"><label>T3 app bundle id</label><input type="text" data-global="t3AppBundleId" placeholder="Detected (default)" spellcheck="false"></div>
    <div class="hint">Only for a T3 Code build the plugin doesn't find on its own: the app's bundle id, e.g. <code>com.t3tools.t3code</code>.</div>
    <div class="row"><label>Refresh every</label><select data-global="pollSeconds"><option value="2">2 s</option><option value="5">5 s</option><option value="10">10 s</option></select></div>
    <div class="row"><label>Tokens</label><div><button type="button" data-sign="out">Sign out / revoke tokens</button> <span class="result sign-result"></span></div></div>
    <div class="hint">Revokes the tokens this plugin minted with the T3 CLI (listed in <code>t3 auth session list</code>) and deletes them from this Mac. Click twice to confirm.</div>
  </details>`;

/** Puts the shared settings into `#globals` (if the page has one) and wires them up. */
function mountGlobals() {
  const host = document.getElementById("globals");
  if (host) host.innerHTML = GLOBALS_HTML;
  bindGlobals();
  for (const button of document.querySelectorAll("[data-sign=out]")) registerSignButton(button);
}

// Wires every [data-global] input to a global setting.
function bindGlobals() {
  const inputs = document.querySelectorAll("[data-global]");
  const fill = (g) => {
    for (const el of inputs) {
      const key = el.dataset.global;
      const value = g[key] ?? DEFAULTS[key];
      if (el.type === "checkbox") el.checked = !!value;
      else if (document.activeElement !== el) el.value = value ?? "";
    }
  };
  // Inputs stay disabled until the real globals arrive, so a change can't overwrite them with defaults.
  for (const el of inputs) el.disabled = true;
  PI.onGlobal = (g) => { fill(g); for (const el of inputs) el.disabled = false; };
  fill(DEFAULTS);
  for (const el of inputs) {
    const save = () => {
      const key = el.dataset.global;
      let value = el.type === "checkbox" ? el.checked : el.value;
      if (el.type === "number" || key === "pollSeconds" || key === "recentHours") value = Number(value);
      PI.setGlobal({ [key]: value });
    };
    el.addEventListener("change", save);
    // Text areas save while you type (debounced), so closing the inspector never loses an edit.
    if (el.tagName === "TEXTAREA") {
      let timer;
      el.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(save, 400); });
    }
  }
}

// ---------- Sign in / sign out ----------

// One state for every sign button: the "Sign in again" button in the Connection section
// (role "in") and the "Sign out / revoke tokens" one under Advanced (role "out", which turns
// into "Sign in again" while signed out). Signing out needs two clicks; signing in again is
// the same retry the plugin makes on its own, so it takes one.
const SIGN = { signedOut: false, busy: "", armedUntil: 0, buttons: [], wired: false };

const signArmed = () => Date.now() < SIGN.armedUntil;

function renderSign() {
  for (const button of SIGN.buttons) {
    const role = button.dataset.sign;
    button.disabled = !!SIGN.busy;
    if (SIGN.busy) button.textContent = SIGN.busy;
    else if (role === "in") button.textContent = "Sign in again";
    else button.textContent = SIGN.signedOut ? "Sign in again" : signArmed() ? "Click again to sign out" : "Sign out / revoke tokens";
  }
}

function signResult(text, tone) {
  for (const el of document.querySelectorAll(".sign-result")) { el.className = `result sign-result ${tone}`; el.textContent = text; }
}

function registerSignButton(button) {
  if (!button) return;
  SIGN.buttons.push(button);
  renderSign();
  if (!SIGN.wired) wireSign();
  button.addEventListener("click", () => {
    signResult("", "");
    if (button.dataset.sign === "in" || SIGN.signedOut) {
      SIGN.busy = "Signing in…";
      renderSign();
      PI.toPlugin({ type: "signIn" });
      return;
    }
    // Two clicks: the first only asks to confirm.
    if (!signArmed()) {
      SIGN.armedUntil = Date.now() + 4000;
      renderSign();
      setTimeout(renderSign, 4100);
      return;
    }
    SIGN.armedUntil = 0;
    SIGN.busy = "Signing out…";
    renderSign();
    PI.toPlugin({ type: "signOut" });
  });
}

function wireSign() {
  SIGN.wired = true;
  // The status reply says whether we're signed out (e.g. after a sign-out from another key).
  PI.on("status", (msg) => { SIGN.signedOut = !!msg.signedOut; if (!signArmed()) renderSign(); });
  PI.on("signedOut", (msg) => {
    SIGN.busy = "";
    if (msg.ok) SIGN.signedOut = true;
    renderSign();
    const { text, tone } = signOutText(msg);
    signResult(text, tone);
  });
  PI.on("signedIn", (msg) => {
    SIGN.busy = "";
    if (msg.ok) SIGN.signedOut = false;
    renderSign();
    signResult(msg.ok ? "Signed in" : "Sign-in failed — see logs", msg.ok ? "ok" : "bad");
  });
}
