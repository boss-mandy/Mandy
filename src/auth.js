"use strict";
const crypto = require("crypto");
const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { asyncRoute, text, isEmail, audit } = require("./util");
const { query, one } = require("./db");

const ENV_SECRET = (process.env.JWT_SECRET || "").trim();
const TOKEN_TTL = "7d";
let cachedSecret = ENV_SECRET.length >= 32 ? ENV_SECRET : "";

/**
 * Signing-key resolution.
 *
 * A configured JWT_SECRET always wins. When it is absent the platform generates
 * a cryptographically random key once and keeps it in the database, so it never
 * falls back to a shared or hard-coded default and sessions survive restarts.
 */
async function getSecret() {
  if (cachedSecret) return cachedSecret;
  if (ENV_SECRET) throw new Error("JWT_SECRET must be at least 32 characters when set.");

  await query("CREATE TABLE IF NOT EXISTS cbt_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  const stored = await one("SELECT value FROM cbt_settings WHERE key=$1", ["jwt_secret"]);
  if (stored && String(stored.value).length >= 32) {
    cachedSecret = String(stored.value);
    return cachedSecret;
  }

  const generated = crypto.randomBytes(48).toString("hex");
  try {
    await query("INSERT INTO cbt_settings(key, value) VALUES($1,$2)", ["jwt_secret", generated]);
  } catch {
    /* a second instance created it first; read the winner below */
  }
  const confirmed = await one("SELECT value FROM cbt_settings WHERE key=$1", ["jwt_secret"]);
  cachedSecret = confirmed && String(confirmed.value).length >= 32 ? String(confirmed.value) : generated;
  return cachedSecret;
}

async function assertSecret() {
  await getSecret();
}

async function makeToken(user) {
  return jwt.sign(
    { id: user.id, role: user.role, email: user.email },
    await getSecret(),
    { expiresIn: TOKEN_TTL }
  );
}

function readToken(req) {
  const header = req.headers.authorization || "";
  if (header.startsWith("Bearer ")) return header.slice(7);
  if (typeof req.query.token === "string") return req.query.token;
  return "";
}

async function authenticate(req, res, next) {
  const token = readToken(req);
  if (!token) return res.status(401).json({ error: "Please sign in." });
  try {
    req.user = jwt.verify(token, await getSecret());
    return next();
  } catch {
    return res.status(401).json({ error: "Your session has expired. Please sign in again." });
  }
}

/** Loads the account so a suspended student cannot keep using an old token. */
async function loadAccount(req, res, next) {
  try {
    const account = await one(
      "SELECT id, name, email, role, status, created_at FROM cbt_users WHERE id=$1",
      [req.user.id]
    );
    if (!account) return res.status(401).json({ error: "Account not found." });
    if (account.status === "suspended") {
      return res.status(403).json({ error: "This account has been suspended. Contact the administrator." });
    }
    req.account = account;
    req.user.role = account.role;
    req.user.email = account.email;
    next();
  } catch (error) {
    next(error);
  }
}

function adminOnly(req, res, next) {
  if (!req.user || req.user.role !== "admin") {
    return res.status(403).json({ error: "Administrator access required." });
  }
  next();
}

function safeUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    status: user.status || "active",
    created_at: user.created_at
  };
}

const router = express.Router();

router.post("/register", asyncRoute(async (req, res) => {
  const name = text(req.body && req.body.name, 100);
  const email = text(req.body && req.body.email, 254).toLowerCase();
  const password = String((req.body && req.body.password) || "");

  if (name.length < 2) return res.status(400).json({ error: "Enter your full name." });
  if (!isEmail(email)) return res.status(400).json({ error: "Enter a valid email address." });
  if (password.length < 8 || password.length > 128) {
    return res.status(400).json({ error: "Password must contain 8 to 128 characters." });
  }

  const hash = await bcrypt.hash(password, 12);
  try {
    const result = await query(
      `INSERT INTO cbt_users(name, email, password_hash, role, status)
       VALUES($1,$2,$3,'student','active')
       RETURNING id, name, email, role, status, created_at`,
      [name, email, hash]
    );
    const user = result.rows[0] || (await one("SELECT id,name,email,role,status,created_at FROM cbt_users WHERE email=$1", [email]));
    res.status(201).json({
      message: "Account created successfully.",
      token: await makeToken(user),
      user: safeUser(user)
    });
  } catch (error) {
    if (error.code === "23505" || /UNIQUE constraint failed/i.test(error.message || "")) {
      return res.status(409).json({ error: "This email is already registered. Please sign in." });
    }
    throw error;
  }
}));

router.post("/login", asyncRoute(async (req, res) => {
  const email = text(req.body && req.body.email, 254).toLowerCase();
  const password = String((req.body && req.body.password) || "");
  if (!email || !password) {
    return res.status(400).json({ error: "Email and password are required." });
  }

  const user = await one(
    "SELECT id, name, email, password_hash, role, status, created_at FROM cbt_users WHERE email=$1",
    [email]
  );
  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    return res.status(401).json({ error: "Incorrect email or password." });
  }
  if (user.status === "suspended") {
    return res.status(403).json({ error: "This account has been suspended. Contact the administrator." });
  }

  await query("UPDATE cbt_users SET last_login_at=NOW() WHERE id=$1", [user.id]).catch(() => {});
  res.json({ message: "Login successful.", token: await makeToken(user), user: safeUser(user) });
}));

router.get("/me", authenticate, asyncRoute(async (req, res) => {
  const account = await one(
    "SELECT id, name, email, role, status, created_at FROM cbt_users WHERE id=$1",
    [req.user.id]
  );
  if (!account) return res.status(404).json({ error: "User not found." });
  res.json({ user: safeUser(account) });
}));

router.post("/password", authenticate, asyncRoute(async (req, res) => {
  const current = String((req.body && req.body.current_password) || "");
  const next = String((req.body && req.body.new_password) || "");
  if (next.length < 8 || next.length > 128) {
    return res.status(400).json({ error: "New password must contain 8 to 128 characters." });
  }
  const account = await one("SELECT id, password_hash FROM cbt_users WHERE id=$1", [req.user.id]);
  if (!account || !(await bcrypt.compare(current, account.password_hash))) {
    return res.status(401).json({ error: "Current password is incorrect." });
  }
  await query("UPDATE cbt_users SET password_hash=$1 WHERE id=$2", [await bcrypt.hash(next, 12), req.user.id]);
  await audit(req, "password_change", "Password updated by account owner");
  res.json({ message: "Password updated." });
}));

/* ---------------------------- first-run setup ---------------------------- */

router.get("/setup/status", asyncRoute(async (_req, res) => {
  const existing = await one("SELECT COUNT(*) AS total FROM cbt_users WHERE role='admin'");
  const total = Number((existing && (existing.total ?? existing.count)) || 0);
  res.json({ needs_setup: total === 0, admins: total });
}));

router.post("/setup/admin", asyncRoute(async (req, res) => {
  const name = text(req.body && req.body.name, 100);
  const email = text(req.body && req.body.email, 254).toLowerCase();
  const password = String((req.body && req.body.password) || "");

  if (name.length < 2) return res.status(400).json({ error: "Enter the administrator's full name." });
  if (!isEmail(email)) return res.status(400).json({ error: "Enter a valid email address." });
  if (password.length < 10 || password.length > 128) {
    return res.status(400).json({ error: "Password must contain 10 to 128 characters." });
  }

  const existing = await one("SELECT COUNT(*) AS total FROM cbt_users WHERE role='admin'");
  if (Number((existing && (existing.total ?? existing.count)) || 0) > 0) {
    return res.status(409).json({ error: "An administrator already exists. Sign in instead." });
  }

  const hash = await bcrypt.hash(password, 12);
  const result = await query(
    `INSERT INTO cbt_users(name, email, password_hash, role, status)
     VALUES($1,$2,$3,'admin','active')
     RETURNING id, name, email, role, status, created_at`,
    [name, email, hash]
  );
  const user = result.rows[0];
  await audit({ user: { id: user.id, email: user.email } }, "admin_setup", "First administrator account created");
  res.status(201).json({ message: "Administrator account created.", token: await makeToken(user), user: safeUser(user) });
}));

module.exports = { router, authenticate, loadAccount, adminOnly, safeUser, makeToken, assertSecret, getSecret };
