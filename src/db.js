"use strict";
/**
 * Storage layer for THE UTME ADVANTAGE.
 *
 * Keeps the existing PostgreSQL schema (cbt_users, cbt_subjects, cbt_questions,
 * cbt_attempts) and extends it in place. When DATABASE_URL is configured the
 * driver is node-postgres (the database the platform already used). Otherwise a
 * bundled SQLite database is used so the app runs without external services.
 */
const fs = require("fs");
const path = require("path");

const DATABASE_URL = process.env.DATABASE_URL || "";
const DIALECT = DATABASE_URL ? "pg" : "sqlite";
const SQLITE_FILE = process.env.SQLITE_PATH || path.join(__dirname, "..", "data", "app.db");

let pgPool = null;
let sqliteDb = null;
let writeChain = Promise.resolve();
let saveTimer = null;
let savePending = false;

/* ------------------------------------------------------------------ */
/* SQLite (sql.js / WASM: no native build required)                    */
/* ------------------------------------------------------------------ */

async function initSqlite() {
  const initSqlJs = require("sql.js");
  const distDir = path.dirname(require.resolve("sql.js"));
  const SQL = await initSqlJs({
    locateFile: file => path.join(distDir, file)
  });
  fs.mkdirSync(path.dirname(SQLITE_FILE), { recursive: true });
  if (fs.existsSync(SQLITE_FILE) && fs.statSync(SQLITE_FILE).size > 0) {
    sqliteDb = new SQL.Database(new Uint8Array(fs.readFileSync(SQLITE_FILE)));
  } else {
    sqliteDb = new SQL.Database();
  }
  sqliteDb.run("PRAGMA foreign_keys = ON");
  return sqliteDb;
}

function persistSoon() {
  savePending = true;
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    persistNow();
  }, 150);
  if (saveTimer.unref) saveTimer.unref();
}

function persistNow() {
  if (!sqliteDb || !savePending) return;
  savePending = false;
  try {
    fs.mkdirSync(path.dirname(SQLITE_FILE), { recursive: true });
    const tmp = `${SQLITE_FILE}.tmp`;
    fs.writeFileSync(tmp, Buffer.from(sqliteDb.export()));
    fs.renameSync(tmp, SQLITE_FILE);
  } catch (error) {
    console.error("SQLite persist failed:", error.message);
  }
}

/** Convert $1..$n placeholders into positional ? for SQLite. */
function toSqlite(sql, params) {
  const values = [];
  const text = sql.replace(/\$(\d+)/g, (_m, n) => {
    values.push(params[Number(n) - 1]);
    return "?";
  });
  return { text, values };
}

function sqliteQuery(sql, params = []) {
  const { text, values } = toSqlite(sql, params);
  const prepared = sqliteDb.prepare(text);
  try {
    prepared.bind(values.map(v => (v === undefined ? null : v)));
    const rows = [];
    while (prepared.step()) rows.push(prepared.getAsObject());
    const rowCount = rows.length;
    if (!/^\s*select/i.test(text)) persistSoon();
    return { rows, rowCount };
  } finally {
    prepared.free();
  }
}

/* ------------------------------------------------------------------ */
/* Public query API (async, identical shape for both drivers)          */
/* ------------------------------------------------------------------ */

async function query(sql, params = []) {
  if (DIALECT === "pg") {
    const result = await pgPool.query(sql, params);
    return { rows: result.rows, rowCount: result.rowCount || 0 };
  }
  return sqliteQuery(sql, params);
}

async function one(sql, params = []) {
  const result = await query(sql, params);
  return result.rows[0] || null;
}

async function tx(fn) {
  if (DIALECT === "pg") {
    const client = await pgPool.connect();
    try {
      await client.query("BEGIN");
      const out = await fn({
        query: (sql, params) => client.query(sql, params)
      });
      await client.query("COMMIT");
      return out;
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* ignore */ }
      throw error;
    } finally {
      client.release();
    }
  }

  // SQLite: serialise writers, statements are synchronous.
  const run = writeChain.then(async () => {
    sqliteDb.run("BEGIN");
    try {
      const out = await fn({
        query: async (sql, params = []) => sqliteQuery(sql, params)
      });
      sqliteDb.run("COMMIT");
      persistSoon();
      return out;
    } catch (error) {
      try { sqliteDb.run("ROLLBACK"); } catch { /* ignore */ }
      throw error;
    }
  });
  writeChain = run.catch(() => {});
  return run;
}

/** Parse a JSON column that may be text (SQLite) or already decoded (pg). */
function json(value, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  if (typeof value === "object") return value;
  try { return JSON.parse(value); } catch { return fallback; }
}

const DDL = {
  pg: `
    CREATE TABLE IF NOT EXISTS cbt_users (
      id BIGSERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('student','admin')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS cbt_subjects (
      id BIGSERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      exam_type TEXT NOT NULL CHECK (exam_type IN ('WAEC','JAMB','BOTH')),
      description TEXT DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS cbt_questions (
      id BIGSERIAL PRIMARY KEY,
      subject_id BIGINT NOT NULL REFERENCES cbt_subjects(id) ON DELETE CASCADE,
      question TEXT NOT NULL,
      options JSONB NOT NULL,
      correct_answer TEXT NOT NULL,
      explanation TEXT DEFAULT '',
      exam_type TEXT NOT NULL CHECK (exam_type IN ('WAEC','JAMB')),
      published BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS cbt_attempts (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES cbt_users(id),
      subject_id BIGINT NOT NULL REFERENCES cbt_subjects(id),
      exam_type TEXT NOT NULL,
      questions JSONB NOT NULL,
      answers JSONB NOT NULL DEFAULT '{}',
      started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      ends_at TIMESTAMPTZ NOT NULL,
      submitted_at TIMESTAMPTZ,
      score INTEGER,
      total INTEGER,
      status TEXT NOT NULL DEFAULT 'in_progress'
        CHECK (status IN ('in_progress','submitted','expired'))
    );
    CREATE TABLE IF NOT EXISTS cbt_topics (
      id BIGSERIAL PRIMARY KEY,
      subject_id BIGINT NOT NULL REFERENCES cbt_subjects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS cbt_exams (
      id BIGSERIAL PRIMARY KEY,
      title TEXT NOT NULL,
      subject_id BIGINT NOT NULL REFERENCES cbt_subjects(id) ON DELETE CASCADE,
      exam_type TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL DEFAULT 60,
      instructions TEXT DEFAULT '',
      scheduled_at TIMESTAMPTZ,
      published BOOLEAN NOT NULL DEFAULT FALSE,
      results_released BOOLEAN NOT NULL DEFAULT FALSE,
      pass_mark INTEGER NOT NULL DEFAULT 50,
      question_count INTEGER NOT NULL DEFAULT 40,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS cbt_exam_questions (
      id BIGSERIAL PRIMARY KEY,
      exam_id BIGINT NOT NULL REFERENCES cbt_exams(id) ON DELETE CASCADE,
      question_id BIGINT NOT NULL REFERENCES cbt_questions(id) ON DELETE CASCADE,
      position INTEGER NOT NULL DEFAULT 0,
      marks INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS cbt_theory_marks (
      id BIGSERIAL PRIMARY KEY,
      attempt_id BIGINT NOT NULL REFERENCES cbt_attempts(id) ON DELETE CASCADE,
      question_id BIGINT NOT NULL,
      marks INTEGER NOT NULL DEFAULT 0,
      max_marks INTEGER NOT NULL DEFAULT 10,
      comment TEXT DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS cbt_pdfs (
      id BIGSERIAL PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      subject_id BIGINT REFERENCES cbt_subjects(id) ON DELETE SET NULL,
      topic TEXT DEFAULT '',
      category TEXT DEFAULT 'General',
      filename TEXT NOT NULL,
      mime TEXT NOT NULL DEFAULT 'application/pdf',
      size_bytes INTEGER NOT NULL DEFAULT 0,
      data BYTEA,
      pages INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'draft',
      text_status TEXT NOT NULL DEFAULT 'pending',
      chunk_count INTEGER NOT NULL DEFAULT 0,
      uploaded_by BIGINT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS cbt_pdf_chunks (
      id BIGSERIAL PRIMARY KEY,
      pdf_id BIGINT NOT NULL REFERENCES cbt_pdfs(id) ON DELETE CASCADE,
      page INTEGER NOT NULL DEFAULT 1,
      chunk_index INTEGER NOT NULL DEFAULT 0,
      content TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS cbt_chats (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES cbt_users(id) ON DELETE CASCADE,
      title TEXT NOT NULL DEFAULT 'New conversation',
      attempt_id BIGINT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS cbt_messages (
      id BIGSERIAL PRIMARY KEY,
      chat_id BIGINT NOT NULL REFERENCES cbt_chats(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      citations JSONB DEFAULT '[]',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS cbt_announcements (
      id BIGSERIAL PRIMARY KEY,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      published BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS cbt_audit_logs (
      id BIGSERIAL PRIMARY KEY,
      actor_id BIGINT,
      actor_email TEXT,
      action TEXT NOT NULL,
      details TEXT DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `,
  sqlite: `
    CREATE TABLE IF NOT EXISTS cbt_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'student',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS cbt_subjects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      exam_type TEXT NOT NULL,
      description TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS cbt_questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subject_id INTEGER NOT NULL REFERENCES cbt_subjects(id) ON DELETE CASCADE,
      question TEXT NOT NULL,
      options TEXT NOT NULL,
      correct_answer TEXT NOT NULL,
      explanation TEXT DEFAULT '',
      exam_type TEXT NOT NULL,
      published INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS cbt_attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES cbt_users(id),
      subject_id INTEGER NOT NULL REFERENCES cbt_subjects(id),
      exam_type TEXT NOT NULL,
      questions TEXT NOT NULL,
      answers TEXT NOT NULL DEFAULT '{}',
      started_at TEXT NOT NULL DEFAULT (datetime('now')),
      ends_at TEXT NOT NULL,
      submitted_at TEXT,
      score INTEGER,
      total INTEGER,
      status TEXT NOT NULL DEFAULT 'in_progress'
    );
    CREATE TABLE IF NOT EXISTS cbt_topics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subject_id INTEGER NOT NULL REFERENCES cbt_subjects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS cbt_exams (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      subject_id INTEGER NOT NULL REFERENCES cbt_subjects(id) ON DELETE CASCADE,
      exam_type TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL DEFAULT 60,
      instructions TEXT DEFAULT '',
      scheduled_at TEXT,
      published INTEGER NOT NULL DEFAULT 0,
      results_released INTEGER NOT NULL DEFAULT 0,
      pass_mark INTEGER NOT NULL DEFAULT 50,
      question_count INTEGER NOT NULL DEFAULT 40,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS cbt_exam_questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      exam_id INTEGER NOT NULL REFERENCES cbt_exams(id) ON DELETE CASCADE,
      question_id INTEGER NOT NULL REFERENCES cbt_questions(id) ON DELETE CASCADE,
      position INTEGER NOT NULL DEFAULT 0,
      marks INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS cbt_theory_marks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      attempt_id INTEGER NOT NULL REFERENCES cbt_attempts(id) ON DELETE CASCADE,
      question_id INTEGER NOT NULL,
      marks INTEGER NOT NULL DEFAULT 0,
      max_marks INTEGER NOT NULL DEFAULT 10,
      comment TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS cbt_pdfs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      subject_id INTEGER REFERENCES cbt_subjects(id) ON DELETE SET NULL,
      topic TEXT DEFAULT '',
      category TEXT DEFAULT 'General',
      filename TEXT NOT NULL,
      mime TEXT NOT NULL DEFAULT 'application/pdf',
      size_bytes INTEGER NOT NULL DEFAULT 0,
      data BLOB,
      pages INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'draft',
      text_status TEXT NOT NULL DEFAULT 'pending',
      chunk_count INTEGER NOT NULL DEFAULT 0,
      uploaded_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS cbt_pdf_chunks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pdf_id INTEGER NOT NULL REFERENCES cbt_pdfs(id) ON DELETE CASCADE,
      page INTEGER NOT NULL DEFAULT 1,
      chunk_index INTEGER NOT NULL DEFAULT 0,
      content TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS cbt_chats (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES cbt_users(id) ON DELETE CASCADE,
      title TEXT NOT NULL DEFAULT 'New conversation',
      attempt_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS cbt_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chat_id INTEGER NOT NULL REFERENCES cbt_chats(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      citations TEXT DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS cbt_announcements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      published INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS cbt_audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_id INTEGER,
      actor_email TEXT,
      action TEXT NOT NULL,
      details TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `
};

const COLUMN_MIGRATIONS = [
  ["cbt_users", "status", "TEXT NOT NULL DEFAULT 'active'"],
  ["cbt_users", "last_login_at", "TEXT"],
  ["cbt_questions", "topic", "TEXT DEFAULT ''"],
  ["cbt_questions", "difficulty", "TEXT DEFAULT 'medium'"],
  ["cbt_questions", "image_url", "TEXT DEFAULT ''"],
  ["cbt_questions", "year", "INTEGER"],
  ["cbt_questions", "question_type", "TEXT DEFAULT 'objective'"],
  ["cbt_questions", "marks", "INTEGER DEFAULT 1"],
  ["cbt_attempts", "exam_id", "INTEGER"],
  ["cbt_attempts", "flagged", "TEXT DEFAULT '[]'"],
  ["cbt_attempts", "theory_answers", "TEXT DEFAULT '{}'"]
];

const INDEXES = [
  "CREATE INDEX IF NOT EXISTS idx_attempts_user ON cbt_attempts(user_id, status)",
  "CREATE INDEX IF NOT EXISTS idx_attempts_exam ON cbt_attempts(exam_id)",
  "CREATE INDEX IF NOT EXISTS idx_questions_subject ON cbt_questions(subject_id, published)",
  "CREATE INDEX IF NOT EXISTS idx_chunks_pdf ON cbt_pdf_chunks(pdf_id)",
  "CREATE INDEX IF NOT EXISTS idx_messages_chat ON cbt_messages(chat_id)",
  "CREATE INDEX IF NOT EXISTS idx_exam_questions ON cbt_exam_questions(exam_id)",
  "CREATE INDEX IF NOT EXISTS idx_users_role ON cbt_users(role)"
];

async function ensureColumns() {
  if (DIALECT === "pg") {
    for (const [table, column, ddl] of COLUMN_MIGRATIONS) {
      await query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${column} ${ddl}`);
    }
    return;
  }
  for (const [table, column, ddl] of COLUMN_MIGRATIONS) {
    const info = await query(`PRAGMA table_info(${table})`);
    const exists = info.rows.some(r => r.name === column);
    if (!exists) await query(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
  }
}

/* ------------------------------------------------------------------ */
/* Seed: existing question bank + required subjects + admin account    */
/* ------------------------------------------------------------------ */

const REQUIRED_SUBJECTS = [
  "English Language", "Mathematics", "Biology", "Chemistry", "Physics",
  "Literature in English", "Economics", "Government", "Christian Religious Studies"
];

// Existing bank keys -> platform subject names (records are preserved, not renamed).
const SUBJECT_ALIASES = {
  English: "English Language",
  CRS: "Christian Religious Studies",
  CRK: "Christian Religious Studies",
  IRS: "Islamic Religious Studies"
};

async function seedSubjectsAndBank() {
  const bankFile = path.join(__dirname, "..", "data", "bank.json");
  let bank = {};
  try { bank = JSON.parse(fs.readFileSync(bankFile, "utf8")); } catch { bank = {}; }

  const names = new Set(REQUIRED_SUBJECTS);
  for (const key of Object.keys(bank)) names.add(SUBJECT_ALIASES[key] || key);

  const existing = await query("SELECT id, name FROM cbt_subjects");
  const byName = new Map(existing.rows.map(r => [String(r.name).toLowerCase(), r.id]));

  for (const name of names) {
    if (byName.has(name.toLowerCase())) continue;
    const inserted = await query(
      "INSERT INTO cbt_subjects(name, exam_type, description) VALUES($1,$2,$3)",
      [name, "BOTH", ""]
    );
    const id = inserted.rows && inserted.rows[0]
      ? inserted.rows[0].id
      : (await one("SELECT id FROM cbt_subjects WHERE name=$1", [name])).id;
    byName.set(name.toLowerCase(), id);
  }

  const countRow = await one("SELECT COUNT(*) AS c FROM cbt_questions");
  const questionCount = Number(countRow ? countRow.c : 0);
  if (questionCount > 0) return { seeded: false, questions: questionCount };

  const topics = new Set();
  let inserted = 0;

  await tx(async client => {
    for (const [key, list] of Object.entries(bank)) {
      const subjectName = SUBJECT_ALIASES[key] || key;
      const subjectId = byName.get(subjectName.toLowerCase());
      if (!subjectId) continue;
      for (const q of list) {
        const options = {};
        q.o.forEach((text, index) => {
          options[String.fromCharCode(65 + index)] = String(text).slice(0, 600);
        });
        const correct = String.fromCharCode(65 + Number(q.a || 0));
        const topic = String(q.topic || subjectName).slice(0, 160);
        topics.add(`${subjectId}::${topic}`);
        await client.query(
          `INSERT INTO cbt_questions
             (subject_id, question, options, correct_answer, explanation, exam_type,
              published, topic, difficulty, year, question_type, marks)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
          [
            subjectId,
            String(q.q).slice(0, 4000),
            JSON.stringify(options),
            correct,
            String(q.e || "").slice(0, 4000),
            "JAMB",
            true,
            topic,
            "medium",
            q.year || null,
            "objective",
            1
          ]
        );
        inserted += 1;
      }
    }
    for (const pair of topics) {
      const [subjectId, name] = pair.split("::");
      await client.query(
        "INSERT INTO cbt_topics(subject_id, name) VALUES($1,$2)",
        [subjectId, name]
      );
    }
  });

  console.log(`Seeded ${inserted} questions from the existing bank.`);
  return { seeded: true, questions: inserted };
}

async function seedAdmin() {
  const email = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || "";
  if (!email || !password) return false;

  const bcrypt = require("bcryptjs");
  const existing = await one("SELECT id, role FROM cbt_users WHERE email=$1", [email]);
  if (existing) {
    if (existing.role !== "admin") {
      await query("UPDATE cbt_users SET role='admin' WHERE id=$1", [existing.id]);
    }
    return true;
  }
  const hash = await bcrypt.hash(password, 12);
  await query(
    `INSERT INTO cbt_users(name, email, password_hash, role, status)
     VALUES($1,$2,$3,'admin','active')`,
    ["UTME Advantage Administrator", email, hash]
  );
  return true;
}

async function initDatabase() {
  if (DIALECT === "pg") {
    const { Pool } = require("pg");
    pgPool = new Pool({
      connectionString: DATABASE_URL,
      ssl: process.env.DATABASE_SSL === "false" ? false : { rejectUnauthorized: false },
      max: 10
    });
  } else {
    await initSqlite();
  }

  const statements = DDL[DIALECT]
    .split(";")
    .map(s => s.trim())
    .filter(Boolean);

  for (const statement of statements) {
    await query(statement);
  }
  await ensureColumns();
  for (const statement of INDEXES) {
    try { await query(statement); } catch (error) { console.warn("index:", error.message); }
  }
  await seedSubjectsAndBank();
  await seedAdmin();
  persistNow();
  console.log(`Database ready (${DIALECT}).`);
}

async function closeDatabase() {
  persistNow();
  if (pgPool) await pgPool.end();
}

module.exports = {
  DIALECT,
  initDatabase,
  closeDatabase,
  query,
  one,
  tx,
  json,
  persistNow,
  REQUIRED_SUBJECTS
};
