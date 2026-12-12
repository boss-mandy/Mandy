"use strict";
const express = require("express");
const { asyncRoute, int, text, pageParams, audit, publicQuestion } = require("./util");
const { query, one, tx, json } = require("./db");
const { toMillis } = require("./content");

const router = express.Router();

/* ------------------------------- dashboard ------------------------------- */

router.get("/stats", asyncRoute(async (_req, res) => {
  const [students, activeStudents, attempts, inProgress, questions, published, pdfs, exams, publishedExams,
    submissions, avg, recent, activity] = await Promise.all([
    one("SELECT COUNT(*) AS c FROM cbt_users WHERE role='student'"),
    one("SELECT COUNT(*) AS c FROM cbt_users WHERE role='student' AND status='active'"),
    one("SELECT COUNT(*) AS c FROM cbt_attempts"),
    one("SELECT COUNT(*) AS c FROM cbt_attempts WHERE status='in_progress'"),
    one("SELECT COUNT(*) AS c FROM cbt_questions"),
    one("SELECT COUNT(*) AS c FROM cbt_questions WHERE published=TRUE"),
    one("SELECT COUNT(*) AS c FROM cbt_pdfs"),
    one("SELECT COUNT(*) AS c FROM cbt_exams"),
    one("SELECT COUNT(*) AS c FROM cbt_exams WHERE published=TRUE"),
    one("SELECT COUNT(*) AS c FROM cbt_attempts WHERE status <> 'in_progress'"),
    one(`SELECT AVG(CASE WHEN total > 0 THEN (score::numeric / total) * 100 ELSE NULL END) AS a
         FROM cbt_attempts WHERE status <> 'in_progress'`).catch(async () =>
      one(`SELECT AVG(CASE WHEN total > 0 THEN (CAST(score AS REAL) / total) * 100 ELSE NULL END) AS a
           FROM cbt_attempts WHERE status <> 'in_progress'`)),
    query(
      `SELECT a.id, a.score, a.total, a.status, a.submitted_at, u.name AS student, s.name AS subject
       FROM cbt_attempts a JOIN cbt_users u ON u.id=a.user_id JOIN cbt_subjects s ON s.id=a.subject_id
       ORDER BY a.started_at DESC LIMIT 8`
    ),
    query("SELECT id, actor_email, action, details, created_at FROM cbt_audit_logs ORDER BY id DESC LIMIT 10")
  ]);

  res.json({
    stats: {
      total_students: Number(students.c || 0),
      active_students: Number(activeStudents.c || 0),
      total_attempts: Number(attempts.c || 0),
      pending_submissions: Number(inProgress.c || 0),
      total_questions: Number(questions.c || 0),
      published_questions: Number(published.c || 0),
      total_pdfs: Number(pdfs.c || 0),
      total_exams: Number(exams.c || 0),
      published_exams: Number(publishedExams.c || 0),
      submitted_attempts: Number(submissions.c || 0),
      average_percent: avg && avg.a !== null ? Math.round(Number(avg.a)) : null
    },
    recent_attempts: recent.rows,
    activity: activity.rows
  });
}));

/* -------------------------------- students -------------------------------- */

router.get("/students", asyncRoute(async (req, res) => {
  const { limit, offset } = pageParams(req, 25, 100);
  const term = text(req.query.q, 80);
  const params = [];
  let where = "u.role='student'";
  if (term) {
    params.push(`%${term.toLowerCase()}%`);
    where += ` AND (LOWER(u.name) LIKE $${params.length} OR LOWER(u.email) LIKE $${params.length})`;
  }
  params.push(limit, offset);
  const rows = await query(
    `SELECT u.id, u.name, u.email, u.role, u.status, u.created_at,
            (SELECT COUNT(*) FROM cbt_attempts a WHERE a.user_id=u.id AND a.status <> 'in_progress') AS attempts,
            (SELECT AVG(CASE WHEN a.total > 0 THEN (CAST(a.score AS REAL)/a.total)*100 END)
               FROM cbt_attempts a WHERE a.user_id=u.id AND a.status <> 'in_progress') AS average
     FROM cbt_users u WHERE ${where} ORDER BY u.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  ).catch(async () => query(
    `SELECT u.id, u.name, u.email, u.role, u.status, u.created_at,
            (SELECT COUNT(*) FROM cbt_attempts a WHERE a.user_id=u.id AND a.status <> 'in_progress') AS attempts,
            (SELECT AVG(CASE WHEN a.total > 0 THEN (a.score::numeric/a.total)*100 END)
               FROM cbt_attempts a WHERE a.user_id=u.id AND a.status <> 'in_progress') AS average
     FROM cbt_users u WHERE ${where} ORDER BY u.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  ));
  const total = await one("SELECT COUNT(*) AS c FROM cbt_users WHERE role='student'");
  res.json({
    students: rows.rows.map(r => ({ ...r, average: r.average === null ? null : Math.round(Number(r.average)) })),
    total: Number(total.c || 0)
  });
}));

router.patch("/students/:id", asyncRoute(async (req, res) => {
  const target = await one("SELECT id, role, email FROM cbt_users WHERE id=$1", [req.params.id]);
  if (!target) return res.status(404).json({ error: "Student not found." });
  if (String(target.id) === String(req.user.id) && req.body.status === "suspended") {
    return res.status(400).json({ error: "You cannot suspend your own account." });
  }

  const fields = [];
  const params = [];
  const push = (column, value) => {
    params.push(value);
    fields.push(`${column}=$${params.length}`);
  };
  if (req.body.status !== undefined) {
    push("status", String(req.body.status) === "suspended" ? "suspended" : "active");
  }
  if (req.body.name !== undefined) push("name", text(req.body.name, 100));
  if (req.body.role !== undefined) {
    if (!["student", "admin"].includes(req.body.role)) {
      return res.status(400).json({ error: "Role must be student or admin." });
    }
    if (String(target.id) === String(req.user.id) && req.body.role !== "admin") {
      return res.status(400).json({ error: "You cannot remove your own administrator access." });
    }
    push("role", req.body.role);
  }
  if (!fields.length) return res.status(400).json({ error: "Nothing to update." });
  params.push(target.id);
  await query(`UPDATE cbt_users SET ${fields.join(", ")} WHERE id=$${params.length}`, params);
  await audit(req, "student_update", `${target.email}: ${fields.join(", ")}`);
  res.json({ message: "Student account updated." });
}));

/* -------------------------- subjects and topics -------------------------- */

router.get("/subjects", asyncRoute(async (_req, res) => {
  const result = await query(
    `SELECT s.*, (SELECT COUNT(*) FROM cbt_questions q WHERE q.subject_id=s.id) AS question_count
     FROM cbt_subjects s ORDER BY s.name`
  );
  res.json({ subjects: result.rows.map(r => ({ ...r, question_count: Number(r.question_count || 0) })) });
}));

router.post("/subjects", asyncRoute(async (req, res) => {
  const name = text(req.body && req.body.name, 120);
  const examType = String((req.body && req.body.exam_type) || "BOTH").toUpperCase();
  if (name.length < 2) return res.status(400).json({ error: "Enter a subject name." });
  if (!["WAEC", "JAMB", "BOTH"].includes(examType)) {
    return res.status(400).json({ error: "exam_type must be WAEC, JAMB or BOTH." });
  }
  const dup = await one("SELECT id FROM cbt_subjects WHERE LOWER(name)=LOWER($1)", [name]);
  if (dup) return res.status(409).json({ error: "That subject already exists." });
  await query("INSERT INTO cbt_subjects(name, exam_type, description) VALUES($1,$2,$3)",
    [name, examType, text(req.body && req.body.description, 400)]);
  await audit(req, "subject_create", name);
  res.status(201).json({ message: "Subject created." });
}));

router.patch("/subjects/:id", asyncRoute(async (req, res) => {
  const subject = await one("SELECT id FROM cbt_subjects WHERE id=$1", [req.params.id]);
  if (!subject) return res.status(404).json({ error: "Subject not found." });
  const name = text(req.body && req.body.name, 120);
  if (name.length < 2) return res.status(400).json({ error: "Enter a subject name." });
  await query("UPDATE cbt_subjects SET name=$1 WHERE id=$2", [name, subject.id]);
  await audit(req, "subject_update", `${subject.id} -> ${name}`);
  res.json({ message: "Subject updated." });
}));

router.delete("/subjects/:id", asyncRoute(async (req, res) => {
  const subject = await one("SELECT id, name FROM cbt_subjects WHERE id=$1", [req.params.id]);
  if (!subject) return res.status(404).json({ error: "Subject not found." });
  const used = await one("SELECT COUNT(*) AS c FROM cbt_questions WHERE subject_id=$1", [subject.id]);
  if (Number(used.c) > 0) {
    return res.status(409).json({
      error: `This subject still has ${used.c} question(s). Move or delete them first.`
    });
  }
  await query("DELETE FROM cbt_subjects WHERE id=$1", [subject.id]);
  await audit(req, "subject_delete", subject.name);
  res.json({ message: "Subject deleted." });
}));

router.get("/topics", asyncRoute(async (req, res) => {
  const subjectId = int(req.query.subject_id, 0, 0, 1e12);
  const params = [];
  let where = "1=1";
  if (subjectId) {
    params.push(subjectId);
    where = "subject_id=$1";
  }
  const result = await query(
    `SELECT id, subject_id, name FROM cbt_topics WHERE ${where} ORDER BY name`,
    params
  );
  res.json({ topics: result.rows });
}));

router.post("/topics", asyncRoute(async (req, res) => {
  const subjectId = int(req.body && req.body.subject_id, 0, 0, 1e12);
  const name = text(req.body && req.body.name, 160);
  if (!subjectId || name.length < 2) return res.status(400).json({ error: "Choose a subject and topic name." });
  const dup = await one("SELECT id FROM cbt_topics WHERE subject_id=$1 AND LOWER(name)=LOWER($2)",
    [subjectId, name]);
  if (dup) return res.status(409).json({ error: "That topic already exists for this subject." });
  await query("INSERT INTO cbt_topics(subject_id, name) VALUES($1,$2)", [subjectId, name]);
  await audit(req, "topic_create", name);
  res.status(201).json({ message: "Topic created." });
}));

router.delete("/topics/:id", asyncRoute(async (req, res) => {
  const topic = await one("SELECT id, name, subject_id FROM cbt_topics WHERE id=$1", [req.params.id]);
  if (!topic) return res.status(404).json({ error: "Topic not found." });
  await query("DELETE FROM cbt_topics WHERE id=$1", [topic.id]);
  await audit(req, "topic_delete", topic.name);
  res.json({ message: "Topic deleted." });
}));

/* ------------------------------- questions ------------------------------- */

function normaliseOptions(input) {
  if (!input) return {};
  if (Array.isArray(input)) {
    const out = {};
    input.forEach((value, index) => {
      const label = String.fromCharCode(65 + index);
      if (String(value).trim()) out[label] = String(value).trim().slice(0, 600);
    });
    return out;
  }
  if (typeof input === "object") {
    const out = {};
    for (const [key, value] of Object.entries(input)) {
      const label = String(key).trim().toUpperCase();
      if (String(value || "").trim()) out[label] = String(value).trim().slice(0, 600);
    }
    return out;
  }
  return {};
}

function validateQuestion(body) {
  const options = normaliseOptions(body.options);
  const keys = Object.keys(options);
  const question = text(body.question, 4000);
  const correct = text(body.correct_answer, 4).toUpperCase();
  if (question.length < 8) return { error: "The question text is too short." };
  if (keys.length < 2) return { error: "Provide at least two answer options." };
  if (!keys.includes(correct)) return { error: "The correct answer must match one of the option letters." };
  const examType = String(body.exam_type || "JAMB").toUpperCase();
  if (!["WAEC", "JAMB"].includes(examType)) return { error: "exam_type must be WAEC or JAMB." };
  const questionType = String(body.question_type || "objective");
  if (!["objective", "theory"].includes(questionType)) return { error: "question_type must be objective or theory." };
  return {
    value: {
      question,
      options,
      correct,
      explanation: text(body.explanation, 4000),
      examType,
      topic: text(body.topic, 160),
      difficulty: ["easy", "medium", "hard"].includes(String(body.difficulty)) ? String(body.difficulty) : "medium",
      imageUrl: (function (raw) {
        var value = text(raw, 400000);
        if (!value) return "";
        if (/^data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,/i.test(value)) return value;
        if (/^https?:\/\//i.test(value)) return value;
        return "";
      })(body.image_url),
      questionType,
      marks: int(body.marks, 1, 1, 100),
      published: body.published === undefined ? true : Boolean(body.published)
    }
  };
}

router.get("/questions", asyncRoute(async (req, res) => {
  const { limit, offset } = pageParams(req, 20, 100);
  const params = [];
  const clauses = [];
  const subjectId = int(req.query.subject_id, 0, 0, 1e12);
  if (subjectId) {
    params.push(subjectId);
    clauses.push(`q.subject_id=$${params.length}`);
  }
  if (req.query.exam_type) {
    params.push(String(req.query.exam_type).toUpperCase());
    clauses.push(`q.exam_type=$${params.length}`);
  }
  if (req.query.topic) {
    params.push(text(req.query.topic, 160));
    clauses.push(`q.topic=$${params.length}`);
  }
  if (req.query.difficulty) {
    params.push(String(req.query.difficulty));
    clauses.push(`q.difficulty=$${params.length}`);
  }
  if (req.query.q) {
    params.push(`%${text(req.query.q, 100).toLowerCase()}%`);
    clauses.push(`LOWER(q.question) LIKE $${params.length}`);
  }
  const where = clauses.length ? clauses.join(" AND ") : "1=1";
  params.push(limit, offset);
  const rows = await query(
    `SELECT q.*, s.name AS subject FROM cbt_questions q JOIN cbt_subjects s ON s.id=q.subject_id
     WHERE ${where} ORDER BY q.id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  const total = await one(`SELECT COUNT(*) AS c FROM cbt_questions q WHERE ${where}`,
    params.slice(0, params.length - 2));
  res.json({
    questions: rows.rows.map(r => ({ ...r, options: json(r.options, {}), published: Boolean(r.published) })),
    total: Number(total.c || 0)
  });
}));

router.post("/questions", asyncRoute(async (req, res) => {
  const subjectId = int(req.body && req.body.subject_id, 0, 0, 1e12);
  const subject = subjectId && await one("SELECT id FROM cbt_subjects WHERE id=$1", [subjectId]);
  if (!subject) return res.status(400).json({ error: "Choose a valid subject." });
  const checked = validateQuestion(req.body || {});
  if (checked.error) return res.status(400).json({ error: checked.error });
  const v = checked.value;
  await query(
    `INSERT INTO cbt_questions(subject_id, question, options, correct_answer, explanation, exam_type,
                               published, topic, difficulty, image_url, question_type, marks, year)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [subjectId, v.question, JSON.stringify(v.options), v.correct, v.explanation, v.examType,
      v.published, v.topic, v.difficulty, v.imageUrl, v.questionType, v.marks,
      int(req.body.year, null, 1970, 2100)]
  );
  await audit(req, "question_create", v.question.slice(0, 90));
  res.status(201).json({ message: "Question saved." });
}));

router.patch("/questions/:id", asyncRoute(async (req, res) => {
  const existing = await one("SELECT * FROM cbt_questions WHERE id=$1", [req.params.id]);
  if (!existing) return res.status(404).json({ error: "Question not found." });
  const merged = {
    question: req.body.question !== undefined ? req.body.question : existing.question,
    options: req.body.options !== undefined ? req.body.options : json(existing.options, {}),
    correct_answer: req.body.correct_answer !== undefined ? req.body.correct_answer : existing.correct_answer,
    explanation: req.body.explanation !== undefined ? req.body.explanation : existing.explanation,
    exam_type: req.body.exam_type !== undefined ? req.body.exam_type : existing.exam_type,
    topic: req.body.topic !== undefined ? req.body.topic : existing.topic,
    difficulty: req.body.difficulty !== undefined ? req.body.difficulty : existing.difficulty,
    image_url: req.body.image_url !== undefined ? req.body.image_url : existing.image_url,
    question_type: req.body.question_type !== undefined ? req.body.question_type : existing.question_type,
    marks: req.body.marks !== undefined ? req.body.marks : existing.marks,
    published: req.body.published !== undefined ? req.body.published : Boolean(existing.published)
  };
  const checked = validateQuestion(merged);
  if (checked.error) return res.status(400).json({ error: checked.error });
  const v = checked.value;
  const subjectId = int(req.body.subject_id, existing.subject_id, 1, 1e12);
  await query(
    `UPDATE cbt_questions SET subject_id=$1, question=$2, options=$3, correct_answer=$4, explanation=$5,
            exam_type=$6, published=$7, topic=$8, difficulty=$9, image_url=$10, question_type=$11, marks=$12
     WHERE id=$13`,
    [subjectId, v.question, JSON.stringify(v.options), v.correct, v.explanation, v.examType,
      v.published, v.topic, v.difficulty, v.imageUrl, v.questionType, v.marks, existing.id]
  );
  await audit(req, "question_update", `Question ${existing.id}`);
  res.json({ message: "Question updated." });
}));

router.delete("/questions/:id", asyncRoute(async (req, res) => {
  const existing = await one("SELECT id FROM cbt_questions WHERE id=$1", [req.params.id]);
  if (!existing) return res.status(404).json({ error: "Question not found." });
  await query("DELETE FROM cbt_exam_questions WHERE question_id=$1", [existing.id]);
  await query("DELETE FROM cbt_questions WHERE id=$1", [existing.id]);
  await audit(req, "question_delete", `Question ${existing.id}`);
  res.json({ message: "Question deleted." });
}));

/** Bulk import: JSON array or CSV with a header row. */
router.post("/questions/import", asyncRoute(async (req, res) => {
  const body = req.body || {};
  let rows = [];
  if (Array.isArray(body.questions)) {
    rows = body.questions;
  } else if (typeof body.csv === "string" && body.csv.trim()) {
    const lines = body.csv.trim().split(/\r?\n/).filter(Boolean);
    const header = lines[0].split(",").map(h => h.trim().toLowerCase());
    for (const line of lines.slice(1)) {
      const cells = line.match(/("([^"]|"")*"|[^,]*)(,|$)/g) || [];
      const values = cells.map(c => c.replace(/,$/, "").replace(/^"|"$/g, "").replace(/""/g, '"').trim());
      const record = {};
      header.forEach((key, index) => { record[key] = values[index] || ""; });
      rows.push({
        subject: record.subject,
        exam_type: record.exam_type || "JAMB",
        question: record.question,
        options: { A: record.a || record.option_a, B: record.b || record.option_b, C: record.c || record.option_c, D: record.d || record.option_d },
        correct_answer: record.answer || record.correct_answer,
        explanation: record.explanation,
        topic: record.topic,
        difficulty: record.difficulty
      });
    }
  }
  if (!rows.length) return res.status(400).json({ error: "Send a questions array or CSV text." });

  const subjects = (await query("SELECT id, name FROM cbt_subjects")).rows;
  const byName = new Map(subjects.map(s => [String(s.name).toLowerCase(), s.id]));
  const fallbackId = int(body.subject_id, 0, 0, 1e12) || null;

  let inserted = 0;
  const errors = [];
  await tx(async client => {
    for (let i = 0; i < rows.length; i += 1) {
      const raw = rows[i] || {};
      const subjectId = raw.subject ? byName.get(String(raw.subject).toLowerCase()) : fallbackId;
      if (!subjectId) {
        errors.push(`Row ${i + 1}: unknown subject "${raw.subject || ""}"`);
        continue;
      }
      const checked = validateQuestion(raw);
      if (checked.error) {
        errors.push(`Row ${i + 1}: ${checked.error}`);
        continue;
      }
      const v = checked.value;
      await client.query(
        `INSERT INTO cbt_questions(subject_id, question, options, correct_answer, explanation, exam_type,
                                   published, topic, difficulty, image_url, question_type, marks, year)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [subjectId, v.question, JSON.stringify(v.options), v.correct, v.explanation, v.examType,
          v.published, v.topic, v.difficulty, v.imageUrl, v.questionType, v.marks, int(raw.year, null, 1970, 2100)]
      );
      inserted += 1;
    }
  });
  await audit(req, "question_import", `${inserted} imported, ${errors.length} rejected`);
  res.json({
    message: `${inserted} question(s) imported.`,
    inserted,
    rejected: errors.length,
    errors: errors.slice(0, 15)
  });
}));

/* --------------------------------- exams --------------------------------- */

router.get("/exams", asyncRoute(async (_req, res) => {
  const result = await query(
    `SELECT e.*, s.name AS subject,
            (SELECT COUNT(*) FROM cbt_exam_questions q WHERE q.exam_id=e.id) AS fixed_questions,
            (SELECT COUNT(*) FROM cbt_attempts a WHERE a.exam_id=e.id) AS attempts
     FROM cbt_exams e JOIN cbt_subjects s ON s.id=e.subject_id ORDER BY e.created_at DESC`
  );
  res.json({ exams: result.rows });
}));

router.post("/exams", asyncRoute(async (req, res) => {
  const body = req.body || {};
  const title = text(body.title, 160);
  const subjectId = int(body.subject_id, 0, 0, 1e12);
  if (title.length < 3) return res.status(400).json({ error: "Enter an examination title." });
  if (!subjectId) return res.status(400).json({ error: "Choose a subject." });
  const examType = String(body.exam_type || "JAMB").toUpperCase();
  if (!["WAEC", "JAMB"].includes(examType)) return res.status(400).json({ error: "exam_type must be WAEC or JAMB." });
  const created = await query(
    `INSERT INTO cbt_exams(title, subject_id, exam_type, duration_minutes, instructions, scheduled_at,
                           published, results_released, pass_mark, question_count)
     VALUES($1,$2,$3,$4,$5,$6,$7,FALSE,$8,$9)
     RETURNING id`,
    [title, subjectId, examType, int(body.duration_minutes, 60, 1, 240), text(body.instructions, 2000),
      body.scheduled_at ? new Date(body.scheduled_at).toISOString() : null,
      Boolean(body.published), int(body.pass_mark, 50, 0, 100), int(body.question_count, 40, 1, 200)]
  );
  const newId = created.rows && created.rows[0] ? created.rows[0].id : null;
  await audit(req, "exam_create", title);
  res.status(201).json({ message: "Examination created.", exam: { id: newId, title } });
}));

router.patch("/exams/:id", asyncRoute(async (req, res) => {
  const exam = await one("SELECT * FROM cbt_exams WHERE id=$1", [req.params.id]);
  if (!exam) return res.status(404).json({ error: "Examination not found." });
  const b = req.body || {};
  const fields = [];
  const params = [];
  const push = (column, value) => {
    params.push(value);
    fields.push(`${column}=$${params.length}`);
  };
  if (b.title !== undefined) push("title", text(b.title, 160));
  if (b.subject_id !== undefined) push("subject_id", int(b.subject_id, exam.subject_id, 1, 1e12));
  if (b.exam_type !== undefined) push("exam_type", String(b.exam_type).toUpperCase() === "WAEC" ? "WAEC" : "JAMB");
  if (b.duration_minutes !== undefined) push("duration_minutes", int(b.duration_minutes, exam.duration_minutes, 1, 240));
  if (b.instructions !== undefined) push("instructions", text(b.instructions, 2000));
  if (b.scheduled_at !== undefined) {
    push("scheduled_at", b.scheduled_at ? new Date(b.scheduled_at).toISOString() : null);
  }
  if (b.published !== undefined) push("published", Boolean(b.published));
  if (b.results_released !== undefined) push("results_released", Boolean(b.results_released));
  if (b.pass_mark !== undefined) push("pass_mark", int(b.pass_mark, exam.pass_mark, 0, 100));
  if (b.question_count !== undefined) push("question_count", int(b.question_count, exam.question_count, 1, 200));
  if (!fields.length) return res.status(400).json({ error: "Nothing to update." });
  params.push(exam.id);
  await query(`UPDATE cbt_exams SET ${fields.join(", ")} WHERE id=$${params.length}`, params);
  await audit(req, "exam_update", `Exam ${exam.id}: ${fields.join(", ")}`);
  res.json({ message: "Examination updated." });
}));

router.delete("/exams/:id", asyncRoute(async (req, res) => {
  const exam = await one("SELECT id, title FROM cbt_exams WHERE id=$1", [req.params.id]);
  if (!exam) return res.status(404).json({ error: "Examination not found." });
  const attempts = await one("SELECT COUNT(*) AS c FROM cbt_attempts WHERE exam_id=$1", [exam.id]);
  if (Number(attempts.c) > 0) {
    return res.status(409).json({ error: "Students have already taken this examination. Unpublish it instead." });
  }
  await query("DELETE FROM cbt_exam_questions WHERE exam_id=$1", [exam.id]);
  await query("DELETE FROM cbt_exams WHERE id=$1", [exam.id]);
  await audit(req, "exam_delete", exam.title);
  res.json({ message: "Examination deleted." });
}));

router.get("/exams/:id/questions", asyncRoute(async (req, res) => {
  const rows = await query(
    `SELECT eq.id AS link_id, eq.position, q.* FROM cbt_exam_questions eq
     JOIN cbt_questions q ON q.id=eq.question_id WHERE eq.exam_id=$1 ORDER BY eq.position`,
    [req.params.id]
  );
  res.json({
    questions: rows.rows.map(r => ({ ...r, options: json(r.options, {}), published: Boolean(r.published) }))
  });
}));

router.post("/exams/:id/questions", asyncRoute(async (req, res) => {
  const exam = await one("SELECT id FROM cbt_exams WHERE id=$1", [req.params.id]);
  if (!exam) return res.status(404).json({ error: "Examination not found." });
  const ids = Array.isArray(req.body && req.body.question_ids) ? req.body.question_ids : [];
  if (!ids.length) return res.status(400).json({ error: "Select at least one question." });
  if (req.body.replace) {
    await query("DELETE FROM cbt_exam_questions WHERE exam_id=$1", [exam.id]);
  }
  const existing = await query("SELECT question_id FROM cbt_exam_questions WHERE exam_id=$1", [exam.id]);
  const have = new Set(existing.rows.map(r => String(r.question_id)));
  let position = existing.rowCount;
  let added = 0;
  for (const id of ids) {
    if (have.has(String(id))) continue;
    const question = await one("SELECT id FROM cbt_questions WHERE id=$1", [id]);
    if (!question) continue;
    position += 1;
    await query("INSERT INTO cbt_exam_questions(exam_id, question_id, position, marks) VALUES($1,$2,$3,1)",
      [exam.id, question.id, position]);
    added += 1;
  }
  await audit(req, "exam_questions", `Exam ${exam.id}: +${added}`);
  res.json({ message: `${added} question(s) attached.`, added });
}));

/* ------------------------------ submissions ------------------------------ */

router.get("/submissions", asyncRoute(async (req, res) => {
  const { limit, offset } = pageParams(req, 25, 100);
  const examId = int(req.query.exam_id, 0, 0, 1e12);
  const params = [];
  let where = "1=1";
  if (examId) {
    params.push(examId);
    where = "a.exam_id=$1";
  }
  if (req.query.status === "pending") where += " AND a.status='in_progress'";
  params.push(limit, offset);
  const rows = await query(
    `SELECT a.id, a.status, a.score, a.total, a.started_at, a.submitted_at, a.exam_id,
            u.name AS student, u.email, s.name AS subject, e.title AS exam_title,
            (SELECT COUNT(*) FROM cbt_theory_marks m WHERE m.attempt_id=a.id) AS marked_theory
     FROM cbt_attempts a
     JOIN cbt_users u ON u.id=a.user_id
     JOIN cbt_subjects s ON s.id=a.subject_id
     LEFT JOIN cbt_exams e ON e.id=a.exam_id
     WHERE ${where} ORDER BY a.started_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  res.json({ submissions: rows.rows });
}));

router.get("/submissions/:id", asyncRoute(async (req, res) => {
  const attempt = await one(
    `SELECT a.*, u.name AS student, u.email, s.name AS subject, e.title AS exam_title
     FROM cbt_attempts a JOIN cbt_users u ON u.id=a.user_id
     JOIN cbt_subjects s ON s.id=a.subject_id LEFT JOIN cbt_exams e ON e.id=a.exam_id
     WHERE a.id=$1`,
    [req.params.id]
  );
  if (!attempt) return res.status(404).json({ error: "Submission not found." });
  const marks = await query("SELECT question_id, marks, max_marks, comment FROM cbt_theory_marks WHERE attempt_id=$1",
    [attempt.id]);
  const markMap = new Map(marks.rows.map(m => [String(m.question_id), m]));
  res.json({
    submission: {
      id: attempt.id, student: attempt.student, email: attempt.email, subject: attempt.subject,
      exam_title: attempt.exam_title, status: attempt.status, score: attempt.score, total: attempt.total,
      submitted_at: attempt.submitted_at
    },
    questions: json(attempt.questions, []).map(q => ({
      ...publicQuestion(q),
      correct_answer: q.correct_answer,
      explanation: q.explanation || "",
      given: json(attempt.answers, {})[String(q.id)] || null,
      theory_answer: json(attempt.theory_answers, {})[String(q.id)] || "",
      theory_marks: markMap.get(String(q.id)) || null
    }))
  });
}));

router.post("/submissions/:id/marks", asyncRoute(async (req, res) => {
  const attempt = await one("SELECT * FROM cbt_attempts WHERE id=$1", [req.params.id]);
  if (!attempt) return res.status(404).json({ error: "Submission not found." });
  const marks = Array.isArray(req.body && req.body.marks) ? req.body.marks : [];
  if (!marks.length) return res.status(400).json({ error: "Send theory marks to save." });

  await tx(async client => {
    for (const entry of marks) {
      const questionId = int(entry.question_id, 0, 0, 1e12);
      if (!questionId) continue;
      const awarded = int(entry.marks, 0, 0, 100);
      const maxMarks = int(entry.max_marks, 10, 1, 100);
      await client.query("DELETE FROM cbt_theory_marks WHERE attempt_id=$1 AND question_id=$2",
        [attempt.id, questionId]);
      await client.query(
        "INSERT INTO cbt_theory_marks(attempt_id, question_id, marks, max_marks, comment) VALUES($1,$2,$3,$4,$5)",
        [attempt.id, questionId, Math.min(awarded, maxMarks), maxMarks, text(entry.comment, 400)]
      );
    }
    const awarded = await client.query(
      "SELECT COALESCE(SUM(marks),0) AS total FROM cbt_theory_marks WHERE attempt_id=$1", [attempt.id]
    );
    const questions = json(attempt.questions, []);
    const answers = json(attempt.answers, {});
    let objective = 0;
    let objectiveTotal = 0;
    for (const q of questions) {
      if ((q.question_type || "objective") === "theory") continue;
      objectiveTotal += Number(q.marks || 1);
      const given = answers[String(q.id)];
      if (given && String(given).trim().toUpperCase() === String(q.correct_answer).trim().toUpperCase()) {
        objective += Number(q.marks || 1);
      }
    }
    const theoryTotal = questions.filter(q => q.question_type === "theory")
      .reduce((sum, q) => sum + Number(q.marks || 1), 0);
    const score = objective + Number((awarded.rows[0] || {}).total || 0);
    const total = objectiveTotal + theoryTotal;
    await client.query("UPDATE cbt_attempts SET score=$1, total=$2 WHERE id=$3", [score, total, attempt.id]);
  });

  await audit(req, "theory_marking", `Attempt ${attempt.id}: ${marks.length} question(s) marked`);
  const updated = await one("SELECT score, total FROM cbt_attempts WHERE id=$1", [attempt.id]);
  res.json({ message: "Marks saved.", score: updated.score, total: updated.total });
}));

/* ------------------------- announcements and audit ------------------------- */

router.get("/announcements", asyncRoute(async (_req, res) => {
  const rows = await query("SELECT * FROM cbt_announcements ORDER BY created_at DESC LIMIT 100");
  res.json({ announcements: rows.rows });
}));

router.post("/announcements", asyncRoute(async (req, res) => {
  const title = text(req.body && req.body.title, 160);
  const body = text(req.body && req.body.body, 2000);
  if (title.length < 3 || body.length < 3) return res.status(400).json({ error: "Enter a title and message." });
  await query("INSERT INTO cbt_announcements(title, body, published) VALUES($1,$2,$3)",
    [title, body, req.body.published === undefined ? true : Boolean(req.body.published)]);
  await audit(req, "announcement_create", title);
  res.status(201).json({ message: "Announcement published." });
}));

router.patch("/announcements/:id", asyncRoute(async (req, res) => {
  const row = await one("SELECT id FROM cbt_announcements WHERE id=$1", [req.params.id]);
  if (!row) return res.status(404).json({ error: "Announcement not found." });
  if (req.body.published !== undefined) {
    await query("UPDATE cbt_announcements SET published=$1 WHERE id=$2", [Boolean(req.body.published), row.id]);
  }
  res.json({ message: "Announcement updated." });
}));

router.delete("/announcements/:id", asyncRoute(async (req, res) => {
  await query("DELETE FROM cbt_announcements WHERE id=$1", [req.params.id]);
  await audit(req, "announcement_delete", `Announcement ${req.params.id}`);
  res.json({ message: "Announcement deleted." });
}));

router.get("/audit", asyncRoute(async (req, res) => {
  const { limit, offset } = pageParams(req, 50, 200);
  const rows = await query(
    "SELECT id, actor_email, action, details, created_at FROM cbt_audit_logs ORDER BY id DESC LIMIT $1 OFFSET $2",
    [limit, offset]
  );
  res.json({ activity: rows.rows });
}));

router.get("/reports/performance", asyncRoute(async (_req, res) => {
  const bySubject = await query(
    `SELECT s.name AS subject, COUNT(a.id) AS attempts,
            AVG(CASE WHEN a.total > 0 THEN (CAST(a.score AS REAL)/a.total)*100 END) AS average
     FROM cbt_attempts a JOIN cbt_subjects s ON s.id=a.subject_id
     WHERE a.status <> 'in_progress' GROUP BY s.name ORDER BY attempts DESC`
  );
  const topStudents = await query(
    `SELECT u.name, u.email, COUNT(a.id) AS attempts,
            AVG(CASE WHEN a.total > 0 THEN (CAST(a.score AS REAL)/a.total)*100 END) AS average
     FROM cbt_attempts a JOIN cbt_users u ON u.id=a.user_id
     WHERE a.status <> 'in_progress' GROUP BY u.id, u.name, u.email
     HAVING COUNT(a.id) > 0 ORDER BY average DESC LIMIT 10`
  ).catch(async () => query(
    `SELECT u.name, u.email, COUNT(a.id) AS attempts,
            AVG(CASE WHEN a.total > 0 THEN (a.score::numeric/a.total)*100 END) AS average
     FROM cbt_attempts a JOIN cbt_users u ON u.id=a.user_id
     WHERE a.status <> 'in_progress' GROUP BY u.id, u.name, u.email
     HAVING COUNT(a.id) > 0 ORDER BY average DESC LIMIT 10`
  ));
  res.json({
    subjects: bySubject.rows.map(r => ({ ...r, average: r.average === null ? null : Math.round(Number(r.average)) })),
    top_students: topStudents.rows.map(r => ({ ...r, average: r.average === null ? null : Math.round(Number(r.average)) }))
  });
}));

/** Downloadable JSON snapshot of platform records (portable backup). */
router.get("/backup", asyncRoute(async (req, res) => {
  const tables = ["cbt_users", "cbt_subjects", "cbt_topics", "cbt_questions", "cbt_exams",
    "cbt_exam_questions", "cbt_attempts", "cbt_theory_marks", "cbt_announcements"];
  const snapshot = { created_at: new Date().toISOString(), tables: {} };
  for (const table of tables) {
    const rows = await query(`SELECT * FROM ${table} LIMIT 20000`);
    snapshot.tables[table] = table === "cbt_users"
      ? rows.rows.map(({ password_hash, ...rest }) => rest)
      : rows.rows;
  }
  await audit(req, "backup_export", `${tables.length} tables`);
  res.setHeader("Content-Disposition",
    `attachment; filename="utme-advantage-backup-${new Date().toISOString().slice(0, 10)}.json"`);
  res.json(snapshot);
}));

/* ---------------------- videos, settings, payments, analytics ---------------------- */

const crypto = require("crypto");

let extrasReady = null;
function ensureExtras() {
  if (!extrasReady) {
    extrasReady = (async () => {
      await query(`CREATE TABLE IF NOT EXISTS cbt_videos (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT DEFAULT '', subject_id INTEGER,
        topic TEXT DEFAULT '', playlist TEXT DEFAULT '', url TEXT NOT NULL, platform TEXT DEFAULT '',
        status TEXT DEFAULT 'draft', created_by INTEGER, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);
      await query(`CREATE TABLE IF NOT EXISTS cbt_subscriptions (
        id TEXT PRIMARY KEY, student_id INTEGER, plan TEXT DEFAULT 'standard', status TEXT DEFAULT 'pending',
        reference TEXT DEFAULT '', amount INTEGER DEFAULT 0, starts_at TIMESTAMP, expires_at TIMESTAMP,
        verified INTEGER DEFAULT 0, note TEXT DEFAULT '', created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);
    })().catch((error) => { extrasReady = null; throw error; });
  }
  return extrasReady;
}

router.get("/videos", asyncRoute(async (_req, res) => {
  await ensureExtras();
  const rows = await query(
    `SELECT v.*, s.name AS subject FROM cbt_videos v
     LEFT JOIN cbt_subjects s ON s.id = v.subject_id ORDER BY v.created_at DESC`
  );
  res.json({ videos: rows.rows });
}));

router.post("/videos", asyncRoute(async (req, res) => {
  await ensureExtras();
  const title = text(req.body && req.body.title, 200);
  const url = text(req.body && req.body.url, 800);
  if (!title) return res.status(400).json({ error: "A video title is required." });
  if (!/^https?:\/\//i.test(url)) return res.status(400).json({ error: "Enter a full video link starting with http(s)://." });
  const id = crypto.randomUUID();
  await query(
    `INSERT INTO cbt_videos(id, title, description, subject_id, topic, playlist, url, platform, status, created_by)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [id, title, text(req.body.description, 1000), req.body.subject_id ? int(req.body.subject_id, 1, 1e9) : null,
      text(req.body.topic, 160), text(req.body.playlist, 160), url,
      text(req.body.platform, 60) || (/youtu/i.test(url) ? "YouTube" : "Web"),
      req.body.status === "published" ? "published" : "draft", req.user ? req.user.id : null]
  );
  await audit(req, "video_created", title);
  res.status(201).json({ message: "Video saved.", id: id });
}));

router.patch("/videos/:id", asyncRoute(async (req, res) => {
  await ensureExtras();
  const existing = await one("SELECT * FROM cbt_videos WHERE id=$1", [req.params.id]);
  if (!existing) return res.status(404).json({ error: "Video not found." });
  const body = req.body || {};
  await query(
    `UPDATE cbt_videos SET title=$1, description=$2, subject_id=$3, topic=$4, playlist=$5, url=$6, status=$7 WHERE id=$8`,
    [body.title !== undefined ? text(body.title, 200) : existing.title,
      body.description !== undefined ? text(body.description, 1000) : existing.description,
      body.subject_id !== undefined ? (body.subject_id ? int(body.subject_id, 1, 1e9) : null) : existing.subject_id,
      body.topic !== undefined ? text(body.topic, 160) : existing.topic,
      body.playlist !== undefined ? text(body.playlist, 160) : existing.playlist,
      body.url !== undefined ? text(body.url, 800) : existing.url,
      body.status !== undefined ? (body.status === "published" ? "published" : "draft") : existing.status,
      req.params.id]
  );
  await audit(req, "video_updated", existing.title);
  res.json({ message: "Video updated." });
}));

router.delete("/videos/:id", asyncRoute(async (req, res) => {
  await ensureExtras();
  await query("DELETE FROM cbt_videos WHERE id=$1", [req.params.id]);
  await audit(req, "video_deleted", req.params.id);
  res.json({ message: "Video deleted." });
}));

const SETTING_DEFAULTS = {
  app_name: "The UTME Advantage",
  registration_open: "1",
  default_exam_minutes: "40",
  default_question_count: "40",
  pass_mark: "50",
  announcements_enabled: "1",
  practice_enabled: "1",
  tutor_enabled: "1",
  support_email: ""
};

router.get("/settings", asyncRoute(async (_req, res) => {
  const rows = await query("SELECT key, value FROM cbt_settings WHERE key LIKE 'app:%'");
  const stored = {};
  rows.rows.forEach((row) => { stored[String(row.key).replace(/^app:/, "")] = String(row.value); });
  const aiConfigured = Boolean(
    process.env.OPENAI_API_KEY || process.env.OPENROUTER_API_KEY || process.env.GROQ_API_KEY ||
    process.env.GEMINI_API_KEY || process.env.AI_BASE_URL
  );
  res.json({ settings: Object.assign({}, SETTING_DEFAULTS, stored), ai_configured: aiConfigured });
}));

router.patch("/settings", asyncRoute(async (req, res) => {
  const body = req.body || {};
  const keys = Object.keys(SETTING_DEFAULTS);
  for (const key of keys) {
    if (body[key] === undefined) continue;
    const value = text(body[key], 300);
    const existing = await one("SELECT key FROM cbt_settings WHERE key=$1", ["app:" + key]);
    if (existing) await query("UPDATE cbt_settings SET value=$1 WHERE key=$2", [value, "app:" + key]);
    else await query("INSERT INTO cbt_settings(key, value) VALUES($1,$2)", ["app:" + key, value]);
  }
  await audit(req, "settings_changed", Object.keys(body).join(", ").slice(0, 200));
  res.json({ message: "Settings saved." });
}));

router.get("/payments", asyncRoute(async (_req, res) => {
  await ensureExtras();
  const rows = await query(
    `SELECT p.*, u.name AS student, u.email AS email FROM cbt_subscriptions p
     LEFT JOIN cbt_users u ON u.id = p.student_id ORDER BY p.created_at DESC LIMIT 200`
  );
  res.json({ payments: rows.rows });
}));

router.post("/payments", asyncRoute(async (req, res) => {
  await ensureExtras();
  const body = req.body || {};
  const studentId = int(body.student_id, 1, 1e9);
  const student = await one("SELECT id FROM cbt_users WHERE id=$1", [studentId]);
  if (!student) return res.status(404).json({ error: "Student not found." });
  const reference = text(body.reference, 120);
  if (reference.length < 4) return res.status(400).json({ error: "Enter the payment reference from your provider." });
  await query(
    `INSERT INTO cbt_subscriptions(id, student_id, plan, status, reference, amount, starts_at, expires_at, verified, note)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [crypto.randomUUID(), studentId, text(body.plan, 60) || "standard",
      body.verified ? "active" : "pending", reference, int(body.amount, 0, 0, 100000000),
      body.starts_at || null, body.expires_at || null, body.verified ? 1 : 0, text(body.note, 300)]
  );
  await audit(req, "payment_recorded", reference);
  res.status(201).json({ message: "Subscription recorded." });
}));

router.patch("/payments/:id", asyncRoute(async (req, res) => {
  await ensureExtras();
  const status = req.body && req.body.status === "active" ? "active" : "pending";
  await query("UPDATE cbt_subscriptions SET status=$1, verified=$2 WHERE id=$3",
    [status, status === "active" ? 1 : 0, req.params.id]);
  await audit(req, "payment_updated", req.params.id + " → " + status);
  res.json({ message: "Subscription updated." });
}));

router.get("/analytics", asyncRoute(async (_req, res) => {
  const [users, attempts, exams, subjects, questions] = await Promise.all([
    query("SELECT id, role, status, created_at FROM cbt_users"),
    query("SELECT * FROM cbt_attempts"),
    query("SELECT id, title, subject_id, published FROM cbt_exams"),
    query("SELECT id, name FROM cbt_subjects"),
    query("SELECT id, subject_id, difficulty, published FROM cbt_questions")
  ]);

  const students = users.rows.filter((u) => u.role !== "admin");
  const now = Date.now();
  const weeks = [];
  for (let i = 7; i >= 0; i--) {
    const end = now - i * 7 * 86400000;
    const start = end - 7 * 86400000;
    const label = new Date(end).toLocaleDateString("en-NG", { day: "2-digit", month: "short" });
    weeks.push({
      label: label,
      registrations: students.filter((u) => {
        const t = toMillis(u.created_at);
        return t >= start && t < end;
      }).length
    });
  }

  const submitted = attempts.rows.filter((a) => String(a.status || "").toLowerCase() !== "in_progress");
  const subjectName = {};
  subjects.rows.forEach((s) => { subjectName[s.id] = s.name; });
  const examSubject = {};
  exams.rows.forEach((e) => { examSubject[e.id] = subjectName[e.subject_id] || "Other"; });

  const bySubject = {};
  submitted.forEach((a) => {
    const key = examSubject[a.exam_id] || subjectName[a.subject_id] || "Other";
    const total = Number(a.total || 0);
    if (!total) return;
    bySubject[key] = bySubject[key] || { subject: key, attempts: 0, sum: 0 };
    bySubject[key].attempts += 1;
    bySubject[key].sum += (Number(a.score || 0) / total) * 100;
  });
  const subjectPerformance = Object.keys(bySubject).map((key) => ({
    subject: key,
    attempts: bySubject[key].attempts,
    average: Math.round(bySubject[key].sum / bySubject[key].attempts)
  })).sort((a, b) => b.average - a.average);

  const buckets = [{ label: "0–39%", count: 0 }, { label: "40–49%", count: 0 },
    { label: "50–59%", count: 0 }, { label: "60–69%", count: 0 }, { label: "70%+", count: 0 }];
  submitted.forEach((a) => {
    const total = Number(a.total || 0);
    if (!total) return;
    const pct = (Number(a.score || 0) / total) * 100;
    const index = pct < 40 ? 0 : pct < 50 ? 1 : pct < 60 ? 2 : pct < 70 ? 3 : 4;
    buckets[index].count += 1;
  });

  const participation = exams.rows.slice(0, 8).map((e) => ({
    title: e.title,
    attempts: attempts.rows.filter((a) => String(a.exam_id) === String(e.id)).length
  }));

  const difficulty = { easy: 0, medium: 0, hard: 0 };
  questions.rows.forEach((q) => {
    const key = ["easy", "medium", "hard"].includes(String(q.difficulty)) ? String(q.difficulty) : "medium";
    difficulty[key] += 1;
  });

  res.json({
    registrations: weeks,
    subject_performance: subjectPerformance,
    score_distribution: buckets,
    participation: participation,
    difficulty: difficulty,
    totals: {
      students: students.length,
      active: students.filter((u) => u.status !== "suspended").length,
      attempts: submitted.length,
      questions: questions.rows.length,
      published_questions: questions.rows.filter((q) => q.published).length,
      exams: exams.rows.length,
      published_exams: exams.rows.filter((e) => e.published).length
    }
  });
}));

router.get("/ai/knowledge", asyncRoute(async (_req, res) => {
  const rows = await query(
    `SELECT p.id, p.title, p.subject_id, p.topic, p.category, p.status, p.pages, p.created_at,
            s.name AS subject,
            (SELECT COUNT(*) FROM cbt_pdf_chunks c WHERE c.pdf_id = p.id) AS chunks
     FROM cbt_pdfs p LEFT JOIN cbt_subjects s ON s.id = p.subject_id
     ORDER BY p.created_at DESC`
  );
  const aiConfigured = Boolean(
    process.env.OPENAI_API_KEY || process.env.OPENROUTER_API_KEY || process.env.GROQ_API_KEY ||
    process.env.GEMINI_API_KEY || process.env.AI_BASE_URL
  );
  res.json({ documents: rows.rows, ai_configured: aiConfigured });
}));

module.exports = { router, toMillis };
