const path = require("path");
const http = require("http");
const express = require("express");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  maxHttpBufferSize: 12 * 1024 * 1024 // до 12 МБ для фото/видео в чате
});

const PORT = process.env.PORT || 3000;
const MESSAGE_TTL_MS = 3 * 60 * 1000; // 3 минуты

// Отдаём статику (index.html, картинки .webp/.png и звуки .mp3)
app.use(express.static(path.join(__dirname)));

// Хранилище сообщений в памяти (живут 3 минуты)
let chatMessages = [];

function cleanupExpiredMessages() {
  const now = Date.now();
  chatMessages = chatMessages.filter((msg) => now - msg.createdAt < MESSAGE_TTL_MS);
}

// Чистим просроченные сообщения каждые 5 секунд
setInterval(cleanupExpiredMessages, 5000);

function isGifPayload(media) {
  if (!media) return false;
  const mime = String(media.mime || "").toLowerCase();
  const name = String(media.name || "").toLowerCase();
  const url = String(media.url || "").toLowerCase();
  if (mime === "image/gif" || mime.includes("gif")) return true;
  if (name.endsWith(".gif") || /\.gif(\?|#|$)/i.test(url)) return true;
  if (url.startsWith("data:image/gif")) return true;
  return false;
}

io.on("connection", (socket) => {
  cleanupExpiredMessages();
  // Отправляем новичку все сообщения, которым меньше 3 минут
  socket.emit("chat:history", {
    messages: chatMessages,
    ttlMs: MESSAGE_TTL_MS
  });

  socket.on("chat:send", (payload, ack) => {
    cleanupExpiredMessages();

    const nickRaw = typeof payload?.nick === "string" ? payload.nick.trim() : "";
    const textRaw = typeof payload?.text === "string" ? payload.text.trim() : "";
    const media = payload?.media || null;

    if (media && isGifPayload(media)) {
      if (typeof ack === "function") {
        ack({ ok: false, error: "GIF запрещены в всемирном чате!" });
      }
      return;
    }

    let safeMedia = null;
    if (media && typeof media === "object") {
      const mime = String(media.mime || "");
      const isImage = mime.startsWith("image/") && mime !== "image/gif";
      const isVideo = mime.startsWith("video/");

      if (typeof media.dataUrl === "string" && media.dataUrl.startsWith("data:") && (isImage || isVideo)) {
        if (!media.dataUrl.startsWith("data:image/gif")) {
          safeMedia = {
            kind: isVideo ? "video" : "image",
            mime,
            name: String(media.name || "media").slice(0, 80),
            dataUrl: media.dataUrl
          };
        }
      } else if (typeof media.url === "string" && /^https?:\/\//i.test(media.url.trim())) {
        const cleanUrl = media.url.trim();
        if (!/\.gif(\?|#|$)/i.test(cleanUrl)) {
          const looksVideo = /\.(mp4|webm|ogg|mov)(\?|#|$)/i.test(cleanUrl);
          safeMedia = {
            kind: looksVideo ? "video" : "image",
            mime: looksVideo ? "video/mp4" : "image/jpeg",
            name: "link",
            url: cleanUrl
          };
        }
      }
    }

    if (!textRaw && !safeMedia) {
      if (typeof ack === "function") {
        ack({ ok: false, error: "Введите текст или прикрепите картинку/видео (кроме GIF)." });
      }
      return;
    }

    const msg = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      nick: (nickRaw || "Игрок").slice(0, 24),
      text: textRaw.slice(0, 500),
      media: safeMedia,
      createdAt: Date.now()
    };

    chatMessages.push(msg);
    io.emit("chat:message", msg);

    if (typeof ack === "function") {
      ack({ ok: true });
    }
  });
});

server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});