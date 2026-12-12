"use strict";
/* End-to-end smoke test for THE UTME ADVANTAGE.
   Boots the real server against a throwaway SQLite database and exercises the
   complete student + administrator workflow through the HTTP API. */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const PORT = Number(process.env.SMOKE_PORT || 3199);
const BASE = `http://127.0.0.1:${PORT}`;
const DB_PATH = path.join(os.tmpdir(), `utme-smoke-${Date.now()}.db`);
const ADMIN_EMAIL = "admin@smoke.test";
const ADMIN_PASSWORD = "AdminSmoke123!";
const STUDENT = { name: "Smoke Student", email: `student${Date.now()}@smoke.test`, password: "StudentSmoke123!" };

const results = [];
function check(name, condition, detail) {
  results.push({ name, ok: Boolean(condition), detail });
  if (!condition) throw new Error(`FAILED: ${name}${detail ? ` — ${detail}` : ""}`);
}

async function request(pathname, options = {}) {
  const res = await fetch(BASE + pathname, {
    method: options.method || "GET",
    headers: Object.assign(
      { "content-type": "application/json" },
      options.token ? { authorization: `Bearer ${options.token}` } : {},
      options.headers || {}
    ),
    body: options.body === undefined ? undefined : JSON.stringify(options.body)
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  return { status: res.status, data };
}

async function waitForServer(child, timeoutMs = 90000) {
  const started = Date.now();
  let lastError = "";
  while (Date.now() - started < timeoutMs) {
    if (child.exitCode !== null) throw new Error(`Server exited early with code ${child.exitCode}. ${lastError}`);
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return await res.json();
      lastError = `health ${res.status}`;
    } catch (error) {
      lastError = error.message;
    }
    await new Promise(r => setTimeout(r, 400));
  }
  throw new Error(`Server did not become ready: ${lastError}`);
}

async function main() {
  const child = spawn(process.execPath, ["server.js"], {
    cwd: path.join(__dirname, ".."),
    env: Object.assign({}, process.env, {
      NODE_ENV: "test",
      PORT: String(PORT),
      SQLITE_PATH: DB_PATH,
      JWT_SECRET: "smoke-test-secret-value-not-for-production",
      ADMIN_EMAIL,
      ADMIN_PASSWORD,
      DATABASE_URL: ""
    }),
    stdio: ["ignore", "pipe", "pipe"]
  });
  let log = "";
  child.stdout.on("data", d => { log += d.toString(); });
  child.stderr.on("data", d => { log += d.toString(); });

  const cleanup = () => {
    try { child.kill("SIGKILL"); } catch {}
    for (const suffix of ["", "-journal", "-wal"]) {
      try { fs.unlinkSync(DB_PATH + suffix); } catch {}
    }
  };

  try {
    const health = await waitForServer(child);
    check("health endpoint reports ok", health.status === "ok", JSON.stringify(health));

    /* ---------------------------- static assets ---------------------------- */
    const page = await fetch(`${BASE}/`);
    const html = await page.text();
    check("student page served", page.ok && /THE UTME ADVANTAGE/i.test(html), `status ${page.status}`);
    check("page loads app bundle", html.includes("/app.js") && html.includes("/offline.js"));
    const adminPage = await fetch(`${BASE}/admin`);
    const adminHtml = await adminPage.text();
    check("admin portal served", adminPage.ok && adminHtml.includes("/admin/admin.js"), `status ${adminPage.status}`);
    const css = await fetch(`${BASE}/styles.css`);
    check("stylesheet served", css.ok && (await css.text()).length > 500);
    /* ------------------------------- auth --------------------------------- */
    const unauthorised = await request("/api/dashboard");
    check("dashboard requires login", unauthorised.status === 401, `status ${unauthorised.status}`);

    const registered = await request("/api/auth/register", { method: "POST", body: STUDENT });
    check("student registration", registered.status < 300 && registered.data.token, JSON.stringify(registered.data).slice(0, 200));
    const studentToken = registered.data.token;

    const login = await request("/api/auth/login", {
      method: "POST", body: { email: STUDENT.email, password: STUDENT.password }
    });
    check("student login", login.status === 200 && login.data.token);
    const token = login.data.token;

    const me = await request("/api/auth/me", { token });
    check("session returns student role", me.data.user && me.data.user.role === "student", JSON.stringify(me.data).slice(0, 200));

    const adminLogin = await request("/api/auth/login", {
      method: "POST", body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD }
    });
    check("seeded administrator login", adminLogin.status === 200 && adminLogin.data.user.role === "admin", JSON.stringify(adminLogin.data).slice(0, 200));
    const adminToken = adminLogin.data.token;

    const forbidden = await request("/api/admin/stats", { token });
    check("student blocked from admin API", forbidden.status === 403 || forbidden.status === 401, `status ${forbidden.status}`);

    /* ------------------------------ content ------------------------------- */
    const subjects = await request("/api/subjects", { token });
    check("subjects listed", subjects.status === 200 && Array.isArray(subjects.data.subjects) && subjects.data.subjects.length >= 6,
      `count ${subjects.data.subjects && subjects.data.subjects.length}`);
    const subjectId = subjects.data.subjects[0].id;
    const subjectName = subjects.data.subjects[0].name;

    const dashboard = await request("/api/dashboard", { token });
    check("dashboard returns real counts", dashboard.status === 200 &&
      Number(dashboard.data.stats.questions_available) > 0 &&
      Number(dashboard.data.stats.subjects_available) > 0,
      JSON.stringify(dashboard.data.stats || {}).slice(0, 240));

    const questions = await request(`/api/subjects/${subjectId}/questions?limit=5`, { token });
    const firstQuestion = (questions.data.questions || [])[0];
    check("question bank serves published questions", questions.status === 200 && Boolean(firstQuestion),
      `status ${questions.status}`);
    check("answer key withheld from students", firstQuestion && firstQuestion.correct_answer === undefined,
      JSON.stringify(Object.keys(firstQuestion || {})));

    /* ---------------------------- practice CBT ---------------------------- */
    const practice = await request("/api/practice/start", {
      method: "POST", token, body: { subject_id: subjectId, exam_type: "JAMB", count: 5, duration_minutes: 20 }
    });
    const practiceAttempt = (practice.data && (practice.data.attempt || practice.data)) || {};
    const practiceId = practiceAttempt.id;
    check("practice attempt created", practice.status < 300 && practiceId, JSON.stringify(practice.data).slice(0, 300));
    const practiceQuestions = practice.data.questions || [];
    check("practice attempt has questions", practiceQuestions.length > 0, `count ${practiceQuestions.length}`);

    const saved = await request(`/api/attempts/${practiceId}/answers`, {
      method: "PUT", token, body: { answers: { [practiceQuestions[0].id]: "A" } }
    });
    check("answers autosave", saved.status === 200, JSON.stringify(saved.data).slice(0, 200));

    const reloaded = await request(`/api/attempts/${practiceId}`, { token });
    check("progress survives reload", reloaded.status === 200 &&
      String((reloaded.data.answers || {})[practiceQuestions[0].id] || "") === "A",
      JSON.stringify(reloaded.data.answers || {}));

    const flagged = await request(`/api/attempts/${practiceId}/flags`, {
      method: "PUT", token, body: { flagged: [practiceQuestions[0].id] }
    });
    check("flagging works", flagged.status === 200 && (flagged.data.flagged || []).length === 1);

    const submitted = await request(`/api/attempts/${practiceId}/submit`, {
      method: "POST", token, body: { answers: { [practiceQuestions[0].id]: "A" } }
    });
    const submittedResult = submitted.data.result || submitted.data;
    check("practice submission marked on server", submitted.status === 200 && submittedResult.score !== undefined,
      JSON.stringify(submitted.data).slice(0, 240));

    const resultList = await request("/api/results", { token });
    check("results list contains the attempt", resultList.status === 200 &&
      (resultList.data.results || []).some(r => String(r.id) === String(practiceId)),
      `count ${(resultList.data.results || []).length}`);

    /* ------------------------- admin question CRUD ------------------------ */
    const createdQuestion = await request("/api/admin/questions", {
      method: "POST", token: adminToken, body: {
        subject_id: subjectId,
        question: "Smoke test question: which option is correct?",
        options: { A: "First", B: "Second", C: "Third", D: "Fourth" },
        correct_answer: "B",
        explanation: "Because the smoke test says so.",
        topic: "Smoke topic",
        difficulty: "easy",
        exam_type: "JAMB",
        published: true
      }
    });
    check("admin can add a question", createdQuestion.status < 300, JSON.stringify(createdQuestion.data).slice(0, 240));

    const bank = await request("/api/admin/questions?limit=5", { token: adminToken });
    check("admin question list", bank.status === 200 && (bank.data.questions || []).length > 0);
    const editable = (bank.data.questions || [])[0];

    const patched = await request(`/api/admin/questions/${editable.id}`, {
      method: "PATCH", token: adminToken, body: { difficulty: "hard" }
    });
    check("admin can edit a question", patched.status < 300, JSON.stringify(patched.data).slice(0, 200));

    /* ------------------------------ exam flow ----------------------------- */
    const examTitle = `Smoke Exam ${Date.now()}`;
    const exam = await request("/api/admin/exams", {
      method: "POST", token: adminToken, body: {
        title: examTitle,
        subject_id: subjectId,
        exam_type: "JAMB",
        duration_minutes: 30,
        question_count: 3,
        pass_mark: 40,
        instructions: "Answer all questions.",
        published: false
      }
    });
    check("admin can create an examination", exam.status < 300, JSON.stringify(exam.data).slice(0, 240));
    const examId = (exam.data.exam && exam.data.exam.id) || exam.data.id;

    const pickIds = (bank.data.questions || []).slice(0, 3).map(q => q.id);
    const attached = await request(`/api/admin/exams/${examId}/questions`, {
      method: "POST", token: adminToken, body: { question_ids: pickIds }
    });
    check("questions attached to examination", attached.status < 300, JSON.stringify(attached.data).slice(0, 240));

    const hiddenExam = await request(`/api/exams/${examId}`, { token });
    check("unpublished examination hidden from students", hiddenExam.status === 404, `status ${hiddenExam.status}`);

    const published = await request(`/api/admin/exams/${examId}`, {
      method: "PATCH", token: adminToken, body: { published: true }
    });
    check("admin can publish examination", published.status < 300, JSON.stringify(published.data).slice(0, 200));

    const visible = await request(`/api/exams/${examId}`, { token });
    check("published examination visible", visible.status === 200);

    const started = await request(`/api/exams/${examId}/start`, { method: "POST", token, body: {} });
    const examAttempt = started.data.attempt || started.data;
    check("student can start examination", started.status < 300 && examAttempt.id, JSON.stringify(started.data).slice(0, 240));
    const examQuestions = started.data.questions || [];
    check("examination questions delivered", examQuestions.length >= 1, `count ${examQuestions.length}`);

    const examAnswers = {};
    examQuestions.forEach((q, index) => { examAnswers[q.id] = ["A", "B", "C", "D"][index % 4]; });
    const examSubmit = await request(`/api/attempts/${examAttempt.id}/submit`, {
      method: "POST", token, body: { answers: examAnswers }
    });
    const examResult = examSubmit.data.result || examSubmit.data;
    check("examination submitted", examSubmit.status === 200 && examResult.score !== undefined,
      JSON.stringify(examSubmit.data).slice(0, 240));

    const heldResults = await request("/api/results", { token });
    const heldRow = (heldResults.data.results || []).find(r => String(r.exam_id) === String(examId));
    check("unreleased exam result is withheld", !heldRow || heldRow.score === null || heldRow.score === undefined,
      JSON.stringify(heldRow || {}).slice(0, 240));

    const submissions = await request("/api/admin/submissions?limit=20", { token: adminToken });
    check("admin sees student submissions", submissions.status === 200 && (submissions.data.submissions || []).length >= 1,
      `count ${(submissions.data.submissions || []).length}`);

    const release = await request(`/api/admin/exams/${examId}`, {
      method: "PATCH", token: adminToken, body: { results_released: true }
    });
    check("admin can release results", release.status < 300);

    const released = await request("/api/results", { token });
    const releasedRow = (released.data.results || []).find(r => String(r.exam_id) === String(examId));
    check("released result visible to student", Boolean(releasedRow) && releasedRow.score !== null,
      JSON.stringify(releasedRow || {}).slice(0, 240));

    /* --------------------------- admin reporting -------------------------- */
    const stats = await request("/api/admin/stats", { token: adminToken });
    check("admin statistics come from the database",
      stats.status === 200 && Number(stats.data.stats.total_questions) > 0 && Number(stats.data.stats.total_students) >= 1,
      JSON.stringify(stats.data.stats || {}).slice(0, 240));

    const performance = await request("/api/admin/reports/performance", { token: adminToken });
    check("performance report available", performance.status === 200 && Array.isArray(performance.data.subjects));

    const announcement = await request("/api/admin/announcements", {
      method: "POST", token: adminToken, body: { title: "Smoke notice", body: "This is a smoke-test announcement." }
    });
    check("admin can post an announcement", announcement.status < 300, JSON.stringify(announcement.data).slice(0, 200));

    const audit = await request("/api/admin/audit?limit=10", { token: adminToken });
    check("admin actions are audited", audit.status === 200 && (audit.data.activity || []).length > 0);

    /* ------------------------------- PDF flow ----------------------------- */
    const pdfList = await request("/api/pdf", { token }).catch(() => ({ status: 0, data: {} }));
    check("student PDF endpoint reachable", pdfList.status === 200 || pdfList.status === 404,
      `status ${pdfList.status}`);

    /* ------------------------------- AI status ---------------------------- */
    const aiStatus = await request("/api/ai/status", { token });
    check("AI tutor status endpoint", aiStatus.status === 200 && typeof aiStatus.data.configured === "boolean",
      JSON.stringify(aiStatus.data).slice(0, 200));

    /* ---------------------------- authorisation --------------------------- */
    const otherToken = (await request("/api/auth/register", {
      method: "POST",
      body: { name: "Other Student", email: `other${Date.now()}@smoke.test`, password: "OtherSmoke123!" }
    })).data.token;
    const crossRead = await request(`/api/attempts/${practiceId}`, { token: otherToken });
    check("students cannot read another student's attempt", crossRead.status === 404 || crossRead.status === 403,
      `status ${crossRead.status}`);

    const suspend = await request(`/api/admin/students/${me.data.user.id}`, {
      method: "PATCH", token: adminToken, body: { status: "suspended" }
    });
    check("admin can suspend an account", suspend.status < 300, JSON.stringify(suspend.data).slice(0, 200));
    const blocked = await request("/api/dashboard", { token });
    check("suspended student is blocked", blocked.status === 401 || blocked.status === 403, `status ${blocked.status}`);

    console.log(`\n✅ ${results.length} checks passed`);
    results.forEach(r => console.log(`  ✓ ${r.name}`));
  } catch (error) {
    console.error(`\n❌ ${error.message}`);
    console.error("\n--- server log tail ---");
    console.error(log.slice(-4000));
    process.exitCode = 1;
  } finally {
    cleanup();
  }
}

main();
