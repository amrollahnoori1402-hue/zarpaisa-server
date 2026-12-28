const corsHeaders = (origin) => ({
  "Access-Control-Allow-Origin": origin || "null",
  "Access-Control-Allow-Methods": "POST, OPTIONS, GET",
  "Access-Control-Allow-Headers": "Content-Type, X-Upload-Secret",
  "Vary": "Origin"
});

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers }
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";
    const allowedOrigin = env.SITE_ORIGIN || "";
    const isPublicHealth = request.method === "GET" && ["/", "/health"].includes(url.pathname);
    const isTelegram = url.pathname === "/telegram" && request.method === "POST";

    if (request.method === "OPTIONS") {
      if (!allowedOrigin || origin !== allowedOrigin) return new Response(null, { status: 403 });
      return new Response(null, { status: 204, headers: corsHeaders(allowedOrigin) });
    }

    if (isPublicHealth) {
      return url.pathname === "/health"
        ? json({ ok: true, service: "ZarPaisa server" })
        : new Response("ZarPaisa server is running.", { status: 200 });
    }

    if (isTelegram) {
      const headerSecret = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
      const querySecret = url.searchParams.get("secret");
      if (env.WEBHOOK_SECRET && headerSecret !== env.WEBHOOK_SECRET && querySecret !== env.WEBHOOK_SECRET) {
        return json({ error: "Unauthorized" }, 401);
      }
      const update = await request.json().catch(() => null);
      const chatId = update?.message?.chat?.id;
      const text = update?.message?.text || "";
      if (chatId && text.startsWith("/start")) {
        await telegram(env, "sendMessage", {
          chat_id: chatId,
          text: "ربات زرپیسه فعال است. خوش آمدید!"
        });
      }
      return json({ ok: true });
    }

    if (url.pathname === "/support" && request.method === "POST") {
      if (!allowedOrigin || origin !== allowedOrigin) return json({ error: "Origin not allowed" }, 403);
      const data = await request.json().catch(() => null);
      const contact = String(data?.contact || "").trim().slice(0, 120);
      const message = String(data?.message || "").trim().slice(0, 2000);
      if (!contact || !message) return json({ error: "Contact and message are required" }, 400);
      if (!env.BOT_TOKEN || !env.ADMIN_CHAT_ID) return json({ error: "Server is not configured" }, 500);
      const text = "پیام جدید پشتیبانی زرپیسه\n\nراه تماس: " + contact + "\n\nپیام:\n" + message;
      const sent = await telegram(env, "sendMessage", {
        chat_id: env.ADMIN_CHAT_ID,
        text
      });
      if (!sent.ok) return json({ error: "Telegram delivery failed" }, 502);
      return json({ ok: true });
    }

    if (url.pathname === "/upload" && request.method === "POST") {
      if (!allowedOrigin || origin !== allowedOrigin) return json({ error: "Origin not allowed" }, 403);
      if (!env.UPLOAD_SECRET || request.headers.get("X-Upload-Secret") !== env.UPLOAD_SECRET) {
        return json({ error: "Unauthorized" }, 401);
      }
      const form = await request.formData().catch(() => null);
      const file = form?.get("file");
      if (!(file instanceof File)) return json({ error: "File field is required" }, 400);
      if (file.size > 10 * 1024 * 1024) return json({ error: "File is too large (10 MB max)" }, 413);
      const body = new FormData();
      body.set("chat_id", env.ADMIN_CHAT_ID);
      body.set("document", file, file.name || "upload");
      const response = await fetch("https://api.telegram.org/bot" + env.BOT_TOKEN + "/sendDocument", {
        method: "POST",
        body
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok) return json({ error: "Telegram upload failed" }, 502);
      return json({ ok: true });
    }

    return json({ error: "Not found" }, 404);
  }
};

async function telegram(env, method, payload) {
  const response = await fetch("https://api.telegram.org/bot" + env.BOT_TOKEN + "/" + method, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  return await response.json().catch(() => ({ ok: false }));
}
