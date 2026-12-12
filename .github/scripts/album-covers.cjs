// See .github/workflows/album-covers.yml. Prints counts only, never links or names.
const fs = require("fs");
const sharp = require("sharp");
const { subtle } = globalThis.crypto;
const DIR = "albums";
const b64 = (u8) => Buffer.from(u8).toString("base64");
const unb64 = (s) => new Uint8Array(Buffer.from(s, "base64"));
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

async function openQueue(q, secret) {
  const jwk = JSON.parse(Buffer.from(secret.trim(), "base64").toString("utf8"));
  const priv = await subtle.importKey("jwk", jwk, { name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
  const epk = await subtle.importKey("jwk", q.epk, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const bits = await subtle.deriveBits({ name: "ECDH", public: epk }, priv, 256);
  const k = await subtle.importKey("raw", await subtle.digest("SHA-256", bits), "AES-GCM", false, ["decrypt"]);
  const pt = await subtle.decrypt({ name: "AES-GCM", iv: unb64(q.iv) }, k, unb64(q.data));
  return JSON.parse(new TextDecoder().decode(pt));
}

function coverUrl(html) {
  const unesc = (s) => s.replace(/&amp;/g, "&").replace(/\\u003d/g, "=").replace(/\\\//g, "/");
  let m = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)
       || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
  let u = m ? unesc(m[1]) : null;
  if (!u) { m = html.match(/https:\/\/lh3\.googleusercontent\.com\/pw\/[A-Za-z0-9_\-]+/); u = m ? m[0] : null; }
  if (!u) return null;
  return u.replace(/=[^\/=]*$/, "") + "=w320-h320-c";
}

// Link-preview crawlers get the og:image tag even when a browser-like request gets a
// page that builds itself with scripts, so try a few kinds of request in turn.
const AGENTS = [UA, "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)", "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)", "Twitterbot/1.0"];
const notes = []; // non-identifying details for the log: hosts, sizes, flags

async function pageCover(url, agent) {
  let page = await fetch(url, { redirect: "follow", headers: { "User-Agent": agent, "Accept-Language": "en-US,en;q=0.9", "Accept": "text/html,application/xhtml+xml" } });
  let html = page.ok ? await page.text() : "";
  // Short links can land on a page that only points to the album, with no redirect.
  if (page.ok && !coverUrl(html)) {
    const m = html.match(/https:\/\/photos\.google\.com\/share\/[A-Za-z0-9_\-]+(?:\?key=[A-Za-z0-9_\-]+)?/);
    if (m && m[0] !== url) { page = await fetch(m[0], { redirect: "follow", headers: { "User-Agent": agent, "Accept-Language": "en-US,en;q=0.9" } }); html = page.ok ? await page.text() : ""; }
  }
  const host = (() => { try { return new URL(page.url).host; } catch (e) { return "?"; } })();
  const src = page.ok ? coverUrl(html) : null;
  notes.push({ agent: agent.split(/[ \/]/)[0], host, status: page.status, size: html.length, ogImage: /og:image/i.test(html), lh3: (html.match(/lh3\.googleusercontent\.com/g) || []).length, found: !!src });
  return src;
}

async function getCover(url) {
  let src = null;
  for (const a of AGENTS) { src = await pageCover(url, a).catch((e) => { notes.push({ error: String(e.message).replace(/https?:\S+/g, "[link]") }); return null; }); if (src) break; }
  if (!src) throw new Error("no cover on page");
  const img = await fetch(src, { headers: { "User-Agent": UA } });
  if (!img.ok) throw new Error("image " + img.status);
  const buf = Buffer.from(await img.arrayBuffer());
  return sharp(buf).resize(160, 160, { fit: "cover" }).webp({ quality: 72 }).toBuffer();
}

(async () => {
  const qPath = DIR + "/covers-queue.enc.json";
  if (!fs.existsSync(qPath)) return console.log("No queue file.");
  const q = JSON.parse(fs.readFileSync(qPath, "utf8"));
  if (!q.data) return console.log("Queue is empty.");
  if (!process.env.COVERS_KEY) { console.log("The COVERS_KEY secret isn't set yet, so no covers were added."); process.exitCode = 1; return; }
  const job = await openQueue(q, process.env.COVERS_KEY);
  const ck = await subtle.importKey("raw", unb64(job.coversKey), "AES-GCM", false, ["encrypt", "decrypt"]);
  const cPath = DIR + "/covers.enc.json";
  let covers = { v: 1, items: {} };
  if (fs.existsSync(cPath)) {
    const box = JSON.parse(fs.readFileSync(cPath, "utf8"));
    covers = JSON.parse(new TextDecoder().decode(await subtle.decrypt({ name: "AES-GCM", iv: unb64(box.iv) }, ck, unb64(box.data))));
  }
  let added = 0, failed = 0, skipped = 0;
  const reasons = {};
  for (const it of job.items || []) {
    if (!it.h || !it.url) { skipped++; continue; }
    if (covers.items[it.h] && covers.items[it.h].i) { skipped++; continue; }
    try { covers.items[it.h] = { i: b64(await getCover(it.url)) }; added++; }
    catch (e) { failed++; const r = String(e.message).replace(/https?:\S+/g, "[link]"); reasons[r] = (reasons[r] || 0) + 1; }
  }
  if (added) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await subtle.encrypt({ name: "AES-GCM", iv }, ck, new TextEncoder().encode(JSON.stringify(covers)));
    fs.writeFileSync(cPath, JSON.stringify({ v: 1, alg: "AES-256-GCM", iv: b64(iv), data: b64(new Uint8Array(ct)) }) + "\n");
  }
  if (!failed) fs.writeFileSync(qPath, JSON.stringify({ v: 1, done: new Date().toISOString() }) + "\n");
  console.log(`Covers added: ${added}. Already had one: ${skipped}. Failed: ${failed}.`, failed ? JSON.stringify(reasons) : "");
  for (const n of notes) console.log("Request:", JSON.stringify(n));
  if (failed && !added) process.exitCode = 1;
})().catch((e) => { console.log("Cover job failed:", String(e.message).replace(/https?:\S+/g, "[link]")); process.exitCode = 1; });
