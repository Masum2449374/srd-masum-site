import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import worker from "../worker/_worker.js";

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const ORIGIN = "https://srdmasum.bbroot.com";

const kv = () => {
  const store = new Map();
  return {
    store,
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async put(k, v) { store.set(k, String(v)); },
    async list({ prefix }) {
      return { keys: [...store.keys()].filter((n) => n.startsWith(prefix)).map((name) => ({ name })) };
    },
  };
};

const db = () => ({
  prepare() {
    return {
      bind() { return this; },
      async first() { return { n: 0 }; },
      async run() { return { meta: { changes: 1 } }; },
      async all() { return { results: [] }; },
    };
  },
  async batch() { return []; },
});

const fetchWorker = (path, { method = "GET", headers = {}, body, env = {} } = {}) =>
  worker.fetch(new Request(ORIGIN + path, { method, headers, body }), env, {});

test("Owner token is not stored in localStorage and chat uses cookie credentials", () => {
  const chat = read("src/components/ChatPanel.jsx");
  const call = read("src/components/MiraCall.jsx");
  const owner = read("src/lib/owner.js");
  const workerSrc = read("worker/_worker.js");
  assert.doesNotMatch(chat, /localStorage\.(get|set|remove)Item\(["']srd-mira-owner/);
  assert.doesNotMatch(call, /localStorage\.(get|set|remove)Item\(["']srd-mira-owner/);
  assert.doesNotMatch(chat, /owner:\s*getOwner/);
  assert.doesNotMatch(call, /owner:\s*ownerTok/);
  assert.match(chat, /credentials:\s*"same-origin"/);
  assert.match(call, /credentials:\s*"same-origin"/);
  assert.match(owner, /srd-mira-owner/);
  assert.match(workerSrc, /HttpOnly; Secure; SameSite=Strict/);
  assert.match(workerSrc, /OWNER_COOKIE = "srd_own"/);
  assert.doesNotMatch(workerSrc, /ownerToken/);
  assert.doesNotMatch(workerSrc, /body\?\.owner/);
});

test("Ad iframes are sandboxed without same-origin or top navigation", () => {
  const slot = read("src/components/AdSlot.jsx");
  assert.match(slot, /sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"/);
  assert.doesNotMatch(slot, /allow-same-origin/);
  assert.doesNotMatch(slot, /allow-top-navigation/);
  assert.match(slot, /e\.source !== frame\.current\?\.contentWindow/);
  assert.match(slot, /e\.origin !== "null"/);
  for (const file of ["b320", "b300", "b728", "native"]) {
    const html = read(`public/ads/${file}.html`);
    assert.match(html, /parent\.postMessage\(\{srdAd:slot,filled:f,h:h\},"\*"\)/);
    assert.doesNotMatch(html, /postMessage\([^)]*location\.origin/);
  }
});

test("STT worker no longer logs transcript text", () => {
  const src = read("worker/_worker.js");
  assert.doesNotMatch(src, /TEMP debug/);
  assert.doesNotMatch(src, /text: text\.slice\(0,\s*200\)/);
  assert.doesNotMatch(src, /stt: out\.src/);
});

test("Package manifest drops unused react-router-dom and pins font packages", () => {
  const pkg = JSON.parse(read("package.json"));
  const lock = JSON.parse(read("package-lock.json"));
  assert.equal(pkg.dependencies["react-router-dom"], undefined);
  assert.equal(pkg.dependencies["@fontsource/archivo-black"], "5.3.0");
  assert.equal(pkg.dependencies["@fontsource/dm-sans"], "5.3.0");
  assert.equal(pkg.dependencies["@fontsource/ibm-plex-mono"], "5.3.0");
  assert.match(pkg.devDependencies.vite, /^[\^~]?5\./);
  assert.equal(pkg.devDependencies.wrangler, "4.177.0");
  assert.match(String(pkg.devDependencies.sharp), /^[\^~]?0\.35\./);
  assert.equal(lock.packages[""].dependencies["react-router-dom"], undefined);
  assert.equal(lock.packages["node_modules/@fontsource/archivo-black"].version, "5.3.0");
  const sources = ["src", "index.html"].flatMap((p) => {
    const st = fs.statSync(new URL(`../${p}`, import.meta.url));
    if (st.isFile()) return [read(p)];
    return fs.readdirSync(new URL(`../${p}`, import.meta.url), { recursive: true })
      .filter((f) => /\.(js|jsx|css|html)$/.test(f))
      .map((f) => read(`${p}/${f}`));
  }).join("\n");
  assert.doesNotMatch(sources, /react-router-dom/);
});

test("/go redirects include HSTS and framing protections", async () => {
  for (const path of ["/go", "/go/"]) {
    const r = await fetchWorker(path);
    assert.equal(r.status, 302);
    assert.equal(r.headers.get("location"), "https://auctionr.org/4/1634ebe4a29898706c5e5062103a2477");
    assert.equal(r.headers.get("strict-transport-security"), "max-age=31536000; includeSubDomains");
    assert.equal(r.headers.get("x-frame-options"), "DENY");
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    assert.equal(r.headers.get("cross-origin-opener-policy"), "same-origin-allow-popups");
    assert.equal(r.headers.get("cross-origin-resource-policy"), "same-origin");
  }
});

test("HTML responses get a nonce CSP without broad https: script/connect/frame wildcards", async () => {
  const env = {
    ASSETS: {
      async fetch() {
        return new Response("<!doctype html><html><head><script>window.__t=1</script></head><body></body></html>", {
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      },
    },
  };
  const r = await fetchWorker("/", { env });
  const csp = r.headers.get("content-security-policy") || "";
  const html = await r.text();
  const nonce = (/script-src 'nonce-([0-9a-f]+)'/.exec(csp) || [])[1];
  assert.ok(nonce);
  assert.match(csp, /'strict-dynamic'/);
  assert.match(csp, /https:\/\/www\.googletagmanager\.com/);
  assert.match(csp, /https:\/\/static\.cloudflareinsights\.com/);
  assert.match(csp, /https:\/\/cdn\.jsdelivr\.net/);
  assert.match(csp, /https:\/\/www\.youtube-nocookie\.com/);
  assert.doesNotMatch(csp, /script-src[^;]*\shttps:(?:\s|;|$)/);
  assert.doesNotMatch(csp, /connect-src[^;]*\shttps:(?:\s|;|$)/);
  assert.doesNotMatch(csp, /frame-src[^;]*\shttps:(?:\s|;|$)/);
  assert.match(html, new RegExp(`<script nonce="${nonce}">`));
  assert.equal(r.headers.get("cross-origin-opener-policy"), "same-origin-allow-popups");
  assert.equal(r.headers.get("cross-origin-resource-policy"), "same-origin");
});

test("Audio and assetlinks stay cross-origin readable", async () => {
  const env = {
    ASSETS: {
      async fetch() {
        return new Response("ID3", { headers: { "content-type": "audio/mpeg", "access-control-allow-origin": "*" } });
      },
    },
  };
  const audio = await worker.fetch(new Request(ORIGIN + "/audio/laal-dupatta.mp3"), env, {});
  assert.equal(audio.headers.get("cross-origin-resource-policy"), "cross-origin");
  assert.equal(audio.headers.get("access-control-allow-origin"), "*");
  const links = await fetchWorker("/.well-known/assetlinks.json", { env });
  assert.equal(links.status, 200);
  assert.equal(links.headers.get("cross-origin-resource-policy"), "cross-origin");
  assert.equal(links.headers.get("access-control-allow-origin"), "*");
});

test("/api/chat requires matching Origin or Referer", async () => {
  const env = { BENPAY_API_KEY: "test-key" };
  const body = JSON.stringify({ messages: [{ role: "user", content: "hello there friend" }] });
  const missing = await fetchWorker("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body, env });
  assert.equal(missing.status, 403);
  const foreign = await fetchWorker("/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://evil.example" },
    body,
    env,
  });
  assert.equal(foreign.status, 403);
  const referer = await fetchWorker("/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json", referer: ORIGIN + "/" },
    body,
    env: {},
  });
  assert.equal(referer.status, 503);
});

test("POST /api/visits requires same-origin and rate-limits by IP", async () => {
  const VISITS = kv();
  const env = { VISITS };
  const denied = await fetchWorker("/api/visits", { method: "POST", env });
  assert.equal(denied.status, 403);
  const ok = await fetchWorker("/api/visits", {
    method: "POST",
    headers: { origin: ORIGIN, "cf-connecting-ip": "203.0.113.9" },
    env,
  });
  assert.equal(ok.status, 200);
  const data = await ok.json();
  assert.equal(data.counted, true);
  assert.equal(data.count, 1);
  let last;
  for (let i = 0; i < 21; i++) {
    last = await fetchWorker("/api/visits", {
      method: "POST",
      headers: { origin: ORIGIN, "cf-connecting-ip": "203.0.113.10" },
      env,
    });
  }
  assert.equal(last.status, 429);
});

test("Owner login sets an HttpOnly cookie and song-requests accepts that cookie", async () => {
  const env = { BENPAY_API_KEY: "k", OWNER_PASSCODE: "secret-pass", DB: db(), VISITS: kv() };
  const login = await fetchWorker("/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, "cf-connecting-ip": "203.0.113.20" },
    body: JSON.stringify({ messages: [{ role: "user", content: "secret-pass" }] }),
    env,
  });
  assert.equal(login.status, 200);
  const payload = await login.json();
  assert.equal(payload.owner, true);
  assert.equal(payload.ownerToken, undefined);
  const cookie = login.headers.get("set-cookie") || "";
  assert.match(cookie, /^srd_own=\d{13}\.[0-9a-f]{64}; Path=\/; HttpOnly; Secure; SameSite=Strict; Max-Age=2592000$/);

  const token = cookie.split(";")[0].slice("srd_own=".length);
  const listed = await fetchWorker("/api/song-requests", { headers: { cookie: `srd_own=${token}` }, env });
  assert.equal(listed.status, 200);
  assert.deepEqual(await listed.json(), { requests: [] });

  const denied = await fetchWorker("/api/song-requests", { env });
  assert.equal(denied.status, 401);

  const chatOwner = await fetchWorker("/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, cookie: `srd_own=${token}`, "cf-connecting-ip": "203.0.113.21" },
    body: JSON.stringify({ messages: [{ role: "user", content: "logout" }] }),
    env,
  });
  assert.equal(chatOwner.status, 200);
  const out = await chatOwner.json();
  assert.equal(out.logout, true);
  assert.match(chatOwner.headers.get("set-cookie") || "", /srd_own=; Path=\/; HttpOnly; Secure; SameSite=Strict; Max-Age=0/);
});

test("Legacy Bearer owner token is accepted once and upgraded to the cookie", async () => {
  const env = { BENPAY_API_KEY: "k", OWNER_PASSCODE: "secret-pass", DB: db(), VISITS: kv() };
  const login = await fetchWorker("/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, "cf-connecting-ip": "203.0.113.30" },
    body: JSON.stringify({ messages: [{ role: "user", content: "secret-pass" }] }),
    env,
  });
  const token = (login.headers.get("set-cookie") || "").split(";")[0].slice("srd_own=".length);
  const migrated = await fetchWorker("/api/song-requests", {
    headers: { authorization: `Bearer ${token}` },
    env,
  });
  assert.equal(migrated.status, 200);
  assert.match(migrated.headers.get("set-cookie") || "", /^srd_own=/);
});
