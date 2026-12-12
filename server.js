"use strict";
require("dotenv").config();

const path = require("path");
const express = require("express");
const helmet = require("helmet");
const cors = require("cors");
const rateLimit = require("express-rate-limit");

const { initDatabase, DIALECT } = require("./src/db");
const auth = require("./src/auth");
const content = require("./src/content");
const pdfs = require("./src/pdfs");
const ai = require("./src/ai");
const admin = require("./src/admin");

const app = express();
const PORT = process.env.PORT || 3000;
const HOST = "0.0.0.0";

app.set("trust proxy", 1);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "blob:", "https:"],
      connectSrc: ["'self'"],
      fontSrc: ["'self'", "data:"],
      objectSrc: ["'self'", "blob:"],
      frameSrc: ["'self'", "blob:"],
      mediaSrc: ["'self'", "blob:"]
    }
  },
  crossOriginResourcePolicy: { policy: "same-site" }
}));
app.use(cors());
app.use(express.json({ limit: "12mb" }));
app.use(express.urlencoded({ extended: true, limit: "2mb" }));

const globalLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 400,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many requests. Please slow down." }
});
app.use("/api/", globalLimiter);

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 40,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many sign-in attempts. Please wait 15 minutes." }
});

app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    app: "The UTME Advantage",
    storage: DIALECT,
    ai_configured: Boolean(ai.providerConfig()),
    time: new Date().toISOString()
  });
});

app.use("/api/auth", authLimiter, auth.router);

// Everything below requires a valid, active account.
const protectedApi = express.Router();
protectedApi.use(auth.authenticate, auth.loadAccount);
app.use("/api", protectedApi);

protectedApi.use(content.router);
protectedApi.use(ai.router);
protectedApi.use(pdfs.router);

const adminApi = express.Router();
adminApi.use(auth.authenticate, auth.loadAccount, auth.adminOnly);
adminApi.use(admin.router);
adminApi.use(pdfs.adminRouter);
app.use("/api/admin", adminApi);

app.use("/api", (_req, res) => res.status(404).json({ error: "Endpoint not found." }));

const publicDir = path.join(__dirname, "public");
app.use(express.static(publicDir, { maxAge: "1h", extensions: ["html"] }));
// Administrator application lives at /admin and is separate from the student app.
app.use("/admin", express.static(path.join(publicDir, "admin"), { maxAge: "1h" }));
app.get(["/admin", "/admin/*"], (_req, res) => res.sendFile(path.join(publicDir, "admin", "index.html")));

app.get("*", (req, res, next) => {
  if (req.path.startsWith("/api/")) return next();
  res.sendFile(path.join(publicDir, "index.html"));
});

app.use((error, _req, res, _next) => {
  console.error("Unhandled error:", error.message);
  if (error && error.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({ error: "That PDF is larger than the 25 MB limit." });
  }
  if (error && /Only PDF documents/i.test(error.message || "")) {
    return res.status(400).json({ error: "Only PDF documents can be uploaded." });
  }
  res.status(500).json({ error: "Something went wrong on our side. Please try again." });
});

async function start() {
  await initDatabase();
  try {
    await auth.assertSecret();
  } catch (error) {
    console.error(`Startup blocked: ${error.message}`);
    process.exit(1);
  }
  if (!ai.providerConfig()) {
    console.warn("AI tutor: no provider key found. Add OPENAI_API_KEY (or OPENROUTER/GROQ/GEMINI, or AI_BASE_URL for a self-hosted model).");
  }
  if (!process.env.DATABASE_URL) {
    console.warn("Storage: using bundled SQLite at data/app.db. Set DATABASE_URL to use your PostgreSQL database.");
  }
  app.listen(PORT, HOST, () => {
    console.log(`The UTME Advantage running on http://${HOST}:${PORT} (storage: ${DIALECT})`);
  });
}

start().catch(error => {
  console.error("Failed to start:", error);
  process.exit(1);
});
