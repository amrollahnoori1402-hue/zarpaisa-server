
const MAX_FILE_SIZE = 10 * 1024 * 1024;

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...headers
    }
  });
}

async function telegram(env, method, body) {
  const response = await fetch(
    `https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`,
    {
      method: "POST",
      body: body instanceof FormData ? body : JSON.stringify(body),
      headers: body instanceof FormData
        ? {}
        : { "Content-Type": "application/json" }
    }
  );
  return response.json();
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";
    const allowedOrigin = env.SITE_ORIGIN || "";

    const cors = {
      "Access-Control-Allow-Origin": allowedOrigin,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, X-Upload-Secret",
      "Vary": "Origin"
    };

    if (request.method === "OPTIONS") {
      if (!allowedOrigin || origin !== allowedOrigin) {
        return new Response(null, { status: 403 });
      }
      return new Response(null, { status: 204, headers: cors });
    }

    if (url.pathname === "/" && request.method === "GET") {
      return new Response("ZarPaisa Server is running!");
    }

    if (url.pathname === "/health" && request.method === "GET") {
      return json({ status: "ok" });
    }

    // Telegram webhook
    if (url.pathname === "/telegram" && request.method === "POST") {
      if (
        env.WEBHOOK_SECRET &&
        request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET
      ) {
        return new Response("Unauthorized", { status: 401 });
      }

      const update = await request.json();
      const message = update.message;

      if (
        message?.chat?.type === "private" &&
        message.text === "/start"
      ) {
        await telegram(env, "sendMessage", {
          chat_id: message.chat.id,
          text: "ربات زرپیسه فعال است.\nشناسه چت شما: " + message.chat.id
        });
      }

      return json({ ok: true });
    }

    // Support messages
    if (url.pathname === "/support" && request.method === "POST") {
      if (!allowedOrigin || origin !== allowedOrigin) {
        return json({ error: "Origin not allowed" }, 403, cors);
      }

      if (!env.BOT_TOKEN || !env.ADMIN_CHAT_ID) {
        return json({ error: "Server settings incomplete" }, 500, cors);
      }

      try {
        const data = await request.json();
        const contact = String(data.contact || "").trim().slice(0, 120);
        const message = String(data.message || "").trim().slice(0, 2000);

        if (!contact || !message) {
          return json({ error: "Contact and message required" }, 400, cors);
        }

        const result = await telegram(env, "sendMessage", {
          chat_id: env.ADMIN_CHAT_ID,
          text: "پیام جدید پشتیبانی زرپیسه\n\nراه تماس: " +
            contact + "\n\nپیام:\n" + message
        });

        if (!result.ok) {
          return json({ error: "Telegram delivery failed" }, 502, cors);
        }

        return json({ ok: true }, 200, cors);
      } catch (error) {
        return json({ error: "Support request failed" }, 500, cors);
      }
    }

    // Upload files to Telegram admin
    if (url.pathname === "/upload" && request.method === "POST") {
      if (!allowedOrigin || origin !== allowedOrigin) {
        return json({ error: "Origin not allowed" }, 403, cors);
      }

      if (!env.UPLOAD_SECRET ||
          request.headers.get("X-Upload-Secret") !== env.UPLOAD_SECRET) {
        return json({ error: "Unauthorized" }, 401, cors);
      }

      try {
        const form = await request.formData();
        const file = form.get("file");

        if (!file || typeof file === "string") {
          return json({ error: "No file received" }, 400, cors);
        }

        if (file.size > MAX_FILE_SIZE) {
          return json({ error: "File too large" }, 413, cors);
        }

        const telegramForm = new FormData();
        telegramForm.append("chat_id", env.ADMIN_CHAT_ID);
        telegramForm.append("document", file, file.name || "upload");

        const result = await telegram(env, "sendDocument", telegramForm);

        if (!result.ok) {
          return json({ error: "Telegram upload failed" }, 502, cors);
        }

        return json({ success: true }, 200, cors);
      } catch (error) {
        return json({ error: "Upload failed" }, 500, cors);
      }
    }

    return json({ error: "Not Found" }, 404);
  }
};
