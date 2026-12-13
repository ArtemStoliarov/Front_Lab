const express = require("express"), { DatabaseSync } = require("node:sqlite"), bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken"), cookie = require("cookie-parser"), swaggerUi = require("swagger-ui-express");
const React = require("react"), { renderToString } = require("react-dom/server"), h = React.createElement;

const app = express(), db = new DatabaseSync("pageturn.db"), SECRET = process.env.JWT_SECRET || "dev-secret-change-me";
app.use(express.json(), cookie(), express.static("public"));

db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT UNIQUE, hash TEXT, role TEXT DEFAULT 'user');
CREATE TABLE IF NOT EXISTS titles(id INTEGER PRIMARY KEY, name TEXT, author TEXT, format TEXT, kind TEXT, genre TEXT, chapters INTEGER, descr TEXT);
CREATE TABLE IF NOT EXISTS comments(id INTEGER PRIMARY KEY, title_id INTEGER, user TEXT, text TEXT, ts TEXT DEFAULT CURRENT_TIMESTAMP);`);
if (!db.prepare("SELECT COUNT(*) c FROM titles").get().c) {
  const ins = db.prepare("INSERT INTO titles(name,author,format,kind,genre,chapters,descr) VALUES(?,?,?,?,?,?,?)");
  [["Night Watch of Kyiv", "O. Melnyk", "scan", "comic", "fantasy", 3], ["The Cat and the Skyscraper", "I. Koval", "web", "comic", "comedy", 4],
   ["Letter from the Future", "L. Shevchuk", "text", "book", "scifi", 3], ["Poems (scanned edition)", "Anonymous", "scan", "book", "poetry", 2]]
    .forEach(r => ins.run(...r, "Demo title"));
}

const auth = (req, res, next) => {
  try { req.user = jwt.verify(req.cookies.token, SECRET); next(); } catch { res.status(401).json({ error: "Sign in required" }); }
};
const admin = (req, res, next) => req.user.role === "admin" ? next() : res.status(403).json({ error: "Admin only" });

// --- Auth (bcrypt hashes, JWT in httpOnly cookie) ---
app.post("/api/register", (req, res) => {
  const { name, password } = req.body || {};
  if (!/^[\w-]{3,20}$/.test(name || "") || (password || "").length < 6) return res.status(400).json({ error: "Invalid name or password" });
  if (db.prepare("SELECT 1 FROM users WHERE name=?").get(name)) return res.status(409).json({ error: "Name taken" });
  const role = name === "admin" ? "admin" : "user";
  db.prepare("INSERT INTO users(name,hash,role) VALUES(?,?,?)").run(name, bcrypt.hashSync(password, 10), role);
  res.status(201).json({ name, role });
});
app.post("/api/login", (req, res) => {
  const { name, password } = req.body || {}, u = db.prepare("SELECT * FROM users WHERE name=?").get(name || "");
  if (!u || !bcrypt.compareSync(password || "", u.hash)) return res.status(401).json({ error: "Wrong name or password" });
  res.cookie("token", jwt.sign({ name: u.name, role: u.role }, SECRET, { expiresIn: "7d" }), { httpOnly: true, sameSite: "lax" });
  res.json({ name: u.name, role: u.role });
});
app.post("/api/logout", (req, res) => res.clearCookie("token").json({ ok: true }));

// --- Session + admin endpoints ---
app.get("/api/me", auth, (req, res) => res.json({ name: req.user.name, role: req.user.role }));
app.get("/api/users", auth, admin, (req, res) => res.json(db.prepare("SELECT name,role FROM users").all()));
app.delete("/api/users/:name", auth, admin, (req, res) => { db.prepare("DELETE FROM users WHERE name=? AND role!='admin'").run(req.params.name); res.json({ ok: true }); });
app.get("/api/comments", auth, admin, (req, res) => res.json(db.prepare("SELECT * FROM comments ORDER BY id DESC LIMIT 100").all()));

// --- Titles (JSON) ---
app.get("/api/titles", (req, res) => {
  const { format, kind, q = "" } = req.query, page = Math.max(1, +req.query.page || 1), size = 50;
  const f = format || null, k = kind || null, like = `%${q}%`;
  const rows = db.prepare("SELECT * FROM titles WHERE (? IS NULL OR format=?) AND (? IS NULL OR kind=?) AND (name LIKE ? OR author LIKE ?) LIMIT ? OFFSET ?")
    .all(f, f, k, k, like, like, size, (page - 1) * size);
  res.json({ page, items: rows });
});
app.get("/api/titles/:id", (req, res) => {
  const t = db.prepare("SELECT * FROM titles WHERE id=?").get(req.params.id);
  t ? res.json(t) : res.status(404).json({ error: "Not found" });
});
app.post("/api/titles", auth, admin, (req, res) => {
  const { name, author = "", format, kind, genre = "", chapters = 1, descr = "" } = req.body || {};
  if (!name || !["scan", "web", "text"].includes(format) || !["comic", "book"].includes(kind)) return res.status(400).json({ error: "Invalid data" });
  const r = db.prepare("INSERT INTO titles(name,author,format,kind,genre,chapters,descr) VALUES(?,?,?,?,?,?,?)").run(name, author, format, kind, genre, chapters, descr);
  res.status(201).json({ id: r.lastInsertRowid });
});

// --- Comments: JSON + paged HTML fragment ---
const page = req => ({ n: 5, off: (Math.max(1, +req.query.page || 1) - 1) * 5 });
const getComments = req => { const { n, off } = page(req); return db.prepare("SELECT * FROM comments WHERE title_id=? ORDER BY id DESC LIMIT ? OFFSET ?").all(req.params.id || req.query.titleId, n, off); };
app.get("/api/titles/:id/comments", (req, res) => res.json(getComments(req)));
app.post("/api/titles/:id/comments", auth, (req, res) => {
  const text = String((req.body || {}).text || "").trim();
  if (!text) return res.status(400).json({ error: "Empty comment" });
  const r = db.prepare("INSERT INTO comments(title_id,user,text) VALUES(?,?,?)").run(req.params.id, req.user.name, text);
  res.status(201).json({ id: r.lastInsertRowid });
});
app.delete("/api/comments/:id", auth, (req, res) => {
  const c = db.prepare("SELECT * FROM comments WHERE id=?").get(req.params.id);
  if (!c) return res.status(404).json({ error: "Not found" });
  if (req.user.role !== "admin" && req.user.name !== c.user) return res.status(403).json({ error: "Forbidden" });
  db.prepare("DELETE FROM comments WHERE id=?").run(c.id); res.json({ ok: true });
});
// HTML fragment rendered by React on the server (lab 5/6)
app.get("/fragments/comments", (req, res) => {
  const items = getComments(req);
  res.type("html").send(renderToString(h("ul", null, items.map(c => h("li", { key: c.id }, h("b", null, c.user), ": ", c.text)))));
});
// Dynamic SSR block: depends on time of day and a cookie
app.get("/fragments/greeting", (req, res) => {
  const night = new Date().getHours() >= 21 || new Date().getHours() < 6, visits = (+req.cookies.visits || 0) + 1;
  res.cookie("visits", visits).type("html").send(renderToString(
    h("div", { style: night ? { background: "#111", color: "#eee", padding: 12 } : { background: "#fff7ed", padding: 12 } },
      night ? "Good night! " : "Welcome! ", `Visit #${visits}`)));
});

// --- Proxy for Project Gutenberg texts (the site itself does not send CORS headers) ---
app.get("/api/gutenberg", async (req, res) => {
  try {
    const u = new URL(String(req.query.url));
    if (u.protocol !== "https:" || !/(^|\.)gutenberg\.org$/.test(u.hostname)) return res.status(400).type("text").send("Only gutenberg.org is allowed");
    const r = await fetch(u, { redirect: "follow" });
    if (!r.ok) return res.status(502).type("text").send("Upstream " + r.status);
    res.type("text/plain; charset=utf-8").send(await r.text());
  } catch (e) { res.status(502).type("text").send("Upstream error"); }
});

// --- Swagger ---
const spec = { openapi: "3.0.0", info: { title: "PageTurn API", version: "1.0.0" }, paths: {
  "/api/register": { post: { summary: "Register", responses: { 201: { description: "Created" }, 409: { description: "Name taken" } } } },
  "/api/login": { post: { summary: "Sign in (sets httpOnly cookie)", responses: { 200: { description: "OK" }, 401: { description: "Wrong credentials" } } } },
  "/api/titles": { get: { summary: "List titles", parameters: ["format", "kind", "q", "page"].map(n => ({ name: n, in: "query", schema: { type: "string" } })), responses: { 200: { description: "Page of titles" } } },
                   post: { summary: "Add title (admin)", responses: { 201: { description: "Created" } } } },
  "/api/titles/{id}": { get: { summary: "Get title", parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }], responses: { 200: { description: "Title" }, 404: { description: "Not found" } } } },
  "/api/titles/{id}/comments": { get: { summary: "Comments (paged)", parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }], responses: { 200: { description: "List" } } },
                                 post: { summary: "Add comment", responses: { 201: { description: "Created" } } } },
  "/api/comments/{id}": { delete: { summary: "Delete comment (owner or admin)", parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }], responses: { 200: { description: "Deleted" } } } },
  "/api/me": { get: { summary: "Current user", responses: { 200: { description: "User" }, 401: { description: "Not signed in" } } } },
  "/api/users": { get: { summary: "List users (admin)", responses: { 200: { description: "Users" } } } },
  "/api/comments": { get: { summary: "All comments (admin)", responses: { 200: { description: "Comments" } } } },
  "/api/gutenberg": { get: { summary: "Proxy for gutenberg.org plain-text books", parameters: [{ name: "url", in: "query", required: true, schema: { type: "string" } }], responses: { 200: { description: "Text" }, 400: { description: "Host not allowed" } } } },
  "/fragments/comments": { get: { summary: "Comments as an HTML fragment", responses: { 200: { description: "HTML" } } } },
  "/fragments/greeting": { get: { summary: "SSR greeting (time + cookie)", responses: { 200: { description: "HTML" } } } } } };
app.use("/docs", swaggerUi.serve, swaggerUi.setup(spec));

app.listen(process.env.PORT || 3000, () => console.log("PageTurn on http://localhost:" + (process.env.PORT || 3000) + "  ·  API docs: /docs"));
