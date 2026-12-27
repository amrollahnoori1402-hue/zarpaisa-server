
const express = require("express");
const multer = require("multer");

const app = express();
const PORT = process.env.PORT || 3000;

const BOT_TOKEN = process.env.BOT_TOKEN;
const ADMIN_CHAT_ID = process.env.ADMIN_CHAT_ID;

app.use(express.json());

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }
});

app.get("/", (req, res) => {
  res.send("ZarPaisa Server is running!");
});

app.get("/health", (req, res) => {
  res.json({ status: "ok" });
});

// دریافت شناسه چت مدیر از پیام تلگرام
async function telegramListener() {
  if (!BOT_TOKEN) {
    console.log("BOT_TOKEN is not configured");
    return;
  }

  let offset = 0;

  while (true) {
    try {
      const response = await fetch(
        `https://api.telegram.org/bot${BOT_TOKEN}/getUpdates?offset=${offset}&timeout=25`
      );

      const data = await response.json();

      if (data.ok && data.result) {
        for (const update of data.result) {
          offset = update.update_id + 1;

          const message = update.message;
          if (!message || !message.chat) continue;

          if (
            message.chat.type === "private" &&
            message.text === "/start"
          ) {
            console.log("Telegram chat ID:", message.chat.id);

            await fetch(
              `https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  chat_id: message.chat.id,
                  text: "ربات زرپیسه فعال است."
                })
              }
            );
          }
        }
      }
    } catch (error) {
      console.log("Telegram connection error:", error.message);
      await new Promise(resolve => setTimeout(resolve, 5000));
    }
  }
}

// ارسال فایل سایت به تلگرام مدیر
app.post("/upload", upload.single("file"), async (req, res) => {
  try {
    if (!BOT_TOKEN || !ADMIN_CHAT_ID) {
      return res.status(500).json({
        error: "Telegram settings are incomplete"
      });
    }

    if (!req.file) {
      return res.status(400).json({
        error: "No file received"
      });
    }

    const form = new FormData();

    form.append("chat_id", ADMIN_CHAT_ID);
    form.append(
      "document",
      new Blob([req.file.buffer], {
        type: req.file.mimetype
      }),
      req.file.originalname
    );

    form.append("caption", "فایل جدید از سایت زرپیسه");

    const telegramResponse = await fetch(
      `https://api.telegram.org/bot${BOT_TOKEN}/sendDocument`,
      {
        method: "POST",
        body: form
      }
    );

    const result = await telegramResponse.json();

    if (!result.ok) {
      console.error("Telegram rejected upload:", result.description);
      return res.status(502).json({
        error: "Telegram could not receive the file"
      });
    }

    res.json({
      success: true,
      message: "File sent successfully"
    });

  } catch (error) {
    console.error(error);
    res.status(500).json({
      error: "Upload failed"
    });
  }
});

app.listen(PORT, () => {
  console.log(`ZarPaisa server running on port ${PORT}`);
  telegramListener();
});
