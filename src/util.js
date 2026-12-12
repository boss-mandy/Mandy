"use strict";
const { query, one, json } = require("./db");

const asyncRoute = fn => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

function int(value, fallback, min, max) {
  const parsed = parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}

function text(value, max = 500) {
  return String(value === undefined || value === null ? "" : value).trim().slice(0, max);
}

function isEmail(value) {
  return typeof value === "string" && value.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

function bool(value) {
  return value === true || value === 1 || value === "1" || value === "true";
}

/** Record an administrator or security-relevant action. */
async function audit(req, action, details = "") {
  try {
    await query(
      `INSERT INTO cbt_audit_logs(actor_id, actor_email, action, details)
       VALUES($1,$2,$3,$4)`,
      [
        req.user ? req.user.id : null,
        req.user ? req.user.email || "" : "",
        text(action, 120),
        text(details, 900)
      ]
    );
  } catch (error) {
    console.warn("audit failed:", error.message);
  }
}

function pageParams(req, defaultLimit = 20, maxLimit = 100) {
  const limit = int(req.query.limit, defaultLimit, 1, maxLimit);
  const offset = int(req.query.offset, 0, 0, 1000000);
  return { limit, offset };
}

/** Strip answers/explanations before a question reaches a student. */
function publicQuestion(q) {
  return {
    id: q.id,
    subject_id: q.subject_id,
    question: q.question,
    options: json(q.options, {}),
    exam_type: q.exam_type,
    topic: q.topic || "",
    difficulty: q.difficulty || "medium",
    image_url: q.image_url || "",
    question_type: q.question_type || "objective",
    marks: Number(q.marks || 1)
  };
}

module.exports = { asyncRoute, int, text, isEmail, bool, audit, pageParams, publicQuestion, query, one, json };
