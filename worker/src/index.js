/* Hidden referral click counters.
 *
 * GET  /stats       private dashboard (token is entered in the page)
 * GET  /api/stats   JSON counters, requires Authorization: Bearer <STATS_TOKEN>
 * POST /api/track   {"event":"copy"|"enlist","visitor":"<anonymous id>"}
 *
 * Counters live in one SQLite-backed Durable Object. Browser IDs are random
 * and only used to estimate unique visitors; no personal data is collected.
 */

const EVENTS = new Set(["copy", "enlist"]);
const MAX_VISITORS = 1000;
const ALLOWED_ORIGINS = new Set([
  "https://lapernum.site",
  "https://www.lapernum.site",
]);

export class Counter {
  constructor(state) {
    this.state = state;
  }

  async fetch(request) {
    const url = new URL(request.url);

    if (request.method === "POST" && url.pathname === "/increment") {
      const body = await request.json().catch(() => ({}));
      const event = body.event;
      if (!EVENTS.has(event)) return json({ ok: false, error: "bad-event" }, 400);

      let state = await this.state.storage.get("state");
      if (!state) {
        state = {
          copy: { clicks: 0, visitors: {} },
          enlist: { clicks: 0, visitors: {} },
          updatedAt: null,
        };
      }
      if (!state[event]) state[event] = { clicks: 0, visitors: {} };
      if (!state[event].visitors || typeof state[event].visitors !== "object") {
        state[event].visitors = {};
      }

      state[event].clicks = (Number(state[event].clicks) || 0) + 1;
      if (
        typeof body.visitor === "string" &&
        /^[a-zA-Z0-9][a-zA-Z0-9_-]{7,63}$/.test(body.visitor) &&
        Object.keys(state[event].visitors).length < MAX_VISITORS
      ) {
        state[event].visitors[body.visitor] = 1;
      }
      state.updatedAt = new Date().toISOString();
      await this.state.storage.put("state", state);
      return json({ ok: true });
    }

    if (request.method === "GET" && url.pathname === "/read") {
      const state = (await this.state.storage.get("state")) || null;
      return json({
        ok: true,
        copy: summarize(state, "copy"),
        enlist: summarize(state, "enlist"),
        updatedAt: state && state.updatedAt ? state.updatedAt : null,
      });
    }

    if (request.method === "POST" && url.pathname === "/reset") {
      await this.state.storage.put("state", {
        copy: { clicks: 0, visitors: {} },
        enlist: { clicks: 0, visitors: {} },
        updatedAt: null,
      });
      return json({ ok: true });
    }

    return json({ ok: false, error: "not-found" }, 404);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const pathname = url.pathname;

    if (pathname === "/api/track" && request.method === "POST") {
      const origin = request.headers.get("Origin");
      if (origin && !ALLOWED_ORIGINS.has(origin)) {
        return json({ ok: false, error: "forbidden" }, 403);
      }
      const body = await request.json().catch(() => ({}));
      if (!EVENTS.has(body.event)) {
        return json({ ok: false, error: "bad-event" }, 400);
      }
      const visitor =
        typeof body.visitor === "string"
          ? body.visitor.slice(0, 80)
          : "";
      const stub = env.COUNTER.get(env.COUNTER.idFromName("main"));
      return stub.fetch("https://counter/increment", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ event: body.event, visitor }),
      });
    }

    if (pathname === "/api/stats" && request.method === "GET") {
      if (!env.STATS_TOKEN) {
        return json({ ok: false, error: "stats-token-not-configured" }, 503);
      }
      if (!authorized(request, env)) {
        return json({ ok: false, error: "unauthorized" }, 401);
      }
      const stub = env.COUNTER.get(env.COUNTER.idFromName("main"));
      return stub.fetch("https://counter/read");
    }

    if (pathname === "/api/reset" && request.method === "POST") {
      if (!env.STATS_TOKEN) {
        return json({ ok: false, error: "stats-token-not-configured" }, 503);
      }
      if (!authorized(request, env)) {
        return json({ ok: false, error: "unauthorized" }, 401);
      }
      const stub = env.COUNTER.get(env.COUNTER.idFromName("main"));
      return stub.fetch("https://counter/reset", { method: "POST" });
    }

    if (pathname === "/stats" && request.method === "GET") {
      return new Response(PAGE_HTML, {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "x-robots-tag": "noindex, nofollow",
          "x-content-type-options": "nosniff",
          "x-frame-options": "DENY",
          "referrer-policy": "no-referrer",
          "content-security-policy":
            "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'",
        },
      });
    }

    return json({ ok: false, error: "not-found" }, 404);
  },
};

function summarize(state, event) {
  const item = state && state[event] ? state[event] : null;
  return {
    clicks: item ? Number(item.clicks) || 0 : 0,
    unique: item && item.visitors ? Object.keys(item.visitors).length : 0,
  };
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function authorized(request, env) {
  const auth = request.headers.get("Authorization") || "";
  const supplied = auth.startsWith("Bearer ")
    ? auth.slice("Bearer ".length).trim()
    : "";
  return safeEqual(supplied, env.STATS_TOKEN);
}

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) {
    diff |= left[i] ^ right[i];
  }
  return diff === 0;
}

const PAGE_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <title>推荐码统计 · 影記</title>
  <style>
    @font-face {
      font-family: "Outfit";
      src: url("/assets/fonts/Outfit.woff2?v=20261216-2") format("woff2");
      font-weight: 100 900;
      font-display: swap;
    }
    @font-face {
      font-family: "Noto Sans SC";
      src: url("/assets/fonts/NotoSansSC.woff2?v=20261216-2") format("woff2");
      font-weight: 100 900;
      font-display: swap;
    }
    :root {
      color-scheme: dark;
      --bg: #0e1317;
      --panel: #151d24;
      --panel-2: #1b252e;
      --line: rgba(255, 255, 255, 0.09);
      --ink: #eef5fa;
      --muted: #8da3b5;
      --accent: #a9d2ee;
      --danger: #ffb4a8;
    }
    * { box-sizing: border-box; }
    html { min-height: 100%; }
    body {
      margin: 0;
      min-height: 100vh;
      padding: 30px 18px;
      display: grid;
      place-items: center;
      background:
        radial-gradient(900px 520px at 12% 0%, rgba(84, 138, 177, 0.22), transparent 62%),
        radial-gradient(760px 520px at 100% 100%, rgba(28, 80, 120, 0.18), transparent 62%),
        var(--bg);
      color: var(--ink);
      font-family: "Outfit", "Noto Sans SC", "Noto Sans TC", "PingFang SC", "Microsoft YaHei", sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    main { width: min(780px, 100%); }
    .top {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 20px;
      margin-bottom: 34px;
    }
    .brand {
      margin: 0;
      color: var(--muted);
      font-size: 9px;
      font-weight: 600;
      letter-spacing: 0.3em;
      text-transform: uppercase;
    }
    .brand strong {
      display: block;
      margin-top: 7px;
      color: var(--ink);
      font-size: 17px;
      font-weight: 600;
      letter-spacing: 0.08em;
    }
    .badge {
      flex: none;
      margin-top: 2px;
      padding: 6px 10px;
      border: 1px solid var(--line);
      border-radius: 99px;
      color: var(--muted);
      font-size: 8px;
      letter-spacing: 0.14em;
      text-transform: uppercase;
    }
    h1 {
      margin: 0;
      font-size: clamp(2rem, 4vw, 2.7rem);
      font-weight: 700;
      letter-spacing: 0.01em;
      line-height: 1.15;
    }
    .lede {
      max-width: 64ch;
      margin: 13px 0 0;
      color: var(--muted);
      font-size: 0.86rem;
      line-height: 1.75;
    }
    .panel {
      margin-top: 26px;
      padding: 22px;
      border: 1px solid var(--line);
      border-radius: 18px;
      background: linear-gradient(160deg, rgba(255, 255, 255, 0.05), rgba(255, 255, 255, 0.015));
      box-shadow: 0 30px 80px rgba(0, 0, 0, 0.28);
    }
    .login label {
      display: block;
      margin-bottom: 10px;
      color: var(--muted);
      font-size: 9px;
      font-weight: 600;
      letter-spacing: 0.18em;
      text-transform: uppercase;
    }
    .token-row{ display: flex; flex-wrap: wrap; gap: 10px; }
    input {
      flex: 1;
      min-width: 220px;
      height: 46px;
      padding: 0 14px;
      border: 1px solid var(--line);
      border-radius: 10px;
      outline: none;
      background: #0c1217;
      color: var(--ink);
      font: inherit;
      font-size: 0.85rem;
      letter-spacing: 0.04em;
    }
    input:focus {
      border-color: var(--accent);
      box-shadow: 0 0 0 3px rgba(169, 210, 238, 0.12);
    }
    button {
      height: 46px;
      padding: 0 18px;
      border: 0;
      border-radius: 10px;
      background: var(--ink);
      color: var(--bg);
      font: inherit;
      font-size: 10px;
      font-weight: 600;
      letter-spacing: 0.1em;
      cursor: pointer;
      transition: opacity 0.2s ease, transform 0.2s ease;
    }
    button:hover { opacity: 0.88; transform: translateY(-1px); }
    button:active { transform: translateY(0); }
    .hint {
      margin: 12px 0 0;
      color: var(--muted);
      font-size: 0.72rem;
      line-height: 1.6;
    }
    .error {
      margin: 14px 0 0;
      color: var(--danger);
      font-size: 0.78rem;
      line-height: 1.6;
    }
    .cards {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 14px;
    }
    .card {
      position: relative;
      padding: 20px;
      overflow: hidden;
      border: 1px solid var(--line);
      border-radius: 16px;
      background: linear-gradient(155deg, var(--panel-2), var(--panel));
    }
    .card::after {
      content: "";
      position: absolute;
      top: 0;
      right: 0;
      width: 120px;
      height: 120px;
      background: radial-gradient(circle at 100% 0%, rgba(169, 210, 238, 0.12), transparent 65%);
      pointer-events: none;
    }
    .card-label {
      margin: 0;
      color: var(--muted);
      font-size: 9px;
      font-weight: 600;
      letter-spacing: 0.16em;
    }
    .card-label span {
      display: block;
      margin-top: 4px;
      font-size: 8px;
      font-weight: 500;
      letter-spacing: 0.18em;
      opacity: 0.7;
    }
    .card strong {
      display: block;
      margin-top: 20px;
      font-size: clamp(2.6rem, 7vw, 4rem);
      font-weight: 300;
      line-height: 0.95;
      letter-spacing: -0.03em;
      font-variant-numeric: tabular-nums;
    }
    .card.copy strong { color: var(--accent); }
    .card .unit {
      margin: 10px 0 0;
      color: var(--muted);
      font-size: 0.75rem;
      letter-spacing: 0.08em;
    }
    .card .unique {
      margin: 18px 0 0;
      padding-top: 11px;
      border-top: 1px solid var(--line);
      color: var(--muted);
      font-size: 0.72rem;
      line-height: 1.5;
    }
    .card .unique b {
      margin-left: 4px;
      color: var(--ink);
      font-weight: 500;
    }
    .toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-top: 16px;
    }
    .ghost {
      height: 38px;
      padding: 0 14px;
      border: 1px solid var(--line);
      border-radius: 9px;
      background: transparent;
      color: var(--ink);
      font-size: 9px;
    }
    .ghost:hover { background: var(--panel-2); }
    .updated {
      color: var(--muted);
      font-size: 0.7rem;
      letter-spacing: 0.04em;
    }
    .note {
      margin-top: 24px;
      padding-top: 18px;
      border-top: 1px solid var(--line);
      color: var(--muted);
      font-size: 0.72rem;
      line-height: 1.75;
    }
    .note strong { color: var(--ink); font-weight: 500; }
    [hidden] { display: none !important; }
    @media (max-width: 620px) {
      body { padding: 22px 14px; }
      .badge { display: none; }
      .cards { grid-template-columns: 1fr; }
      .panel { padding: 18px; }
    }
  </style>
</head>
<body>
  <main>
    <div class="top">
      <p class="brand">影記 / LAPERGRAPHY<strong>REFERRAL STATS</strong></p>
      <span class="badge">PRIVATE</span>
    </div>

    <h1>推荐码点击统计</h1>
    <p class="lede">这里只统计个人简介页里「复制推荐码」和「注册按钮」的点击。页面本身不在网站上露出，数据需要口令才能查看。</p>

    <section class="panel login" id="login">
      <form id="loginForm" autocomplete="off">
        <label for="token">统计口令 STATS_TOKEN</label>
        <div class="token-row">
          <input id="token" name="token" type="password" autocomplete="off" spellcheck="false" placeholder="输入 Worker 里设置的 STATS_TOKEN">
          <button type="submit">查看统计</button>
        </div>
        <p class="hint">口令只保存在当前标签页的 sessionStorage，不会写进网址，也不会存到 localStorage。</p>
      </form>
    </section>

    <p class="error" id="error" role="alert" hidden></p>

    <section id="dashboard" hidden>
      <div class="cards">
        <article class="card copy">
          <p class="card-label">复制推荐码<span>COPY CODE</span></p>
          <strong id="copyClicks">0</strong>
          <p class="unit">次点击</p>
          <p class="unique">独立访客<b id="copyUnique">0</b></p>
        </article>
        <article class="card">
          <p class="card-label">注册按钮<span>ENLIST</span></p>
          <strong id="enlistClicks">0</strong>
          <p class="unit">次点击</p>
          <p class="unique">独立访客<b id="enlistUnique">0</b></p>
        </article>
      </div>
      <div class="toolbar">
        <button class="ghost" id="refresh" type="button">刷新数据</button>
        <span class="updated" id="updated">—</span>
      </div>
    </section>

    <p class="note"><strong>计数口径：</strong>点击次数按每次点击累加；独立访客按匿名浏览器 ID 去重。清除浏览器数据后会算作新的访客。这里不记录 IP、账号或其他个人信息。</p>
  </main>

  <script>
    (function () {
      var TOKEN_KEY = "lapernum-referral-stats-token";
      var login = document.getElementById("login");
      var dashboard = document.getElementById("dashboard");
      var form = document.getElementById("loginForm");
      var input = document.getElementById("token");
      var error = document.getElementById("error");
      var copyClicks = document.getElementById("copyClicks");
      var copyUnique = document.getElementById("copyUnique");
      var enlistClicks = document.getElementById("enlistClicks");
      var enlistUnique = document.getElementById("enlistUnique");
      var updated = document.getElementById("updated");
      var refresh = document.getElementById("refresh");

      function readToken() {
        try {
          return sessionStorage.getItem(TOKEN_KEY) || "";
        } catch (e) {
          return "";
        }
      }

      function saveToken(value) {
        try {
          if (value) sessionStorage.setItem(TOKEN_KEY, value);
          else sessionStorage.removeItem(TOKEN_KEY);
        } catch (e) {}
      }

      function setError(message) {
        error.textContent = message || "";
        error.hidden = !message;
      }

      function showLogin() {
        login.hidden = false;
        dashboard.hidden = true;
      }

      function showDashboard() {
        login.hidden = true;
        dashboard.hidden = false;
      }

      function load(value) {
        if (!value) {
          showLogin();
          return;
        }
        setError("");
        fetch("/api/stats", {
          headers: { Authorization: "Bearer " + value },
          cache: "no-store",
        })
          .then(function (response) {
            return response
              .json()
              .catch(function () {
                return {};
              })
              .then(function (data) {
                if (!response.ok || !data.ok) {
                  if (response.status === 401 || response.status === 403) {
                    saveToken("");
                    setError("口令不正确，请重新输入。");
                  } else if (response.status === 503) {
                    setError("统计接口还没有设置 STATS_TOKEN。");
                  } else {
                    setError(data.error || "读取统计失败。");
                  }
                  showLogin();
                  return;
                }
                copyClicks.textContent = String(
                  (data.copy && data.copy.clicks) || 0
                );
                copyUnique.textContent = String(
                  (data.copy && data.copy.unique) || 0
                );
                enlistClicks.textContent = String(
                  (data.enlist && data.enlist.clicks) || 0
                );
                enlistUnique.textContent = String(
                  (data.enlist && data.enlist.unique) || 0
                );
                updated.textContent = data.updatedAt
                  ? "最近更新：" +
                    new Date(data.updatedAt).toLocaleString("zh-CN", {
                      hour12: false,
                    })
                  : "还没有点击记录";
                showDashboard();
              });
          })
          .catch(function () {
            setError("网络错误，暂时无法读取统计。");
            showLogin();
          });
      }

      form.addEventListener("submit", function (event) {
        event.preventDefault();
        var value = input.value.trim();
        if (!value) return;
        saveToken(value);
        load(value);
      });

      refresh.addEventListener("click", function () {
        load(readToken());
      });

      if (readToken()) load(readToken());
      else showLogin();
    })();
  </script>
</body>
</html>`;
