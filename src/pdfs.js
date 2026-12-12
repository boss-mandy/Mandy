"use strict";
const express = require("express");
const multer = require("multer");
const pdfParse = require("pdf-parse");
const { asyncRoute, int, text, pageParams, audit } = require("./util");
const { query, one, tx, json } = require("./db");

const router = express.Router();
const adminRouter = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: 10 },
  fileFilter: (_req, file, done) => {
    const ok = file.mimetype === "application/pdf" || /\.pdf$/i.test(file.originalname || "");
    done(ok ? null : new Error("Only PDF documents can be uploaded."), ok);
  }
});

const MAX_PAGES = 600;

/** Split page text into overlapping, sentence-aware sections for search + RAG. */
function chunkPage(pageNumber, content) {
  const clean = content.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const chunks = [];
  const size = 1000;
  const overlap = 140;
  let start = 0;
  while (start < clean.length) {
    let end = Math.min(start + size, clean.length);
    if (end < clean.length) {
      const window = clean.slice(end - 120, end);
      const boundary = Math.max(window.lastIndexOf(". "), window.lastIndexOf("? "), window.lastIndexOf("! "));
      if (boundary > 40) end = end - 120 + boundary + 1;
    }
    const piece = clean.slice(start, end).trim();
    if (piece.length > 60) chunks.push({ page: pageNumber, content: piece });
    if (end >= clean.length) break;
    start = Math.max(end - overlap, start + 1);
  }
  return chunks;
}

async function extractPdf(buffer) {
  const pages = [];
  const parsed = await pdfParse(buffer, {
    max: MAX_PAGES,
    pagerender: async pageData => {
      const content = await pageData.getTextContent();
      const out = content.items.map(item => item.str + (item.hasEOL ? "\n" : " ")).join("");
      pages.push(out);
      return out;
    }
  });
  const pageTexts = pages.length ? pages : [parsed.text || ""];
  const chunks = [];
  pageTexts.forEach((content, index) => chunks.push(...chunkPage(index + 1, content)));
  return {
    pages: pageTexts.length,
    totalPages: parsed.numpages || pageTexts.length,
    chunks,
    chars: pageTexts.join(" ").length
  };
}

async function indexPdf(pdfId, buffer) {
  try {
    const extracted = await extractPdf(buffer);
    await tx(async client => {
      await client.query("DELETE FROM cbt_pdf_chunks WHERE pdf_id=$1", [pdfId]);
      for (let i = 0; i < extracted.chunks.length; i += 1) {
        const chunk = extracted.chunks[i];
        await client.query(
          "INSERT INTO cbt_pdf_chunks(pdf_id, page, chunk_index, content) VALUES($1,$2,$3,$4)",
          [pdfId, chunk.page, i, chunk.content]
        );
      }
      await client.query(
        "UPDATE cbt_pdfs SET pages=$1, chunk_count=$2, text_status=$3 WHERE id=$4",
        [extracted.pages, extracted.chunks.length, extracted.chunks.length ? "indexed" : "empty", pdfId]
      );
    });
    return extracted;
  } catch (error) {
    console.warn("PDF indexing failed:", error.message);
    await query("UPDATE cbt_pdfs SET text_status='failed' WHERE id=$1", [pdfId]);
    return null;
  }
}

async function loadPages(pdfId, wantedPage) {
  const rows = await query(
    `SELECT page, content FROM cbt_pdf_chunks WHERE pdf_id=$1 ${wantedPage ? "AND page=$2" : ""}
     ORDER BY page, chunk_index`,
    wantedPage ? [pdfId, wantedPage] : [pdfId]
  );
  const map = new Map();
  for (const row of rows.rows) {
    const page = Number(row.page);
    map.set(page, (map.get(page) || "") + (map.get(page) ? " " : "") + row.content);
  }
  return [...map.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([page, content]) => ({ page, content }));
}

/* ----------------------------- student routes ----------------------------- */

router.get("/pdfs", asyncRoute(async (req, res) => {
  const { limit, offset } = pageParams(req, 50, 100);
  const subjectId = int(req.query.subject_id, 0, 0, 1e12);
  const params = [limit, offset];
  let where = "p.status='published'";
  if (subjectId) {
    params.push(subjectId);
    where += ` AND p.subject_id=$${params.length}`;
  }
  const result = await query(
    `SELECT p.id, p.title, p.description, p.topic, p.category, p.pages, p.chunk_count,
            p.created_at, s.name AS subject
     FROM cbt_pdfs p LEFT JOIN cbt_subjects s ON s.id=p.subject_id
     WHERE ${where}
     ORDER BY p.created_at DESC LIMIT $1 OFFSET $2`,
    params
  );
  res.json({ documents: result.rows });
}));

router.get("/pdfs/search", asyncRoute(async (req, res) => {
  const term = text(req.query.q, 120);
  if (term.length < 2) return res.json({ matches: [], documents: [] });
  const like = `%${term.replace(/[%_]/g, "")}%`;
  const matches = await query(
    `SELECT c.pdf_id, c.page, c.content, p.title, p.subject_id
     FROM cbt_pdf_chunks c JOIN cbt_pdfs p ON p.id=c.pdf_id
     WHERE p.status='published' AND LOWER(c.content) LIKE LOWER($1)
     ORDER BY p.created_at DESC LIMIT 40`,
    [like]
  );
  const documents = await query(
    `SELECT p.id, p.title, p.category, p.topic, p.pages, s.name AS subject
     FROM cbt_pdfs p LEFT JOIN cbt_subjects s ON s.id=p.subject_id
     WHERE p.status='published' AND (LOWER(p.title) LIKE LOWER($1) OR LOWER(p.description) LIKE LOWER($1))
     LIMIT 20`,
    [like]
  );
  const seen = new Map();
  for (const row of matches.rows) {
    const key = `${row.pdf_id}:${row.page}`;
    if (!seen.has(key)) {
      seen.set(key, {
        pdf_id: row.pdf_id, title: row.title, page: Number(row.page),
        snippet: String(row.content).slice(0, 260)
      });
    }
  }
  res.json({ matches: [...seen.values()].slice(0, 20), documents: documents.rows });
}));

router.get("/pdfs/:id", asyncRoute(async (req, res) => {
  const doc = await one(
    `SELECT p.id, p.title, p.description, p.topic, p.category, p.pages, p.chunk_count, p.status,
            p.created_at, s.name AS subject
     FROM cbt_pdfs p LEFT JOIN cbt_subjects s ON s.id=p.subject_id
     WHERE p.id=$1 AND p.status='published'`,
    [req.params.id]
  );
  if (!doc) return res.status(404).json({ error: "Document not found." });
  const page = int(req.query.page, 1, 1, MAX_PAGES);
  const pages = await loadPages(doc.id, page);
  res.json({ document: doc, page, pages });
}));

router.get("/pdfs/:id/file", asyncRoute(async (req, res) => {
  const doc = await one("SELECT filename, mime, data FROM cbt_pdfs WHERE id=$1", [req.params.id]);
  if (!doc || !doc.data) return res.status(404).json({ error: "Document file not available." });
  const buffer = Buffer.from(doc.data);
  res.setHeader("Content-Type", doc.mime || "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${String(doc.filename).replace(/["\\]/g, "")}"`);
  res.setHeader("Cache-Control", "private, max-age=3600");
  res.send(buffer);
}));

/* --------------------------- retrieval for the AI --------------------------- */

const STOPWORDS = new Set(("the and for with that this from have has are was were will would can could " +
  "should your you our their what when where which who whom why how does did not but also into than " +
  "about explain please tell give find show between within after before during while").split(" "));

function tokenize(value) {
  return [...new Set(String(value || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/).filter(w => w.length > 3 && !STOPWORDS.has(w)))].slice(0, 12);
}

/** Keyword retrieval over indexed sections. Returns sections with document + page. */
async function retrieve(question, { subjectId = null, limit = 6 } = {}) {
  const tokens = tokenize(question);
  if (!tokens.length) return [];
  const params = [];
  const clauses = tokens.map(token => {
    params.push(`%${token}%`);
    return `LOWER(c.content) LIKE $${params.length}`;
  });
  let sql = `SELECT c.pdf_id, c.page, c.content, p.title, p.subject_id, s.name AS subject
             FROM cbt_pdf_chunks c JOIN cbt_pdfs p ON p.id=c.pdf_id
             LEFT JOIN cbt_subjects s ON s.id=p.subject_id
             WHERE p.status='published' AND (${clauses.join(" OR ")})`;
  if (subjectId) {
    params.push(subjectId);
    sql += ` AND p.subject_id=$${params.length}`;
  }
  params.push(80);
  sql += ` LIMIT $${params.length}`;

  const rows = (await query(sql, params)).rows;
  const scored = rows.map(row => {
    const haystack = String(row.content).toLowerCase();
    let score = 0;
    for (const token of tokens) {
      const hits = haystack.split(token).length - 1;
      score += hits;
    }
    return { ...row, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map(row => ({
    pdf_id: row.pdf_id,
    title: row.title,
    subject: row.subject || "",
    page: Number(row.page),
    content: String(row.content).slice(0, 1400),
    score: row.score
  }));
}

/* ------------------------------ admin routes ------------------------------ */

adminRouter.get("/pdfs", asyncRoute(async (req, res) => {
  const result = await query(
    `SELECT p.id, p.title, p.description, p.topic, p.category, p.pages, p.chunk_count,
            p.status, p.text_status, p.size_bytes, p.created_at, s.name AS subject
     FROM cbt_pdfs p LEFT JOIN cbt_subjects s ON s.id=p.subject_id
     ORDER BY p.created_at DESC LIMIT 200`
  );
  res.json({ documents: result.rows });
}));

adminRouter.post("/pdfs", upload.array("files", 10), asyncRoute(async (req, res) => {
  const files = req.files || [];
  if (!files.length) return res.status(400).json({ error: "Select at least one PDF file." });

  const subjectId = int(req.body.subject_id, 0, 0, 1e12) || null;
  const topic = text(req.body.topic, 160);
  const category = text(req.body.category, 80) || "General";
  const publish = ["1", "true", "on"].includes(String(req.body.publish || "").toLowerCase());
  const created = [];

  for (const file of files) {
    const title = text(file.originalname.replace(/\.pdf$/i, "").replace(/[_-]+/g, " "), 200) || "Untitled document";
    const inserted = await query(
      `INSERT INTO cbt_pdfs(title, description, subject_id, topic, category, filename, mime,
                            size_bytes, data, status, text_status, uploaded_by)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'pending',$11)`,
      [
        title, text(req.body.description, 600), subjectId, topic, category,
        file.originalname, "application/pdf", file.size, file.buffer,
        publish ? "published" : "draft", req.user.id
      ]
    );
    let id = inserted.rows && inserted.rows[0] ? inserted.rows[0].id : null;
    if (!id) {
      const found = await one("SELECT id FROM cbt_pdfs WHERE filename=$1 ORDER BY id DESC", [file.originalname]);
      id = found ? found.id : null;
    }
    if (!id) continue;
    const index = await indexPdf(id, file.buffer);
    created.push({
      id, title, pages: index ? index.pages : 0,
      chunks: index ? index.chunks.length : 0,
      text_status: index ? (index.chunks.length ? "indexed" : "empty") : "failed"
    });
  }

  await audit(req, "pdf_upload", `${created.length} document(s): ${created.map(c => c.title).join(", ")}`);
  res.status(201).json({ message: `${created.length} document(s) uploaded and processed.`, documents: created });
}));

adminRouter.patch("/pdfs/:id", asyncRoute(async (req, res) => {
  const doc = await one("SELECT id FROM cbt_pdfs WHERE id=$1", [req.params.id]);
  if (!doc) return res.status(404).json({ error: "Document not found." });
  const fields = [];
  const params = [];
  const push = (column, value) => {
    params.push(value);
    fields.push(`${column}=$${params.length}`);
  };
  if (req.body.title !== undefined) push("title", text(req.body.title, 200));
  if (req.body.description !== undefined) push("description", text(req.body.description, 600));
  if (req.body.topic !== undefined) push("topic", text(req.body.topic, 160));
  if (req.body.category !== undefined) push("category", text(req.body.category, 80) || "General");
  if (req.body.subject_id !== undefined) push("subject_id", int(req.body.subject_id, 0, 0, 1e12) || null);
  if (req.body.status !== undefined) {
    const status = String(req.body.status) === "published" ? "published" : "draft";
    push("status", status);
  }
  if (!fields.length) return res.status(400).json({ error: "Nothing to update." });
  params.push(req.params.id);
  await query(`UPDATE cbt_pdfs SET ${fields.join(", ")} WHERE id=$${params.length}`, params);
  await audit(req, "pdf_update", `Document ${req.params.id}`);
  res.json({ message: "Document updated." });
}));

adminRouter.post("/pdfs/:id/reindex", asyncRoute(async (req, res) => {
  const doc = await one("SELECT id, data FROM cbt_pdfs WHERE id=$1", [req.params.id]);
  if (!doc || !doc.data) return res.status(404).json({ error: "Document file not available." });
  const index = await indexPdf(doc.id, Buffer.from(doc.data));
  if (!index) return res.status(422).json({ error: "This PDF could not be processed. It may be scanned images." });
  await audit(req, "pdf_reindex", `Document ${doc.id}: ${index.chunks.length} sections`);
  res.json({ message: `Indexed ${index.chunks.length} sections from ${index.pages} pages.` });
}));

adminRouter.delete("/pdfs/:id", asyncRoute(async (req, res) => {
  const doc = await one("SELECT id, title FROM cbt_pdfs WHERE id=$1", [req.params.id]);
  if (!doc) return res.status(404).json({ error: "Document not found." });
  await query("DELETE FROM cbt_pdf_chunks WHERE pdf_id=$1", [doc.id]);
  await query("DELETE FROM cbt_pdfs WHERE id=$1", [doc.id]);
  await audit(req, "pdf_delete", `Document ${doc.id} (${doc.title})`);
  res.json({ message: "Document deleted." });
}));

module.exports = { router, adminRouter, retrieve, json };
