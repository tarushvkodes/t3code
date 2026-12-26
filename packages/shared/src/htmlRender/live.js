import {
  LIVE_DATA_EVENT,
  LIVE_DATA_PARAM,
  LIVE_DATA_URL_METHOD,
  LIVE_DATA_URL_REQUEST_METHOD,
} from "./protocol.ts";

const INTERVAL_MS = 2_000;
const MAX_IDLE_MS = 15_000;
const MAX_FAILED_MS = 60_000;

let url = location.href;
let version = "";
let delay = INTERVAL_MS;
let timer;
let polling = false;
let onScreen = true;

function schedule(wait) {
  clearTimeout(timer);
  if (!polling && onScreen && !document.hidden) timer = setTimeout(poll, wait);
}

// The page's signed URL expires while a long job still runs. Only the app holds the viewer's
// session, so the app signs the next one.
function requestUrl() {
  const message = { jsonrpc: "2.0", method: LIVE_DATA_URL_REQUEST_METHOD };
  if (window.parent !== window) window.parent.postMessage(message, "*");
  else window.ReactNativeWebView?.postMessage(JSON.stringify(message));
}

async function poll() {
  polling = true;
  try {
    const target = new URL(url);
    target.hash = "";
    target.searchParams.set(LIVE_DATA_PARAM, version);
    const response = await fetch(target, { cache: "no-store", credentials: "omit" });
    if (response.status === 200) {
      const next = await response.json();
      version = next.version;
      delay = INTERVAL_MS;
      window.dispatchEvent(new CustomEvent(LIVE_DATA_EVENT, { detail: next.data }));
    } else if (response.status === 204) {
      delay = Math.min(delay * 1.5, MAX_IDLE_MS);
    } else {
      throw new Error(`Live data answered ${response.status}`);
    }
  } catch {
    // A refused URL can look like a dropped connection: without CORS headers the page sees neither.
    delay = Math.min(delay * 2, MAX_FAILED_MS);
    requestUrl();
  }
  polling = false;
  schedule(delay);
}

window.addEventListener("message", ({ source, data }) => {
  if (
    // Android's native bridge dispatches the event itself, without a source.
    (source === window.parent || source === null) &&
    data?.jsonrpc === "2.0" &&
    data.method === LIVE_DATA_URL_METHOD &&
    typeof data.params?.url === "string"
  ) {
    // The next poll uses it. Polling now would loop when the new URL is refused too.
    url = data.params.url;
  }
});

function resume() {
  delay = INTERVAL_MS;
  schedule(0);
}
document.addEventListener("visibilitychange", resume);
new IntersectionObserver(([entry]) => {
  const shown = entry.isIntersecting;
  if (shown === onScreen) return;
  onScreen = shown;
  resume();
}).observe(document.documentElement);
schedule(0);
