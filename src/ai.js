"use strict";
const express = require("express");
const rateLimit = require("express-rate-limit");
const { asyncRoute, int, text, pageParams } = require("./util");
const { query, one, json } = require("./db");
const { retrieve } = require("./pdfs");

const router = express.Router();

/**
 * Provider configuration. Any OpenAI-compatible endpoint works, including a
 * self-hosted open-source model (Ollama, vLLM, llama.cpp) via AI_BASE_URL.
 */
function providerConfig() {
  const custom = process.env.AI_BASE_URL || process.env.OPENAI_BASE_URL || "";
  const model = process.env.AI_MODEL || process.env.OPENAI_MODEL || "";
  if (custom) {
    return {
      name: process.env.AI_PROVIDER_NAME || "self-hosted",
      base: custom.replace(/\/+$/, ""),
      key: process.env.AI_API_KEY || process.env.OPENAI_API_KEY || "",
      model: model || "llama3.1:8b"
    };
  }
  if (process.env.OPENAI_API_KEY) {
    return {
      name: "openai",
      base: "https://api.openai.com/v1",
      key: process.env.OPENAI_API_KEY,
      model: model || "gpt-4o-mini"
    };
  }
  if (process.env.OPENROUTER_API_KEY) {
    return {
      name: "openrouter",
      base: "https://openrouter.ai/api/v1",
      key: process.env.OPENROUTER_API_KEY,
      model: model || "meta-llama/llama-3.3-70b-instruct"
    };
  }
  if (process.env.GROQ_API_KEY) {
    return {
      name: "groq",
      base: "https://api.groq.com/openai/v1",
      key: process.env.GROQ_API_KEY,
      model: model || "llama-3.3-70b-instruct"
    };
  }
  if (process.env.GEMINI_API_KEY) {
    return {
      name: "gemini",
      base: "https://generativelanguage.googleapis.com/v1beta/openai",
      key: process.env.GEMINI_API_KEY,
      model: model || "gemini-2.0-flash"
    };
  }
  return null;
}

/* Concurrency guard: keeps the single vCPU responsive and avoids provider limits. */
const MAX_CONCURRENT = int(process.env.AI_MAX_CONCURRENCY, 4, 1, 16);
const QUEUE_WAIT_MS = int(process.env.AI_QUEUE_WAIT_MS, 20000, 1000, 60000);
let active = 0;
const waiting = [];

function acquireSlot() {
  if (active < MAX_CONCURRENT) {
    active += 1;
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const entry = { resolve, timer: null };
    entry.timer = setTimeout(() => {
      const index = waiting.indexOf(entry);
      if (index >= 0) waiting.splice(index, 1);
      reject(Object.assign(new Error("busy"), { busy: true }));
    }, QUEUE_WAIT_MS);
    waiting.push(entry);
  });
}

function releaseSlot() {
  const next = waiting.shift();
  if (next) {
    clearTimeout(next.timer);
    next.resolve();
    return;
  }
  active = Math.max(0, active - 1);
}

const chatLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: int(process.env.AI_RATE_LIMIT, 25, 3, 200),
  standardHeaders: "draft-7",
  legacyHeaders: false,
  keyGenerator: req => (req.user ? `u:${req.user.id}` : req.ip),
  message: { error: "You have sent many questions in a short time. Please wait a few minutes and try again." }
});

/* Simple in-memory answer cache (per question + context) to cut repeat cost. */
const cache = new Map();
const CACHE_TTL = 30 * 60 * 1000;
function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL) {
    cache.delete(key);
    return null;
  }
  return hit.value;
}
function cacheSet(key, value) {
  if (cache.size > 300) cache.clear();
  cache.set(key, { at: Date.now(), value });
}

const SYSTEM_PROMPT = `You are the AI tutor inside THE UTME ADVANTAGE, a Nigerian UTME/JAMB and WAEC learning platform.
Rules:
- Teach clearly and patiently, in simple English, with Nigerian secondary-school context and examples.
- Use Markdown: short headings, bullet lists, and inline maths in $...$ / display maths in $$...$$.
- When explaining a question, state the correct answer, explain why it is correct, and explain why each other option is wrong.
- Show calculations step by step, and offer a beginner explanation plus an advanced note when it helps.
- If CONTEXT from uploaded documents is provided, ground your answer in it and cite as [Document title, page N]. Never invent a document, page number or quotation that is not in CONTEXT.
- If the answer is not in CONTEXT and the learner asks specifically about uploaded material, say plainly that the material you have does not cover it, then offer general guidance.
- Be honest when unsure. Never fabricate facts, dates or figures.`;

async function buildContext(question, { subjectId, attemptId, userId }) {
  const sections = await retrieve(question, { subjectId: subjectId || null, limit: 6 });
  const citations = [];
  const seen = new Set();
  for (const section of sections) {
    const key = `${section.pdf_id}:${section.page}`;
    if (seen.has(key)) continue;
    seen.add(key);
    citations.push({ pdf_id: section.pdf_id, title: section.title, page: section.page, subject: section.subject });
  }

  let contextBlock = "";
  if (sections.length) {
    contextBlock = sections
      .map((s, i) => `[${i + 1}] ${s.title} — page ${s.page}\n${s.content}`)
      .join("\n\n");
  }

  let reviewBlock = "";
  if (attemptId) {
    const attempt = await one(
      "SELECT * FROM cbt_attempts WHERE id=$1 AND user_id=$2 AND status <> 'in_progress'",
      [attemptId, userId]
    );
    if (attempt) {
      const answers = json(attempt.answers, {});
      const questions = json(attempt.questions, []);
      const wrong = questions
        .filter(q => {
          const given = answers[String(q.id)];
          return given && String(given).trim().toUpperCase() !== String(q.correct_answer).trim().toUpperCase();
        })
        .slice(0, 6)
        .map(q => `Q: ${q.question}\nStudent answered: ${answers[String(q.id)]}\nCorrect: ${q.correct_answer}`);
      if (wrong.length) {
        reviewBlock = `The learner just finished an examination and got these wrong:\n${wrong.join("\n\n")}`;
      }
    }
  }

  return { contextBlock, citations, reviewBlock };
}

router.get("/ai/status", asyncRoute(async (_req, res) => {
  const provider = providerConfig();
  res.json({
    configured: Boolean(provider),
    provider: provider ? provider.name : null,
    model: provider ? provider.model : null,
    documents_indexed: Number((await one("SELECT COUNT(*) AS c FROM cbt_pdf_chunks")).c || 0),
    concurrency_limit: MAX_CONCURRENT,
    active_requests: active
  });
}));

router.get("/ai/conversations", asyncRoute(async (req, res) => {
  const result = await query(
    `SELECT c.id, c.title, c.created_at, c.updated_at,
            (SELECT COUNT(*) FROM cbt_messages m WHERE m.chat_id=c.id) AS message_count
     FROM cbt_chats c WHERE c.user_id=$1 ORDER BY c.updated_at DESC LIMIT 50`,
    [req.user.id]
  );
  res.json({ conversations: result.rows });
}));

router.post("/ai/conversations", asyncRoute(async (req, res) => {
  const title = text(req.body && req.body.title, 120) || "New conversation";
  const result = await query(
    "INSERT INTO cbt_chats(user_id, title, attempt_id) VALUES($1,$2,$3)",
    [req.user.id, title, int(req.body && req.body.attempt_id, 0, 0, 1e12) || null]
  );
  let id = result.rows && result.rows[0] ? result.rows[0].id : null;
  if (!id) id = (await one("SELECT id FROM cbt_chats WHERE user_id=$1 ORDER BY id DESC", [req.user.id])).id;
  res.status(201).json({ conversation: { id, title } });
}));

router.get("/ai/conversations/:id", asyncRoute(async (req, res) => {
  const chat = await one("SELECT id, title, created_at FROM cbt_chats WHERE id=$1 AND user_id=$2",
    [req.params.id, req.user.id]);
  if (!chat) return res.status(404).json({ error: "Conversation not found." });
  const messages = await query(
    "SELECT id, role, content, citations, created_at FROM cbt_messages WHERE chat_id=$1 ORDER BY id",
    [chat.id]
  );
  res.json({
    conversation: chat,
    messages: messages.rows.map(row => ({ ...row, citations: json(row.citations, []) }))
  });
}));

router.delete("/ai/conversations/:id", asyncRoute(async (req, res) => {
  const chat = await one("SELECT id FROM cbt_chats WHERE id=$1 AND user_id=$2", [req.params.id, req.user.id]);
  if (!chat) return res.status(404).json({ error: "Conversation not found." });
  await query("DELETE FROM cbt_messages WHERE chat_id=$1", [chat.id]);
  await query("DELETE FROM cbt_chats WHERE id=$1", [chat.id]);
  res.json({ message: "Conversation deleted." });
}));

router.post("/ai/chat", chatLimiter, asyncRoute(async (req, res) => {
  const provider = providerConfig();
  if (!provider) {
    return res.status(503).json({
      error: "The AI tutor is not configured yet. An administrator needs to add an AI provider key in the environment settings.",
      configured: false
    });
  }

  const message = text(req.body && req.body.message, 4000);
  if (message.length < 2) return res.status(400).json({ error: "Type a question first." });

  let chatId = int(req.body && req.body.conversation_id, 0, 0, 1e12);
  if (chatId) {
    const owned = await one("SELECT id FROM cbt_chats WHERE id=$1 AND user_id=$2", [chatId, req.user.id]);
    if (!owned) return res.status(404).json({ error: "Conversation not found." });
  } else {
    const created = await query(
      "INSERT INTO cbt_chats(user_id, title, attempt_id) VALUES($1,$2,$3)",
      [req.user.id, message.slice(0, 70), int(req.body && req.body.attempt_id, 0, 0, 1e12) || null]
    );
    chatId = created.rows && created.rows[0] ? created.rows[0].id
      : (await one("SELECT id FROM cbt_chats WHERE user_id=$1 ORDER BY id DESC", [req.user.id])).id;
  }

  const subjectId = int(req.body && req.body.subject_id, 0, 0, 1e12) || null;
  const attemptId = int(req.body && req.body.attempt_id, 0, 0, 1e12) || null;
  const history = await query(
    "SELECT role, content FROM cbt_messages WHERE chat_id=$1 ORDER BY id DESC LIMIT 10",
    [chatId]
  );

  const { contextBlock, citations, reviewBlock } = await buildContext(message, {
    subjectId, attemptId, userId: req.user.id
  });

  const cacheKey = `${req.user.id}:${subjectId}:${attemptId}:${message.toLowerCase().trim()}`;
  const cached = cacheGet(cacheKey);

  await query("INSERT INTO cbt_messages(chat_id, role, content, citations) VALUES($1,'user',$2,'[]')",
    [chatId, message]);

  if (cached) {
    await query("INSERT INTO cbt_messages(chat_id, role, content, citations) VALUES($1,'assistant',$2,$3)",
      [chatId, cached.answer, JSON.stringify(cached.citations)]);
    await query("UPDATE cbt_chats SET updated_at=NOW() WHERE id=$1", [chatId]).catch(() => {});
    return res.json({ conversation_id: chatId, answer: cached.answer, citations: cached.citations, cached: true });
  }

  const messages = [{ role: "system", content: SYSTEM_PROMPT }];
  if (contextBlock) {
    messages.push({
      role: "system",
      content: `CONTEXT from the platform's uploaded documents. Cite these as [Document title, page N].\n\n${contextBlock}`
    });
  }
  if (reviewBlock) messages.push({ role: "system", content: reviewBlock });
  for (const row of history.rows.reverse()) {
    messages.push({ role: row.role === "assistant" ? "assistant" : "user", content: String(row.content).slice(0, 3000) });
  }
  messages.push({ role: "user", content: message });

  try {
    await acquireSlot();
  } catch {
    return res.status(503).json({
      error: "The AI tutor is busy helping other students right now. Please try again in a moment."
    });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60000);
  let answer = "";
  try {
    const response = await fetch(`${provider.base}/chat/completions`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        ...(provider.key ? { Authorization: `Bearer ${provider.key}` } : {})
      },
      body: JSON.stringify({
        model: provider.model,
        temperature: 0.3,
        max_tokens: 1200,
        messages
      })
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      console.error("AI provider error", response.status, detail.slice(0, 300));
      return res.status(502).json({
        error: response.status === 401 || response.status === 403
          ? "The AI provider rejected the configured key. An administrator needs to check it."
          : "The AI service could not answer that just now. Please try again shortly.",
        provider_status: response.status
      });
    }

    const payload = await response.json();
    answer = (payload.choices && payload.choices[0] && payload.choices[0].message
      && payload.choices[0].message.content) || "";
    if (!answer.trim()) {
      return res.status(502).json({ error: "The AI service returned an empty answer. Please try again." });
    }
  } catch (error) {
    const aborted = error.name === "AbortError";
    console.error("AI request failed:", error.message);
    return res.status(504).json({
      error: aborted
        ? "The AI tutor took too long to answer. Please ask a shorter question or try again."
        : "Could not reach the AI service. Please try again shortly."
    });
  } finally {
    clearTimeout(timer);
    releaseSlot();
  }

  const cited = citations.slice(0, 6);
  await query("INSERT INTO cbt_messages(chat_id, role, content, citations) VALUES($1,'assistant',$2,$3)",
    [chatId, answer, JSON.stringify(cited)]);
  await query("UPDATE cbt_chats SET updated_at=NOW() WHERE id=$1", [chatId]).catch(() => {});
  cacheSet(cacheKey, { answer, citations: cited });

  res.json({ conversation_id: chatId, answer, citations: cited, provider: provider.name, cached: false });
}));

module.exports = { router, providerConfig, pageParams };
