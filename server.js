
const MAX_FILE_SIZE = 10 * 1024 * 1024;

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

    if (url.pathname === "/" && request.method === "GET") {
      return new Response("ZarPaisa Server is running!");
    }

    if (url.pathname === "/health" && request.method === "GET") {
      return Response.json({ status: "ok" });
    }

    // Telegram webhook
    if (url.pathname === "/telegram" && request.method === "POST") {
      if (
        env.WEBHOOK_SECRET &&
        request.headers.get("X-Telegram-Bot-Api-Secret-Token")
          !== env.WEBHOOK_SECRET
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
          text:
            "ربات زرپیسه فعال است.\n" +
            "شناسه چت شما: " + message.chat.id
        });
      }

      return Response.json({ ok: true });
    }

    // Upload file to Telegram admin
    if (url.pathname === "/upload" && request.method === "POST") {
      if (!env.BOT_TOKEN || !env.ADMIN_CHAT_ID) {
        return Response.json(
          { error: "Telegram settings are incomplete" },
          { status: 500 }
        );
      }

      if (
        env.UPLOAD_SECRET &&
        request.headers.get("X-Upload-Secret") !== env.UPLOAD_SECRET
      ) {
        return Response.json(
          { error: "Unauthorized" },
          { status: 401 }
        );
      }

      try {
        const form = await request.formData();
        const file = form.get("file");

        if (!file || typeof file === "string") {
          return Response.json(
            { error: "No file received" },
            { status: 400 }
          );
        }

        if (file.size > MAX_FILE_SIZE) {
          return Response.json(
            { error: "File is larger than 10 MB" },
            { status: 413 }
          );
        }

        const telegramForm = new FormData();
        telegramForm.append("chat_id", env.ADMIN_CHAT_ID);
        telegramForm.append(
          "document",
          file,
          file.name || "upload"
        );
        telegramForm.append(
          "caption",
          "فایل جدید از سایت زرپیسه"
        );

        const result = await telegram(
          env,
          "sendDocument",
          telegramForm
        );

        if (!result.ok) {
          return Response.json(
            { error: "Telegram could not receive the file" },
            { status: 502 }
          );
        }

        return Response.json({
          success: true,
          message: "File sent successfully"
        });

      } catch (error) {
        return Response.json(
          { error: "Upload failed" },
          { status: 500 }
        );
      }
    }

    return new Response("Not Found", { status: 404 });
  }
};
