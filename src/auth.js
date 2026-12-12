"use strict";
const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { asyncRoute, text, isEmail, audit } = require("./util");
const { query, one } = require("./db");

const JWT_SECRET = process.env.JWT_SECRET || "";
const TOKEN_TTL = "7d";

function assertSecret() {
  if (!JWT_SECRET || JWT_SECRET.length < 32) {
    throw new Error("JWT_SECRET must be set to at least 32 characters.");
  }
}

function makeToken(user) {
  assertSecret();
  return jwt.sign({ id: user.id, role: user.role, email: user.email }, JWT_SECRET, { expiresIn: TOKEN_TTL });
}

function readToken(req) {
  const header = req.headers.authorization || "";
  if (header.startsWith("Bearer ")) return header.slice(7);
  if (typeof req.query.token === "string") return req.query.token;
  return "";
}

function authenticate(req, res, next) {
  const token = readToken(req);
  if (!token) return res.status(401).json({ error: "Please sign in." });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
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
      token: makeToken(user),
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
  res.json({ message: "Login successful.", token: makeToken(user), user: safeUser(user) });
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

module.exports = { router, authenticate, loadAccount, adminOnly, safeUser, makeToken, assertSecret };
