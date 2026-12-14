/**
 * Replaces the bundled `ws` package for `@elgato/streamdeck`'s local WebSocket
 * connection. `manifest.json` targets Node 24, where WHATWG `WebSocket` is
 * built in and covers every API `@elgato/streamdeck`'s `Connection` uses
 * (`new WebSocket(url)`, `onopen`, `onmessage`, `send(jsonString)`).
 */
export const WebSocket = globalThis.WebSocket;
export default WebSocket;
