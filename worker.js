// Photo & Video to Direct URL — upload Worker
// Secrets (set in Cloudflare dashboard, never in this file):
//   UPLOAD_PASSWORD  - password you type on the site
//   IA_ACCESS_KEY    - Internet Archive S3 access key
//   IA_SECRET_KEY    - Internet Archive S3 secret key
// Optional variable:
//   ALLOWED_ORIGIN   - your GitHub Pages origin, e.g. https://username.github.io

const MAX_PHOTO = 10 * 1024 * 1024;
const MAX_VIDEO = 64 * 1024 * 1024;

function corsHeaders(env, request) {
  const origin = request.headers.get("Origin") || "";
  const allowed = env.ALLOWED_ORIGIN || "*";
  return {
    "Access-Control-Allow-Origin": allowed === "*" ? "*" : origin === allowed ? origin : allowed,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, X-File-Name, X-File-Kind, X-Provider",
    "Access-Control-Max-Age": "86400",
  };
}

function json(env, request, status, obj) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders(env, request) },
  });
}

function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const enc = new TextEncoder();
  const ba = enc.encode(a);
  const bb = enc.encode(b);
  let diff = ba.length ^ bb.length;
  const len = Math.max(ba.length, bb.length);
  for (let i = 0; i < len; i++) diff |= (ba[i % ba.length] || 0) ^ (bb[i % bb.length] || 0);
  return diff === 0 && ba.length === bb.length;
}

function authorized(env, request) {
  const header = request.headers.get("Authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  return Boolean(env.UPLOAD_PASSWORD) && timingSafeEqual(token, env.UPLOAD_PASSWORD);
}

function sanitizeFilename(raw, kind) {
  let name = "file";
  try { name = decodeURIComponent(raw || "file"); } catch { name = raw || "file"; }
  name = name.split(/[\\/]/).pop() || "file";
  const dot = name.lastIndexOf(".");
  let base = dot > 0 ? name.slice(0, dot) : name;
  let ext = dot > 0 ? name.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "") : "";
  base = base.normalize("NFKD").replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "file";
  if (!ext) ext = kind === "video" ? "mp4" : "jpg";
  return `${base}.${ext}`;
}

function makeIdentifier() {
  const rand = crypto.getRandomValues(new Uint8Array(6));
  const suffix = [...rand].map((b) => b.toString(36).padStart(2, "0")).join("").slice(0, 10);
  return `pvdu-${Date.now().toString(36)}-${suffix}`;
}


const tgFileCache = new Map();
let tgChannelId = null;

async function tgApi(env, method, params) {
  const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params || {}),
  });
  return res.json().catch(() => null);
}

async function detectChannelId(env) {
  if (env.TELEGRAM_CHANNEL_ID) return env.TELEGRAM_CHANNEL_ID;
  if (tgChannelId) return tgChannelId;
  const data = await tgApi(env, "getUpdates", {});
  const updates = (data && data.result) || [];
  for (const u of updates) {
    const chat = (u.channel_post && u.channel_post.chat) || (u.my_chat_member && u.my_chat_member.chat);
    if (chat && chat.type === "channel") { tgChannelId = String(chat.id); return tgChannelId; }
  }
  return null;
}

const MIME = { mp4:"video/mp4", webm:"video/webm", mov:"video/quicktime", mkv:"video/x-matroska", jpg:"image/jpeg", jpeg:"image/jpeg", png:"image/png", gif:"image/gif", webp:"image/webp" };

async function streamTelegram(env, request, url) {
  if (!env.TELEGRAM_BOT_TOKEN) return new Response("Not configured", { status: 500 });
  const parts = url.pathname.split("/").filter(Boolean);
  const fileId = decodeURIComponent(parts[1] || "");
  const filename = decodeURIComponent(parts[2] || "file.mp4");
  if (!fileId) return new Response("Not found", { status: 404 });
  let filePath = tgFileCache.get(fileId);
  if (!filePath) {
    const data = await tgApi(env, "getFile", { file_id: fileId });
    filePath = data && data.result && data.result.file_path;
    if (!filePath) return new Response("File not available", { status: 404 });
    tgFileCache.set(fileId, filePath);
    setTimeout(() => tgFileCache.delete(fileId), 50 * 60 * 1000);
  }
  const headers = {};
  const range = request.headers.get("Range");
  if (range) headers["Range"] = range;
  let res = await fetch(`https://api.telegram.org/file/bot${env.TELEGRAM_BOT_TOKEN}/${filePath}`, { headers });
  if (res.status === 404) {
    tgFileCache.delete(fileId);
    const data = await tgApi(env, "getFile", { file_id: fileId });
    const fp2 = data && data.result && data.result.file_path;
    if (!fp2) return new Response("File not available", { status: 404 });
    tgFileCache.set(fileId, fp2);
    res = await fetch(`https://api.telegram.org/file/bot${env.TELEGRAM_BOT_TOKEN}/${fp2}`, { headers });
  }
  const ext = filename.split(".").pop().toLowerCase();
  const out = new Headers();
  out.set("Content-Type", MIME[ext] || res.headers.get("Content-Type") || "application/octet-stream");
  out.set("Accept-Ranges", "bytes");
  out.set("Cache-Control", "public, max-age=86400");
  for (const h of ["Content-Length", "Content-Range"]) {
    const v = res.headers.get(h); if (v) out.set(h, v);
  }
  return new Response(res.body, { status: res.status, headers: out });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(env, request) });
    }
    if (url.pathname.startsWith("/stream/") && (request.method === "GET" || request.method === "HEAD")) {
      return streamTelegram(env, request, url);
    }
    if (request.method !== "POST") {
      return json(env, request, 405, { ok: false, error: "Method not allowed." });
    }
    if (!env.UPLOAD_PASSWORD) {
      return json(env, request, 500, { ok: false, error: "Server is not configured yet." });
    }
    if (!authorized(env, request)) {
      return json(env, request, 401, { ok: false, error: "Wrong password." });
    }
    if (url.pathname === "/verify") {
      return json(env, request, 200, { ok: true });
    }
    if (url.pathname !== "/upload") {
      return json(env, request, 404, { ok: false, error: "Not found." });
    }

    const rawProvider = request.headers.get("X-Provider");
    const provider = rawProvider === "archive" ? "archive" : rawProvider === "telegram" ? "telegram" : "catbox";
    if (provider === "archive" && (!env.IA_ACCESS_KEY || !env.IA_SECRET_KEY)) {
      return json(env, request, 500, { ok: false, error: "Server is not configured yet." });
    }
    const kind = request.headers.get("X-File-Kind") === "video" ? "video" : "photo";
    const filename = sanitizeFilename(request.headers.get("X-File-Name"), kind);
    const contentType = request.headers.get("Content-Type") || (kind === "video" ? "video/mp4" : "image/jpeg");
    const max = kind === "video" ? MAX_VIDEO : MAX_PHOTO;
    const declared = Number(request.headers.get("Content-Length") || 0);
    if (declared > max) {
      return json(env, request, 413, { ok: false, error: kind === "video" ? "Video is larger than 64 MB." : "Photo is larger than 10 MB." });
    }

    const body = await request.arrayBuffer();
    if (!body.byteLength) return json(env, request, 400, { ok: false, error: "Empty file." });
    if (body.byteLength > max) {
      return json(env, request, 413, { ok: false, error: kind === "video" ? "Video is larger than 64 MB." : "Photo is larger than 10 MB." });
    }

    if (provider === "telegram") {
      if (!env.TELEGRAM_BOT_TOKEN) return json(env, request, 500, { ok: false, error: "Telegram is not configured yet." });
      if (body.byteLength > 20 * 1024 * 1024) return json(env, request, 413, { ok: false, error: "Telegram limit is 20 MB per file." });
      const chatId = await detectChannelId(env);
      if (!chatId) return json(env, request, 502, { ok: false, error: "Telegram channel not found. Post a message in the channel, then try again." });
      const isVideo = kind === "video";
      const method = isVideo ? "sendVideo" : "sendDocument";
      const field = isVideo ? "video" : "document";
      let lastError = "no response";
      for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt) await new Promise((r) => setTimeout(r, 1500 * attempt));
        const form = new FormData();
        form.append("chat_id", chatId);
        if (isVideo) form.append("supports_streaming", "true");
        form.append(field, new Blob([body], { type: contentType }), filename);
        let tgRes = null;
        try {
          tgRes = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`,
            { method: "POST", body: form, signal: AbortSignal.timeout(180000) });
        } catch (e) { lastError = "network error (" + (e && e.name ? e.name : "fetch failed") + ")"; continue; }
        const tgText = await tgRes.text().catch(() => "");
        let tgData = null; try { tgData = JSON.parse(tgText); } catch {}
        const fileObj = tgData && tgData.result && (tgData.result.video || tgData.result.document);
        if (fileObj && fileObj.file_id) {
          return json(env, request, 200, { ok: true, filename, url: `${url.origin}/stream/${encodeURIComponent(fileObj.file_id)}/${encodeURIComponent(filename)}` });
        }
        lastError = "HTTP " + tgRes.status + ((tgData && tgData.description) ? " " + tgData.description : tgText ? " " + tgText.slice(0, 100) : "");
        if (tgRes.status >= 400 && tgRes.status < 500 && tgRes.status !== 429) break;
      }
      return json(env, request, 502, { ok: false, error: "Telegram upload failed: " + lastError });
    }

    if (provider === "catbox") {
      const form = new FormData();
      form.append("reqtype", "fileupload");
      if (env.CATBOX_USERHASH) form.append("userhash", env.CATBOX_USERHASH);
      form.append("fileToUpload", new Blob([body], { type: contentType }), filename);
      let catRes = null;
      try {
        catRes = await fetch("https://catbox.moe/user/api.php", { method: "POST", body: form, headers: { "User-Agent": "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36" } });
      } catch { catRes = null; }
      const catText = catRes ? (await catRes.text()).trim() : "";
      if (!catRes || !catRes.ok || !/^https:\/\/files\.catbox\.moe\//.test(catText)) {
        return json(env, request, 502, { ok: false, error: "Catbox upload failed: " + (catText.slice(0,120) || ("HTTP " + (catRes ? catRes.status : "no response"))) });
      }
      return json(env, request, 200, { ok: true, url: catText, filename });
    }

    const identifier = makeIdentifier();
    const title = filename.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ");
    const headers = {
      Authorization: `LOW ${env.IA_ACCESS_KEY}:${env.IA_SECRET_KEY}`,
      "Content-Type": contentType,
      "Content-Length": String(body.byteLength),
      "x-archive-auto-make-bucket": "1",
      "x-archive-meta-mediatype": kind === "video" ? "movies" : "image",
      "x-archive-meta-collection": "opensource_media",
      "x-archive-meta-subject": "photo video direct url",
      "x-archive-meta-title": `uri(${encodeURIComponent(title)})`,
      "x-archive-meta-description": "uri(Uploaded%20with%20Photo%20%26%20Video%20to%20Direct%20URL)",
      "x-archive-size-hint": String(body.byteLength),
    };

    let target = `https://s3.us.archive.org/${identifier}/${encodeURIComponent(filename)}`;
    let response = null;
    for (let hop = 0; hop < 6; hop++) {
      response = await fetch(target, { method: "PUT", headers, body, redirect: "manual" });
      if (![301, 302, 307, 308].includes(response.status)) break;
      const location = response.headers.get("Location");
      if (!location) break;
      const next = new URL(location, target);
      if (!/(^|\.)archive\.org$/.test(next.hostname)) {
        return json(env, request, 502, { ok: false, error: "Upload failed. Please try again." });
      }
      target = next.toString();
    }

    if (!response || response.status < 200 || response.status >= 300) {
      const status = response ? response.status : 502;
      return json(env, request, 502, {
        ok: false,
        error: status === 401 || status === 403
          ? "Storage keys were rejected. Check the Worker secrets."
          : "Upload failed. Please try again.",
      });
    }

    return json(env, request, 200, {
      ok: true,
      identifier,
      filename,
      url: `https://archive.org/download/${identifier}/${encodeURIComponent(filename)}`,
    });
  },
};
