// =====================================================
// server.js（完全版・AI採点 + 掲示板 + サーバー機能 + 画像投稿）
// =====================================================

require("dotenv").config();

const express = require("express");
const fs = require("fs");
const path = require("path");
const fetch = require("node-fetch");
const crypto = require("crypto");
const multer = require("multer");

const app = express();
const PORT = 3000;

app.use(express.json({ limit: "20mb" }));
app.use(express.static("public"));

// =====================================================
// JSON utils
// =====================================================
function loadJSON(file, def) {
  try {
    if (!fs.existsSync(file)) return def;
    const txt = fs.readFileSync(file, "utf8").trim();
    if (!txt) return def;
    return JSON.parse(txt);
  } catch {
    return def;
  }
}
function saveJSON(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

// =====================================================
// 画像アップロード設定（public/uploads）
// =====================================================
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      cb(null, "public/uploads");
    },
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname);
      const name = crypto.randomUUID() + ext;
      cb(null, name);
    }
  })
});

// =====================================================
// JSON ファイル
// =====================================================
const postsFile = "./posts.json";
const usersFile = "./users.json";
const scoreFile = "./score.json";
const serversFile = "./servers.json";

if (!fs.existsSync(postsFile)) saveJSON(postsFile, []);
if (!fs.existsSync(usersFile)) saveJSON(usersFile, []);
if (!fs.existsSync(scoreFile)) saveJSON(scoreFile, []);
if (!fs.existsSync(serversFile)) {
  saveJSON(serversFile, [
    { id: "general", name: "メインサーバー" }
  ]);
}
// =====================================================
// ★ メイン掲示板（index.html）
// =====================================================

// 投稿一覧
app.get("/api/posts", (_, res) => {
  res.json(loadJSON(postsFile, []));
});

// 投稿追加
app.post("/api/posts", (req, res) => {
  const posts = loadJSON(postsFile, []);

  const newPost = {
    id: crypto.randomUUID(),
    name: req.body.name,
    text: req.body.text,
    image: req.body.image || null,
    date: new Date().toLocaleString(),
    likes: 0,
    replies: []
  };

  posts.unshift(newPost);
  saveJSON(postsFile, posts);

  res.json({ ok: true, post: newPost });
});

// いいね（1方向）
app.post("/api/like", (req, res) => {
  const posts = loadJSON(postsFile, []);
  const p = posts.find(x => x.id === req.body.id);
  if (p) p.likes++;
  saveJSON(postsFile, posts);
  res.json({ ok: true });
});

// 返信
app.post("/api/reply", (req, res) => {
  const posts = loadJSON(postsFile, []);
  const p = posts.find(x => x.id === req.body.postId);

  if (!p) return res.json({ ok: false });

  p.replies.push({
    id: crypto.randomUUID(),
    name: req.body.reply.name,
    text: req.body.reply.text,
    date: new Date().toLocaleString()
  });

  saveJSON(postsFile, posts);
  res.json({ ok: true });
});

// 削除
app.post("/api/delete", (req, res) => {
  let posts = loadJSON(postsFile, []);
  const { id, replyId } = req.body;

  if (replyId) {
    const p = posts.find(x => x.id === id);
    if (!p) return res.json({ ok: false });

    p.replies = p.replies.filter(r => r.id !== replyId);
    saveJSON(postsFile, posts);
    return res.json({ ok: true });
  }

  posts = posts.filter(x => x.id !== id);
  saveJSON(postsFile, posts);

  res.json({ ok: true });
});
// =====================================================
// ★ 画像アップロード API（board.html 用）
// =====================================================
app.post("/api/upload", upload.single("image"), (req, res) => {
  if (!req.file) return res.status(400).json({ ok: false });

  const url = "/uploads/" + req.file.filename;
  res.json({ ok: true, url });
});

// =====================================================
// ★ AI採点（英検ライティング） gemini-2.0-flash
// =====================================================
app.post("/api/gradeWriting", async (req, res) => {
  const { text, level } = req.body;

  if (!text || !text.trim()) {
    return res.json({
      content: 0, organization: 0, vocabulary: 0, grammar: 0, total: 0,
      comment_en: "No essay submitted.",
      comment_ja: "エッセイが入力されていません。",
      modelAnswer: "N/A"
    });
  }

  const levelStyle = {
    "5": 20, "4": 25, "3": 30,
    "Pre2": 40, "2": 50, "Pre1": 60, "1": 70
  };

  const targetWords = levelStyle[level] || 30;

  const prompt = `
You are an official EIKEN writing examiner.
Return ONLY pure JSON.

modelAnswer must be about ${targetWords} words.

FORMAT:
{
  "content": number,
  "organization": number,
  "vocabulary": number,
  "grammar": number,
  "comment_en": "string",
  "comment_ja": "string",
  "modelAnswer": "string"
}

Essay:
${text}
`;

  try {
    const apiURL =
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${process.env.GEMINI_API_KEY}`;

    const response = await fetch(apiURL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }]
      })
    });

    const data = await response.json();
    let raw = data.candidates?.[0]?.content?.parts?.[0]?.text || "";

    raw = raw.replace(/```json/gi, "").replace(/```/g, "").trim();
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");

    if (start === -1 || end === -1) throw new Error("JSON missing");

    const json = JSON.parse(raw.slice(start, end + 1));

    const total =
      (json.content ?? 0) +
      (json.organization ?? 0) +
      (json.vocabulary ?? 0) +
      (json.grammar ?? 0);

    res.json({
      content: json.content ?? 0,
      organization: json.organization ?? 0,
      vocabulary: json.vocabulary ?? 0,
      grammar: json.grammar ?? 0,
      total,
      comment_en: json.comment_en ?? "",
      comment_ja: json.comment_ja ?? "",
      modelAnswer: json.modelAnswer ?? "N/A"
    });

  } catch (e) {
    console.error("AI error:", e);
    res.json({
      content: 0, organization: 0, vocabulary: 0, grammar: 0, total: 0,
      comment_en: "AI scoring failed.",
      comment_ja: "AI採点に失敗しました。",
      modelAnswer: "N/A"
    });
  }
});
// =====================================================
// ★ サーバー別 掲示板
// =====================================================

// 一覧
app.get("/api/servers", (_, res) => {
  res.json(loadJSON(serversFile, []));
});

// 作成
app.post("/api/servers", (req, res) => {
  const name = req.body.name.trim();
  const id = name.replace(/\s+/g, "_");

  let servers = loadJSON(serversFile, []);

  if (servers.find(s => s.id === id)) {
    return res.status(400).json({ error: "既に存在します" });
  }

  servers.push({ id, name });
  saveJSON(serversFile, servers);
  saveJSON(`posts_${id}.json`, []);

  res.json({ ok: true });
});

// 投稿取得
app.get("/api/posts/:serverId", (req, res) => {
  const file = `posts_${req.params.serverId}.json`;
  if (!fs.existsSync(file)) saveJSON(file, []);
  res.json(loadJSON(file, []));
});

// 投稿追加（画像対応）
app.post("/api/posts/:serverId", (req, res) => {
  const file = `posts_${req.params.serverId}.json`;
  if (!fs.existsSync(file)) saveJSON(file, []);

  const posts = loadJSON(file, []);

  const post = {
    id: crypto.randomUUID(),
    name: req.body.name,
    text: req.body.text,
    image: req.body.image || null,
    date: new Date().toLocaleString(),
    likes: 0,
    replies: []
  };

  posts.push(post);
  saveJSON(file, posts);

  res.json({ ok: true, post });
});

// トグルいいね
app.post("/api/posts/like/:serverId", (req, res) => {
  const file = `posts_${req.params.serverId}.json`;
  let posts = loadJSON(file, []);
  const { id, diff } = req.body;

  const p = posts.find(x => x.id === id);
  if (!p) return res.status(404).json({ ok: false });

  p.likes = (typeof p.likes === "number" ? p.likes : 0) + diff;
  if (p.likes < 0) p.likes = 0;

  saveJSON(file, posts);
  res.json({ ok: true });
});

// 返信
app.post("/api/posts/reply/:serverId", (req, res) => {
  const file = `posts_${req.params.serverId}.json`;
  const posts = loadJSON(file, []);
  const p = posts.find(x => x.id === req.body.postId);

  if (!p) return res.json({ ok: false });

  p.replies.push({
    id: crypto.randomUUID(),
    name: req.body.name,
    text: req.body.text,
    date: new Date().toLocaleString()
  });

  saveJSON(file, posts);
  res.json({ ok: true });
});

// 削除
app.post("/api/posts/delete/:serverId", (req, res) => {
  const file = `posts_${req.params.serverId}.json`;
  let posts = loadJSON(file, []);

  const { id, replyId } = req.body;

  if (replyId) {
    const p = posts.find(x => x.id === id);
    if (!p) return res.json({ ok: false });

    p.replies = p.replies.filter(r => r.id !== replyId);
    saveJSON(file, posts);
    return res.json({ ok: true });
  }

  posts = posts.filter(x => x.id !== id);
  saveJSON(file, posts);

  res.json({ ok: true });
});

// サーバー削除
app.post("/api/serverDelete", (req, res) => {
  const { id } = req.body;
  let servers = loadJSON(serversFile, []);

  if (!servers.find(s => s.id === id)) {
    return res.status(404).json({ ok: false });
  }

  servers = servers.filter(s => s.id !== id);
  saveJSON(serversFile, servers);

  const postsPath = `posts_${id}.json`;
  if (fs.existsSync(postsPath)) fs.unlinkSync(postsPath);

  res.json({ ok: true });
});

// =====================================================
// ★ Routing（最後に置く）
// =====================================================
app.get("/", (_, res) => res.sendFile(path.join(__dirname, "public/index.html")));
app.get("/tests", (_, res) => res.sendFile(path.join(__dirname, "public/tests.html")));
app.get("/ranking", (_, res) => res.sendFile(path.join(__dirname, "public/ranking.html")));
app.get("/servers.html", (_, res) => res.sendFile(path.join(__dirname, "public/servers.html")));
app.get("/board.html", (_, res) => res.sendFile(path.join(__dirname, "public/board.html")));

["5","4","3","pre2","2","pre1","1","naraku"].forEach(level => {
  app.get(`/test_${level}`, (_, res) =>
    res.sendFile(path.join(__dirname, `public/tests/test_${level}.html`))
  );
});

// =====================================================
// Start
// =====================================================
app.listen(PORT, () =>
  console.log(`Server running → http://localhost:${PORT}`)
);
