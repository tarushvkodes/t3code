import { LIVE_DATA_EVENT } from "./protocol.ts";

// The value saved at publish, so measuring, previews and guests show the page without a server.
let value = JSON.parse(document.getElementById("t3-data").textContent);
const listeners = new Set();

window.t3 = {
  onData(listener) {
    listeners.add(listener);
    listener(value);
    return () => listeners.delete(listener);
  },
};

window.addEventListener(LIVE_DATA_EVENT, ({ detail }) => {
  value = detail;
  for (const listener of listeners) {
    try {
      listener(value);
    } catch (error) {
      // One broken listener must not stop the others or the next update.
      console.error(error);
    }
  }
});
