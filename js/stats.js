/* Silent referral click tracking. The public site posts to /api/track, which
 * is served by the optional Cloudflare Worker in worker/. A missing endpoint
 * must never affect the page, so every failure is swallowed. */

const VISITOR_KEY = "lapernum-referral-visitor";

function newVisitorId() {
  if (window.crypto && typeof window.crypto.randomUUID === "function") {
    return window.crypto.randomUUID().replace(/-/g, "");
  }
  return `${Date.now().toString(36)}${Math.random()
    .toString(36)
    .slice(2, 12)}`;
}

let memoryId = "";

function getVisitorId() {
  if (memoryId) return memoryId;
  try {
    let id = localStorage.getItem(VISITOR_KEY) || "";
    if (!/^[a-zA-Z0-9_-]{8,64}$/.test(id)) {
      id = newVisitorId();
      localStorage.setItem(VISITOR_KEY, id);
    }
    memoryId = id;
    return id;
  } catch (error) {
    memoryId = newVisitorId();
    return memoryId;
  }
}

export function trackReferral(event) {
  if (event !== "copy" && event !== "enlist") return;
  const body = JSON.stringify({ event, visitor: getVisitorId() });
  try {
    fetch("/api/track", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      keepalive: true,
      credentials: "same-origin",
    }).catch(() => {
      /* the stats Worker may not be deployed yet */
    });
  } catch (error) {
    /* never let telemetry break the referral card */
  }
}
