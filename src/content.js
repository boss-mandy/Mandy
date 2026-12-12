"use strict";
const express = require("express");
const { asyncRoute, int, text, publicQuestion, pageParams } = require("./util");
const { query, one, tx, json } = require("./db");

const router = express.Router();

function toMillis(value) {
  if (!value) return null;
  if (value instanceof Date) return value.getTime();
  const raw = String(value);
  const iso = /Z$|[+-]\d\d:?\d\d$/.test(raw) ? raw : raw.replace(" ", "T") + "Z";
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : Date.parse(raw);
}

const nowIso = () => new Date().toISOString();

/** Objective marking happens only here, on the server. */
async function scoreAttempt(client, attempt, expired) {
  const questions = json(attempt.questions, []);
  const answers = json(attempt.answers, {});
  const theory = json(attempt.theory_answers, {});
  let score = 0;
  let total = 0;

  for (const q of questions) {
    const marks = Number(q.marks || 1);
    total += marks;
    if ((q.question_type || "objective") === "theory") continue;
    const given = answers[String(q.id)];
    if (given !== undefined && given !== null && given !== "" &&
        String(given).trim().toUpperCase() === String(q.correct_answer).trim().toUpperCase()) {
      score += marks;
    }
  }

  const marked = await client.query(
    "SELECT COALESCE(SUM(marks),0) AS awarded FROM cbt_theory_marks WHERE attempt_id=$1",
    [attempt.id]
  );
  score += Number((marked.rows[0] || {}).awarded || 0);

  const status = expired ? "expired" : "submitted";
  await client.query(
    `UPDATE cbt_attempts
     SET score=$1, total=$2, submitted_at=$3, status=$4
     WHERE id=$5 AND status='in_progress'`,
    [score, total, nowIso(), status, attempt.id]
  );
  void theory;
  return { id: attempt.id, score, total, status, submitted_at: nowIso() };
}

async function attemptQuestions(client, subjectId, examType, count, filters = {}) {
  const params = [subjectId, examType];
  let sql = `SELECT id, subject_id, question, options, correct_answer, explanation,
                    exam_type, topic, difficulty, image_url, question_type, marks
             FROM cbt_questions
             WHERE subject_id=$1 AND exam_type=$2 AND published=TRUE
               AND COALESCE(question_type,'objective')='objective'`;
  if (filters.topic) {
    params.push(filters.topic);
    sql += ` AND topic=$${params.length}`;
  }
  if (filters.difficulty) {
    params.push(filters.difficulty);
    sql += ` AND difficulty=$${params.length}`;
  }
  params.push(count);
  sql += ` ORDER BY RANDOM() LIMIT $${params.length}`;
  const result = client ? await client.query(sql, params) : await query(sql, params);
  return result.rows;
}

async function createAttempt({ userId, subjectId, examType, questions, durationMinutes, examId }) {
  const endsAt = new Date(Date.now() + durationMinutes * 60000).toISOString();
  const result = await query(
    `INSERT INTO cbt_attempts
       (user_id, subject_id, exam_type, questions, answers, started_at, ends_at, status, exam_id, flagged, theory_answers)
     VALUES($1,$2,$3,$4,'{}',$5,$6,'in_progress',$7,'[]','{}')
     RETURNING id`,
    [userId, subjectId, examType, JSON.stringify(questions), nowIso(), endsAt, examId || null]
  );
  const id = result.rows && result.rows[0] ? result.rows[0].id : null;
  const row = id ? await one("SELECT * FROM cbt_attempts WHERE id=$1", [id]) : null;
  return row;
}

/* ---------------- student dashboard ---------------- */

router.get("/dashboard", asyncRoute(async (req, res) => {
  const userId = req.user.id;
  const [attempts, questions, pdfs, announcements, exams, subjects] = await Promise.all([
    query(
      `SELECT a.id, a.score, a.total, a.status, a.submitted_at, s.name AS subject
       FROM cbt_attempts a JOIN cbt_subjects s ON s.id=a.subject_id
       WHERE a.user_id=$1 AND a.status <> 'in_progress'
       ORDER BY a.submitted_at DESC NULLS LAST LIMIT 5`,
      [userId]
    ),
    one("SELECT COUNT(*) AS c FROM cbt_questions WHERE published=TRUE"),
    one("SELECT COUNT(*) AS c FROM cbt_pdfs WHERE status='published'"),
    query("SELECT id, title, body, created_at FROM cbt_announcements WHERE published=TRUE ORDER BY created_at DESC LIMIT 5"),
    query(
      `SELECT e.id, e.title, e.duration_minutes, e.scheduled_at, s.name AS subject
       FROM cbt_exams e JOIN cbt_subjects s ON s.id=e.subject_id
       WHERE e.published=TRUE ORDER BY e.created_at DESC LIMIT 5`
    ),
    query("SELECT COUNT(DISTINCT subject_id) AS c FROM cbt_questions WHERE published=TRUE")
  ]);

  const scored = attempts.rows.filter(r => Number(r.total) > 0);
  const average = scored.length
    ? Math.round(scored.reduce((sum, r) => sum + (Number(r.score) / Number(r.total)) * 100, 0) / scored.length)
    : null;

  res.json({
    stats: {
      exams_taken: attempts.rowCount,
      average_percent: average,
      questions_available: Number(questions.c || 0),
      subjects_available: Number((subjects.rows && subjects.rows[0] && subjects.rows[0].c) || 0),
      documents: Number(pdfs.c || 0)
    },
    recent_results: attempts.rows,
    announcements: announcements.rows,
    upcoming_exams: exams.rows
  });
}));

/* ---------------- subjects and topics ---------------- */

router.get("/subjects", asyncRoute(async (req, res) => {
  const result = await query(
    `SELECT s.*,
            (SELECT COUNT(*) FROM cbt_questions q WHERE q.subject_id=s.id AND q.published=TRUE) AS question_count
     FROM cbt_subjects s ORDER BY s.name`
  );
  res.json({ subjects: result.rows.map(r => ({ ...r, question_count: Number(r.question_count || 0) })) });
}));

router.get("/topics", asyncRoute(async (req, res) => {
  const subjectId = int(req.query.subject_id, 0, 0, 1e12);
  const result = subjectId
    ? await query(
        `SELECT topic AS name, COUNT(*) AS question_count FROM cbt_questions
         WHERE subject_id=$1 AND published=TRUE GROUP BY topic ORDER BY topic`,
        [subjectId]
      )
    : await query(
        `SELECT topic AS name, subject_id, COUNT(*) AS question_count FROM cbt_questions
         WHERE published=TRUE GROUP BY topic, subject_id ORDER BY topic`
      );
  res.json({ topics: result.rows.map(r => ({ ...r, question_count: Number(r.question_count || 0) })) });
}));

router.get("/subjects/:id/questions", asyncRoute(async (req, res) => {
  const examType = String(req.query.exam_type || "JAMB").toUpperCase();
  const limit = int(req.query.limit, 20, 1, 100);
  const subject = await one("SELECT id, name FROM cbt_subjects WHERE id=$1", [req.params.id]);
  if (!subject) return res.status(404).json({ error: "Subject not found." });
  const questions = await attemptQuestions(null, req.params.id, examType, limit, {
    topic: text(req.query.topic, 160) || null,
    difficulty: text(req.query.difficulty, 20) || null
  });
  res.json({ subject, questions: questions.map(publicQuestion) });
}));

/* ---------------- practice (untimed / timed) ---------------- */

router.post("/practice/start", asyncRoute(async (req, res) => {
  const subjectId = int(req.body && req.body.subject_id, 0, 0, 1e12);
  const examType = String((req.body && req.body.exam_type) || "JAMB").toUpperCase();
  const count = int(req.body && req.body.count, 20, 1, 100);
  const duration = int(req.body && req.body.duration_minutes, 45, 1, 180);
  const topic = text(req.body && req.body.topic, 160) || null;
  const difficulty = text(req.body && req.body.difficulty, 20) || null;

  if (!subjectId) return res.status(400).json({ error: "Select a subject." });
  if (!["WAEC", "JAMB"].includes(examType)) {
    return res.status(400).json({ error: "exam_type must be WAEC or JAMB." });
  }
  const subject = await one("SELECT id, name FROM cbt_subjects WHERE id=$1", [subjectId]);
  if (!subject) return res.status(404).json({ error: "Subject not found." });

  const questions = await attemptQuestions(null, subjectId, examType, count, { topic, difficulty });
  if (!questions.length) {
    return res.status(400).json({
      error: "No published questions match that selection yet. Try another subject or topic."
    });
  }

  const attempt = await createAttempt({
    userId: req.user.id, subjectId, examType, questions, durationMinutes: duration, examId: null
  });

  res.status(201).json({
    attempt: {
      id: attempt.id, started_at: attempt.started_at, ends_at: attempt.ends_at,
      status: attempt.status, exam_id: null
    },
    subject,
    duration_minutes: duration,
    questions: questions.map(publicQuestion)
  });
}));

/* ---------------- exam records ---------------- */

router.get("/exams", asyncRoute(async (req, res) => {
  const result = await query(
    `SELECT e.*, s.name AS subject,
            (SELECT COUNT(*) FROM cbt_exam_questions eq WHERE eq.exam_id=e.id) AS fixed_questions
     FROM cbt_exams e JOIN cbt_subjects s ON s.id=e.subject_id
     WHERE e.published=TRUE ORDER BY e.created_at DESC`
  );
  const attempts = await query(
    `SELECT id, exam_id, status, score, total, submitted_at FROM cbt_attempts
     WHERE user_id=$1 AND exam_id IS NOT NULL ORDER BY started_at DESC`,
    [req.user.id]
  );
  const mine = new Map();
  for (const row of attempts.rows) {
    if (!mine.has(String(row.exam_id))) mine.set(String(row.exam_id), row);
  }
  res.json({
    exams: result.rows.map(row => ({
      id: row.id, title: row.title, subject: row.subject, subject_id: row.subject_id,
      exam_type: row.exam_type, duration_minutes: Number(row.duration_minutes),
      instructions: row.instructions || "", scheduled_at: row.scheduled_at,
      question_count: Number(row.fixed_questions) > 0 ? Number(row.fixed_questions) : Number(row.question_count),
      pass_mark: Number(row.pass_mark), results_released: Boolean(row.results_released),
      my_attempt: mine.get(String(row.id)) || null
    }))
  });
}));

router.get("/exams/:id", asyncRoute(async (req, res) => {
  const exam = await one(
    `SELECT e.*, s.name AS subject FROM cbt_exams e JOIN cbt_subjects s ON s.id=e.subject_id
     WHERE e.id=$1 AND e.published=TRUE`,
    [req.params.id]
  );
  if (!exam) return res.status(404).json({ error: "Examination not found." });
  res.json({
    exam: {
      id: exam.id, title: exam.title, subject: exam.subject, exam_type: exam.exam_type,
      duration_minutes: Number(exam.duration_minutes), instructions: exam.instructions || "",
      scheduled_at: exam.scheduled_at, question_count: Number(exam.question_count),
      pass_mark: Number(exam.pass_mark), results_released: Boolean(exam.results_released)
    }
  });
}));

router.post("/exams/:id/start", asyncRoute(async (req, res) => {
  const exam = await one(
    "SELECT * FROM cbt_exams WHERE id=$1 AND published=TRUE",
    [req.params.id]
  );
  if (!exam) return res.status(404).json({ error: "Examination not found." });
  if (exam.scheduled_at && toMillis(exam.scheduled_at) > Date.now()) {
    return res.status(409).json({ error: "This examination has not started yet." });
  }

  const existing = await one(
    `SELECT * FROM cbt_attempts WHERE user_id=$1 AND exam_id=$2 AND status='in_progress'
     ORDER BY started_at DESC`,
    [req.user.id, exam.id]
  );
  if (existing) {
    return res.json({
      resumed: true,
      attempt: {
        id: existing.id, started_at: existing.started_at, ends_at: existing.ends_at,
        status: existing.status, exam_id: exam.id
      },
      answers: json(existing.answers, {}),
      flagged: json(existing.flagged, []),
      questions: json(existing.questions, []).map(publicQuestion),
      duration_minutes: Number(exam.duration_minutes)
    });
  }

  const fixed = await query(
    `SELECT q.id, q.subject_id, q.question, q.options, q.correct_answer, q.explanation,
            q.exam_type, q.topic, q.difficulty, q.image_url, q.question_type, q.marks
     FROM cbt_exam_questions eq JOIN cbt_questions q ON q.id=eq.question_id
     WHERE eq.exam_id=$1 ORDER BY eq.position`,
    [exam.id]
  );
  const questions = fixed.rowCount
    ? fixed.rows
    : await attemptQuestions(null, exam.subject_id, exam.exam_type, Number(exam.question_count));

  if (!questions.length) {
    return res.status(400).json({ error: "This examination has no published questions yet." });
  }

  const attempt = await createAttempt({
    userId: req.user.id,
    subjectId: exam.subject_id,
    examType: exam.exam_type,
    questions,
    durationMinutes: Number(exam.duration_minutes),
    examId: exam.id
  });

  res.status(201).json({
    attempt: {
      id: attempt.id, started_at: attempt.started_at, ends_at: attempt.ends_at,
      status: attempt.status, exam_id: exam.id
    },
    answers: {},
    flagged: [],
    questions: questions.map(publicQuestion),
    duration_minutes: Number(exam.duration_minutes)
  });
}));

/* ---------------- legacy subject-based timed exam ---------------- */

router.post("/exams/start", asyncRoute(async (req, res) => {
  const subjectId = int(req.body && req.body.subject_id, 0, 0, 1e12);
  const examType = String((req.body && req.body.exam_type) || "").toUpperCase();
  const count = int(req.body && req.body.count, 40, 1, 100);
  const duration = int(req.body && req.body.duration_minutes, 60, 1, 180);
  if (!subjectId || !["WAEC", "JAMB"].includes(examType)) {
    return res.status(400).json({ error: "Select a valid subject and exam type." });
  }
  const subject = await one("SELECT id, name FROM cbt_subjects WHERE id=$1", [subjectId]);
  if (!subject) return res.status(404).json({ error: "Subject not found." });

  const questions = await attemptQuestions(null, subjectId, examType, count);
  if (!questions.length) {
    return res.status(400).json({ error: "No published questions are available for this subject yet." });
  }
  const attempt = await createAttempt({
    userId: req.user.id, subjectId, examType, questions, durationMinutes: duration, examId: null
  });
  res.status(201).json({
    attempt: { id: attempt.id, started_at: attempt.started_at, ends_at: attempt.ends_at, status: attempt.status },
    subject,
    questions: questions.map(publicQuestion),
    duration_minutes: duration
  });
}));

/* ---------------- answers, flags, submit ---------------- */

async function loadOwnAttempt(req, res) {
  const attempt = await one(
    "SELECT * FROM cbt_attempts WHERE id=$1 AND user_id=$2",
    [req.params.id, req.user.id]
  );
  if (!attempt) {
    res.status(404).json({ error: "Exam attempt not found." });
    return null;
  }
  return attempt;
}

const saveAnswers = asyncRoute(async (req, res) => {
  const attempt = await loadOwnAttempt(req, res);
  if (!attempt) return;
  if (attempt.status !== "in_progress") {
    return res.status(409).json({ error: "This examination has already been submitted." });
  }

  const answers = (req.body && req.body.answers) || {};
  const theory = (req.body && req.body.theory_answers) || {};
  if (typeof answers !== "object" || Array.isArray(answers)) {
    return res.status(400).json({ error: "Send an answers object." });
  }

  const questions = json(attempt.questions, []);
  const allowed = new Map(questions.map(q => [String(q.id), q]));

  if (toMillis(attempt.ends_at) <= Date.now()) {
    const finished = await tx(async client => {
      const locked = await client.query("SELECT * FROM cbt_attempts WHERE id=$1", [attempt.id]);
      return scoreAttempt(client, locked.rows[0], true);
    });
    return res.status(410).json({ error: "Time is up. Your examination has been submitted.", result: finished });
  }

  const merged = { ...json(attempt.answers, {}) };
  for (const [id, value] of Object.entries(answers)) {
    const question = allowed.get(String(id));
    if (!question) continue;
    const stringValue = String(value === null || value === undefined ? "" : value);
    if (stringValue.length > 4000) {
      return res.status(400).json({ error: "One or more answers are too long." });
    }
    merged[String(id)] = stringValue.slice(0, 4000);
  }

  const mergedTheory = { ...json(attempt.theory_answers, {}) };
  for (const [id, value] of Object.entries(theory)) {
    if (!allowed.has(String(id))) continue;
    mergedTheory[String(id)] = String(value || "").slice(0, 4000);
  }

  await query(
    `UPDATE cbt_attempts SET answers=$1, theory_answers=$2 WHERE id=$3 AND status='in_progress'`,
    [JSON.stringify(merged), JSON.stringify(mergedTheory), attempt.id]
  );
  res.json({ message: "Progress saved.", saved_at: nowIso(), answered: Object.keys(merged).length });
});

router.put("/attempts/:id/answers", saveAnswers);
router.put("/exams/:id/answers", saveAnswers);

router.put("/attempts/:id/flags", asyncRoute(async (req, res) => {
  const attempt = await loadOwnAttempt(req, res);
  if (!attempt) return;
  if (attempt.status !== "in_progress") return res.status(409).json({ error: "Examination already submitted." });
  const flagged = Array.isArray(req.body && req.body.flagged) ? req.body.flagged.slice(0, 200) : [];
  const ids = new Set(json(attempt.questions, []).map(q => String(q.id)));
  const clean = flagged.map(f => String(f)).filter(f => ids.has(f));
  await query("UPDATE cbt_attempts SET flagged=$1 WHERE id=$2", [JSON.stringify(clean), attempt.id]);
  res.json({ message: "Flags saved.", flagged: clean });
}));

const submitAttempt = asyncRoute(async (req, res) => {
  const attempt = await loadOwnAttempt(req, res);
  if (!attempt) return;
  if (attempt.status !== "in_progress") {
    return res.status(409).json({ error: "This examination has already been submitted." });
  }

  const incoming = (req.body && req.body.answers) || null;
  const finished = await tx(async client => {
    const locked = await client.query("SELECT * FROM cbt_attempts WHERE id=$1", [attempt.id]);
    const row = locked.rows[0];
    if (incoming && typeof incoming === "object" && !Array.isArray(incoming)) {
      const allowed = new Map(json(row.questions, []).map(q => [String(q.id), q]));
      const merged = { ...json(row.answers, {}) };
      for (const [id, value] of Object.entries(incoming)) {
        if (allowed.has(String(id))) merged[String(id)] = String(value === null || value === undefined ? "" : value).slice(0, 4000);
      }
      row.answers = merged;
      await client.query("UPDATE cbt_attempts SET answers=$1 WHERE id=$2", [JSON.stringify(merged), row.id]);
    }
    const expired = toMillis(row.ends_at) <= Date.now();
    return scoreAttempt(client, row, expired);
  });

  res.json({
    message: "Examination submitted. Your script has been marked.",
    result: finished
  });
});

router.post("/attempts/:id/submit", submitAttempt);
router.post("/exams/:id/submit", submitAttempt);

router.get("/attempts/:id", asyncRoute(async (req, res) => {
  const attempt = await loadOwnAttempt(req, res);
  if (!attempt) return;
  res.json({
    attempt: {
      id: attempt.id, exam_id: attempt.exam_id, subject_id: attempt.subject_id,
      exam_type: attempt.exam_type, started_at: attempt.started_at, ends_at: attempt.ends_at,
      status: attempt.status, score: attempt.score, total: attempt.total
    },
    answers: json(attempt.answers, {}),
    theory_answers: json(attempt.theory_answers, {}),
    flagged: json(attempt.flagged, []),
    questions: json(attempt.questions, []).map(publicQuestion)
  });
}));

/* ---------------- results ---------------- */

async function releasedMap(rows) {
  const examIds = [...new Set(rows.map(r => r.exam_id).filter(Boolean))];
  if (!examIds.length) return new Map();
  const result = await query(
    `SELECT id, results_released FROM cbt_exams WHERE id IN (${examIds.map((_v, i) => `$${i + 1}`).join(",")})`,
    examIds
  );
  return new Map(result.rows.map(r => [String(r.id), Boolean(r.results_released)]));
}

router.get("/results", asyncRoute(async (req, res) => {
  const { limit, offset } = pageParams(req, 30, 100);
  const result = await query(
    `SELECT a.id, a.exam_id, a.exam_type, a.score, a.total, a.status, a.started_at, a.submitted_at,
            s.name AS subject
     FROM cbt_attempts a JOIN cbt_subjects s ON s.id=a.subject_id
     WHERE a.user_id=$1 AND a.status <> 'in_progress'
     ORDER BY a.submitted_at DESC NULLS LAST LIMIT $2 OFFSET $3`,
    [req.user.id, limit, offset]
  );
  const released = await releasedMap(result.rows);
  res.json({
    results: result.rows.map(row => {
      const isReleased = row.exam_id ? Boolean(released.get(String(row.exam_id))) : true;
      return {
        ...row,
        score: isReleased ? row.score : null,
        total: isReleased ? row.total : null,
        released: isReleased
      };
    })
  });
}));

router.get("/results/:id", asyncRoute(async (req, res) => {
  const attempt = await one(
    `SELECT a.*, s.name AS subject FROM cbt_attempts a JOIN cbt_subjects s ON s.id=a.subject_id
     WHERE a.id=$1 AND a.user_id=$2 AND a.status <> 'in_progress'`,
    [req.params.id, req.user.id]
  );
  if (!attempt) return res.status(404).json({ error: "Result not found." });

  let released = true;
  if (attempt.exam_id) {
    const exam = await one("SELECT results_released, title FROM cbt_exams WHERE id=$1", [attempt.exam_id]);
    released = Boolean(exam && exam.results_released);
  }
  if (!released) {
    return res.status(403).json({
      error: "This result has not been released yet. Your score will appear once the administrator publishes it.",
      score: attempt.score, total: attempt.total, released: false
    });
  }

  const answers = json(attempt.answers, {});
  const theory = json(attempt.theory_answers, {});
  const marks = await query(
    "SELECT question_id, marks, max_marks, comment FROM cbt_theory_marks WHERE attempt_id=$1",
    [attempt.id]
  );
  const markMap = new Map(marks.rows.map(r => [String(r.question_id), r]));

  const review = json(attempt.questions, []).map(q => {
    const given = answers[String(q.id)];
    const isTheory = (q.question_type || "objective") === "theory";
    return {
      ...publicQuestion(q),
      correct_answer: q.correct_answer,
      explanation: q.explanation || "",
      selected_answer: given === undefined ? null : given,
      theory_answer: theory[String(q.id)] || "",
      theory_marks: markMap.get(String(q.id)) ? Number(markMap.get(String(q.id)).marks) : null,
      theory_comment: markMap.get(String(q.id)) ? markMap.get(String(q.id)).comment : "",
      is_correct: isTheory
        ? null
        : String(given || "").trim().toUpperCase() === String(q.correct_answer).trim().toUpperCase()
    };
  });

  res.json({
    result: {
      id: attempt.id, subject: attempt.subject, exam_id: attempt.exam_id,
      exam_type: attempt.exam_type, score: attempt.score, total: attempt.total,
      status: attempt.status, submitted_at: attempt.submitted_at,
      percent: Number(attempt.total) > 0
        ? Math.round((Number(attempt.score) / Number(attempt.total)) * 100)
        : 0,
      review
    }
  });
}));

module.exports = { router, scoreAttempt, toMillis, nowIso };
