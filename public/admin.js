/* THE UTME ADVANTAGE — administrator control centre.
   Every number shown here comes from the database through /api/admin/*. */
(function () {
  "use strict";

  var App = window.App;
  if (!App) return;
  var Admin = window.Admin = {};

  var api = App.api;
  var esc = App.esc;
  var toast = App.toast;
  var modal = App.modal;
  var closeModal = App.closeModal;

  var TABS = [
    ["overview", "Overview"],
    ["students", "Students"],
    ["subjects", "Subjects"],
    ["questions", "Questions"],
    ["exams", "Examinations"],
    ["submissions", "Submissions"],
    ["pdfs", "PDF library"],
    ["announcements", "Announcements"],
    ["reports", "Reports"],
    ["audit", "Activity log"]
  ];

  function label(key) {
    return String(key).replace(/_/g, " ").replace(/\b\w/g, function (c) { return c.toUpperCase(); });
  }
  function fmt(value) {
    if (value === null || value === undefined || value === "") return "—";
    if (typeof value === "number") return value.toLocaleString();
    return String(value);
  }
  function dt(value) {
    if (!value) return "—";
    var d = new Date(value);
    return isNaN(d.getTime()) ? "—" : d.toLocaleString("en-NG", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  }
  function bad(host, error) {
    host.innerHTML = '<div class="alert bad">' + esc(error.message || "Request failed.") + "</div>";
  }
  function guard(host, fn) {
    return fn().catch(function (error) { bad(host, error); });
  }

  var subjectCache = null;
  async function subjects(force) {
    if (!subjectCache || force) {
      var data = await api("/admin/subjects");
      subjectCache = data.subjects || [];
    }
    return subjectCache;
  }
  function subjectOptions(selected) {
    return (subjectCache || []).map(function (s) {
      return '<option value="' + s.id + '"' + (String(selected) === String(s.id) ? " selected" : "") + ">" + esc(s.name) + "</option>";
    }).join("");
  }

  /* -------------------------------- render -------------------------------- */
  Admin.render = async function (host, params) {
    var section = (params && params[0]) || "overview";
    var tab = TABS.filter(function (t) { return t[0] === section; })[0] ? section : "overview";
    host.innerHTML =
      '<div class="stack">' +
      '<section class="card admin-head"><div class="row between"><div class="grow">' +
      '<h1 style="font-size:1.2rem;margin-bottom:.1rem">Administrator control centre</h1>' +
      '<div class="muted" style="font-size:.78rem">Signed in as ' + esc(App.state.user.email) + "</div></div>" +
      '<button class="btn sm ghost" data-action="go" data-path="home">Student view</button></div>' +
      '<div class="tabs" style="margin-top:.6rem">' + TABS.map(function (t) {
        return '<a class="chip filter' + (t[0] === tab ? " active" : "") + '" href="#/admin/' + t[0] + '">' + t[1] + "</a>";
      }).join("") + "</div></section>" +
      '<div id="adminBody"><div class="skeleton" style="height:140px"></div></div></div>';

    var body = document.getElementById("adminBody");
    if (tab === "overview") return guard(body, overview);
    if (tab === "students") return guard(body, students);
    if (tab === "subjects") return guard(body, subjectAdmin);
    if (tab === "questions") return guard(body, function () { return questions(body, params[1]); });
    if (tab === "exams") return guard(body, exams);
    if (tab === "submissions") return guard(body, function () { return submissions(body, params[1]); });
    if (tab === "pdfs") return guard(body, pdfLibrary);
    if (tab === "announcements") return guard(body, announcements);
    if (tab === "reports") return guard(body, reports);
    if (tab === "audit") return guard(body, activity);
    return guard(body, overview);
  };

  /* ------------------------------- overview -------------------------------- */
  async function overview(host) {
    var data = await api("/admin/stats");
    var stats = data.stats || {};
    var keys = Object.keys(stats);
    var tiles = keys.map(function (key) {
      return '<div class="stat"><b>' + fmt(stats[key]) + "</b><span>" + label(key) + "</span></div>";
    }).join("");
    var log = await api("/admin/audit?limit=8").catch(function () { return { activity: [] }; });
    var recent = (log.activity || []).map(function (row) {
      return '<div class="list-item"><div class="meta"><strong>' + esc(label(row.action)) + "</strong>" +
        '<small class="muted">' + esc(row.actor_email) + " · " + dt(row.created_at) + "</small>" +
        (row.details ? '<div style="font-size:.8rem;color:#bbb">' + esc(row.details) + "</div>" : "") + "</div></div>";
    }).join("") || '<div class="empty">No administrator activity recorded yet.</div>';

    host.innerHTML =
      '<div class="stack"><section class="card"><h2 style="font-size:1rem;margin-bottom:.6rem">Live platform statistics</h2>' +
      '<div class="stats">' + (tiles || '<div class="empty">No statistics available.</div>') + "</div>" +
      '<p class="muted" style="font-size:.75rem;margin:.6rem 0 0">Every figure is read directly from the database.</p></section>' +
      '<section class="card"><div class="card-head"><h3>Quick actions</h3></div><div class="row tight">' +
      '<a class="btn sm" href="#/admin/questions">Manage questions</a>' +
      '<a class="btn sm" href="#/admin/exams">Create examination</a>' +
      '<a class="btn sm" href="#/admin/pdfs">Upload PDF</a>' +
      '<a class="btn sm" href="#/admin/submissions">Mark submissions</a></div></section>' +
      '<section class="card"><div class="card-head"><h3>Recent activity</h3><a class="btn sm ghost" href="#/admin/audit">Full log</a></div>' +
      '<div class="list">' + recent + "</div></section></div>";
  }

  /* ------------------------------- students -------------------------------- */
  async function students(host) {
    var data = await api("/admin/students?limit=100");
    var rows = data.students || [];
    var list = rows.map(function (row) {
      var suspended = row.status === "suspended";
      return '<div class="list-item"><div class="meta"><strong>' + esc(row.name) +
        (row.role === "admin" ? ' <span class="chip">admin</span>' : "") + "</strong>" +
        '<small class="muted">' + esc(row.email) + " · joined " + dt(row.created_at) + "</small>" +
        '<small class="muted">Average: ' + (row.average === null || row.average === undefined ? "—" : row.average + "%") + "</small></div>" +
        '<div class="row tight"><span class="chip ' + (suspended ? "bad" : "ok") + '">' + esc(row.status || "active") + "</span>" +
        '<button class="btn sm" data-admin="student-status" data-id="' + row.id + '" data-status="' + (suspended ? "active" : "suspended") + '">' +
        (suspended ? "Reactivate" : "Suspend") + "</button>" +
        '<button class="btn sm ghost" data-admin="student-role" data-id="' + row.id + '" data-role="' + (row.role === "admin" ? "student" : "admin") + '">' +
        (row.role === "admin" ? "Make student" : "Make admin") + "</button></div></div>";
    }).join("") || '<div class="empty">No accounts registered yet.</div>';

    host.innerHTML =
      '<div class="stack"><section class="card"><div class="row between"><div class="grow"><h2 style="font-size:1rem;margin:0">Students (' +
      Number(data.total || rows.length) + ")</h2><small class=\"muted\">Suspend abusive accounts or grant administrator access.</small></div></div></section>" +
      '<section class="card"><div class="list">' + list + "</div></section></div>";

    host.querySelectorAll("[data-admin]").forEach(function (button) {
      button.addEventListener("click", async function () {
        var id = button.getAttribute("data-id");
        var kind = button.getAttribute("data-admin");
        var payload = kind === "student-status"
          ? { status: button.getAttribute("data-status") }
          : { role: button.getAttribute("data-role") };
        button.disabled = true;
        try {
          await api("/admin/students/" + id, { method: "PATCH", body: payload });
          toast("Account updated.");
          await students(host);
        } catch (error) {
          toast(error.message, true);
          button.disabled = false;
        }
      });
    });
  }

  /* -------------------------- subjects and topics -------------------------- */
  async function subjectAdmin(host) {
    var list = await subjects(true);
    var topics = await api("/admin/topics").catch(function () { return { topics: [] }; });
    var bySubject = {};
    (topics.topics || []).forEach(function (topic) {
      bySubject[topic.subject_id] = bySubject[topic.subject_id] || [];
      bySubject[topic.subject_id].push(topic);
    });

    var cards = list.map(function (subject) {
      var chips = (bySubject[subject.id] || []).map(function (topic) {
        return '<span class="chip">' + esc(topic.name) + ' <button class="link-x" data-topic-del="' + topic.id + '" aria-label="Delete topic">✕</button></span>';
      }).join("");
      return '<div class="card"><div class="row between"><div class="grow"><strong>' + esc(subject.name) + "</strong>" +
        '<div class="muted" style="font-size:.76rem">' + esc(subject.exam_type) + " · " + Number(subject.question_count || 0) + " questions</div></div>" +
        '<button class="btn sm danger" data-subject-del="' + subject.id + '">Delete</button></div>' +
        '<div class="row tight" style="margin:.5rem 0">' + (chips || '<span class="muted" style="font-size:.78rem">No topics yet</span>') + "</div>" +
        '<form class="row" style="gap:.4rem" data-add-topic="' + subject.id + '"><input name="name" placeholder="New topic name" class="grow" required minlength="2">' +
        '<button class="btn sm" type="submit">Add</button></form></div>';
    }).join("") || '<div class="empty">No subjects yet.</div>';

    host.innerHTML =
      '<div class="stack"><section class="card"><h2 style="font-size:1rem">Add a subject</h2>' +
      '<form id="subjectForm" class="row" style="gap:.4rem;flex-wrap:wrap">' +
      '<input name="name" placeholder="Subject name" class="grow" required minlength="2">' +
      '<select name="exam_type"><option>JAMB</option><option>WAEC</option><option>BOTH</option></select>' +
      '<button class="btn primary" type="submit">Add subject</button></form></section>' +
      (cards || "") + "</div>";

    document.getElementById("subjectForm").addEventListener("submit", async function (event) {
      event.preventDefault();
      var form = event.target;
      try {
        await api("/admin/subjects", { method: "POST", body: { name: form.name.value.trim(), exam_type: form.exam_type.value } });
        toast("Subject added.");
        await subjectAdmin(host);
      } catch (error) { toast(error.message, true); }
    });

    host.querySelectorAll("[data-add-topic]").forEach(function (form) {
      form.addEventListener("submit", async function (event) {
        event.preventDefault();
        try {
          await api("/admin/topics", {
            method: "POST",
            body: { subject_id: Number(form.getAttribute("data-add-topic")), name: form.name.value.trim() }
          });
          toast("Topic added.");
          await subjectAdmin(host);
        } catch (error) { toast(error.message, true); }
      });
    });

    host.querySelectorAll("[data-topic-del]").forEach(function (button) {
      button.addEventListener("click", async function () {
        if (!(await App.confirm("Delete topic?", "Questions keep their topic label but the topic will leave this list."))) return;
        try {
          await api("/admin/topics/" + button.getAttribute("data-topic-del"), { method: "DELETE" });
          await subjectAdmin(host);
        } catch (error) { toast(error.message, true); }
      });
    });

    host.querySelectorAll("[data-subject-del]").forEach(function (button) {
      button.addEventListener("click", async function () {
        if (!(await App.confirm("Delete subject?", "A subject that already has questions or examinations cannot be deleted."))) return;
        try {
          await api("/admin/subjects/" + button.getAttribute("data-subject-del"), { method: "DELETE" });
          toast("Subject deleted.");
          await subjectAdmin(host);
        } catch (error) { toast(error.message, true); }
      });
    });
  }

  /* ------------------------------- questions ------------------------------- */
  var questionFilter = { subject_id: "", q: "", difficulty: "", page: 0 };

  async function questions(host, pageParam) {
    await subjects();
    if (pageParam) questionFilter.page = Math.max(0, Number(pageParam) - 1);
    var qs = [];
    if (questionFilter.subject_id) qs.push("subject_id=" + encodeURIComponent(questionFilter.subject_id));
    if (questionFilter.q) qs.push("q=" + encodeURIComponent(questionFilter.q));
    if (questionFilter.difficulty) qs.push("difficulty=" + encodeURIComponent(questionFilter.difficulty));
    qs.push("limit=20", "offset=" + questionFilter.page * 20);
    var data = await api("/admin/questions?" + qs.join("&"));
    var rows = data.questions || [];
    var total = Number(data.total || rows.length);
    var pages = Math.max(1, Math.ceil(total / 20));

    var list = rows.map(function (row) {
      var options = row.options || {};
      return '<div class="list-item" style="align-items:flex-start"><div class="meta">' +
        '<strong style="font-weight:600">' + esc(String(row.question).slice(0, 180)) + "</strong>" +
        '<small class="muted">' + esc(row.subject) + (row.topic ? " · " + esc(row.topic) : "") + " · " + esc(row.exam_type) +
        " · " + esc(row.difficulty) + " · answer " + esc(row.correct_answer) +
        (row.published ? "" : ' · <span class="chip warn">unpublished</span>') + "</small>" +
        '<small class="muted" style="white-space:normal">' + esc(Object.keys(options).map(function (k) { return k + ". " + options[k]; }).join("  |  ")) + "</small>" +
        "</div><div class=\"row tight\">" +
        '<button class="btn sm" data-q-edit="' + row.id + '">Edit</button>' +
        '<button class="btn sm danger" data-q-del="' + row.id + '">Delete</button></div></div>';
    }).join("") || '<div class="empty">No questions match this filter.</div>';

    host.innerHTML =
      '<div class="stack">' +
      '<section class="card"><div class="row between"><div class="grow"><h2 style="font-size:1rem;margin:0">Question bank (' + total.toLocaleString() + ")</h2></div>" +
      '<div class="row tight"><button class="btn sm" id="importBtn">Bulk import</button>' +
      '<button class="btn sm primary" id="newQuestionBtn">Add question</button></div></div>' +
      '<form id="qFilter" class="row" style="gap:.4rem;margin-top:.6rem;flex-wrap:wrap">' +
      '<select name="subject_id" class="grow"><option value="">All subjects</option>' + subjectOptions(questionFilter.subject_id) + "</select>" +
      '<select name="difficulty"><option value="">Any difficulty</option><option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option></select>' +
      '<input name="q" placeholder="Search text" value="' + esc(questionFilter.q) + '">' +
      '<button class="btn" type="submit">Filter</button></form></section>' +
      '<section class="card"><div class="list">' + list + "</div>" +
      '<div class="row between" style="margin-top:.6rem"><button class="btn sm" id="prevPage"' + (questionFilter.page === 0 ? " disabled" : "") + ">‹ Prev</button>" +
      '<span class="muted" style="font-size:.78rem">Page ' + (questionFilter.page + 1) + " of " + pages + "</span>" +
      '<button class="btn sm" id="nextPage"' + (questionFilter.page + 1 >= pages ? " disabled" : "") + ">Next ›</button></div></section></div>";

    document.getElementById("qFilter").addEventListener("submit", function (event) {
      event.preventDefault();
      var form = event.target;
      questionFilter.subject_id = form.subject_id.value;
      questionFilter.difficulty = form.difficulty.value;
      questionFilter.q = form.q.value.trim();
      questionFilter.page = 0;
      questions(host);
    });
    document.getElementById("prevPage").addEventListener("click", function () {
      questionFilter.page = Math.max(0, questionFilter.page - 1);
      questions(host);
    });
    document.getElementById("nextPage").addEventListener("click", function () {
      questionFilter.page += 1;
      questions(host);
    });
    document.getElementById("newQuestionBtn").addEventListener("click", function () { questionForm(null, host); });
    document.getElementById("importBtn").addEventListener("click", function () { importForm(host); });

    host.querySelectorAll("[data-q-edit]").forEach(function (button) {
      button.addEventListener("click", function () {
        var row = rows.filter(function (r) { return String(r.id) === button.getAttribute("data-q-edit"); })[0];
        questionForm(row, host);
      });
    });
    host.querySelectorAll("[data-q-del]").forEach(function (button) {
      button.addEventListener("click", async function () {
        if (!(await App.confirm("Delete question?", "This removes the question from the bank and any examination that uses it."))) return;
        try {
          await api("/admin/questions/" + button.getAttribute("data-q-del"), { method: "DELETE" });
          toast("Question deleted.");
          await questions(host);
        } catch (error) { toast(error.message, true); }
      });
    });
  }

  function questionForm(row, host) {
    row = row || {};
    var options = row.options || {};
    var field = function (key, letter) {
      return '<label class="field"><span>Option ' + letter + '</span><input name="opt_' + letter + '" value="' + esc(options[letter] || "") + '" required></label>';
    };
    modal(row.id ? "Edit question" : "Add question",
      '<form id="qForm">' +
      '<label class="field"><span>Question</span><textarea name="question" rows="3" required minlength="8">' + esc(row.question || "") + "</textarea></label>" +
      '<div class="grid-2">' + field("", "A") + field("", "B") + field("", "C") + field("", "D") + "</div>" +
      '<div class="grid-2"><label class="field"><span>Correct answer</span><select name="correct_answer">' +
      ["A", "B", "C", "D"].map(function (letter) {
        return '<option' + (String(row.correct_answer || "A").toUpperCase() === letter ? " selected" : "") + ">" + letter + "</option>";
      }).join("") + "</select></label>" +
      '<label class="field"><span>Marks</span><input name="marks" type="number" min="1" max="100" value="' + Number(row.marks || 1) + '"></label></div>' +
      '<div class="grid-2"><label class="field"><span>Subject</span><select name="subject_id" required>' + subjectOptions(row.subject_id) + "</select></label>" +
      '<label class="field"><span>Topic</span><input name="topic" value="' + esc(row.topic || "") + '" placeholder="e.g. Photosynthesis"></label></div>' +
      '<div class="grid-2"><label class="field"><span>Difficulty</span><select name="difficulty">' +
      ["easy", "medium", "hard"].map(function (level) {
        return '<option' + (String(row.difficulty || "medium") === level ? " selected" : "") + ">" + level + "</option>";
      }).join("") + "</select></label>" +
      '<label class="field"><span>Exam type</span><select name="exam_type">' +
      ["JAMB", "WAEC"].map(function (type) {
        return '<option' + (String(row.exam_type || "JAMB") === type ? " selected" : "") + ">" + type + "</option>";
      }).join("") + "</select></label></div>" +
      '<div class="grid-2"><label class="field"><span>Question type</span><select name="question_type">' +
      '<option value="objective"' + (row.question_type === "theory" ? "" : " selected") + '>Objective</option>' +
      '<option value="theory"' + (row.question_type === "theory" ? " selected" : "") + ">Theory</option></select></label>" +
      '<label class="field"><span>Diagram URL (optional)</span><input name="image_url" value="' + esc(row.image_url || "") + '" placeholder="https://…"></label></div>' +
      '<label class="field"><span>Explanation (shown after marking)</span><textarea name="explanation" rows="2">' + esc(row.explanation || "") + "</textarea></label>" +
      '<label class="field row" style="align-items:center;gap:.5rem"><input type="checkbox" name="published" style="width:auto"' +
      (row.published === false ? "" : " checked") + '><span style="margin:0">Published</span></label>' +
      '<div class="alert bad hidden" id="qError"></div>' +
      '<button class="btn primary block" type="submit">' + (row.id ? "Save changes" : "Add question") + "</button></form>");

    document.getElementById("qForm").addEventListener("submit", async function (event) {
      event.preventDefault();
      var form = event.target;
      var box = document.getElementById("qError");
      box.classList.add("hidden");
      var payload = {
        subject_id: Number(form.subject_id.value),
        question: form.question.value.trim(),
        options: {
          A: form.opt_A.value.trim(), B: form.opt_B.value.trim(),
          C: form.opt_C.value.trim(), D: form.opt_D.value.trim()
        },
        correct_answer: form.correct_answer.value,
        explanation: form.explanation.value.trim(),
        topic: form.topic.value.trim(),
        difficulty: form.difficulty.value,
        exam_type: form.exam_type.value,
        question_type: form.question_type.value,
        image_url: form.image_url.value.trim(),
        marks: Number(form.marks.value || 1),
        published: form.published.checked
      };
      try {
        if (row.id) await api("/admin/questions/" + row.id, { method: "PATCH", body: payload });
        else await api("/admin/questions", { method: "POST", body: payload });
        closeModal();
        toast(row.id ? "Question updated." : "Question added.");
        await questions(host);
      } catch (error) {
        box.textContent = error.message;
        box.classList.remove("hidden");
      }
    });
  }

  function parseImport(text) {
    var trimmed = String(text || "").trim();
    if (!trimmed) return [];
    if (trimmed[0] === "[" || trimmed[0] === "{") {
      var parsed = JSON.parse(trimmed);
      return Array.isArray(parsed) ? parsed : [parsed];
    }
    var lines = trimmed.split(/\r?\n/).filter(function (line) { return line.trim(); });
    var header = lines.shift().split(",").map(function (h) { return h.trim().toLowerCase(); });
    return lines.map(function (line) {
      var cells = line.split(",");
      var row = {};
      header.forEach(function (key, index) { row[key] = (cells[index] || "").trim(); });
      return row;
    });
  }

  function importForm(host) {
    modal("Bulk import questions",
      '<form id="importForm">' +
      '<label class="field"><span>Subject for these questions</span><select name="subject_id" required>' + subjectOptions("") + "</select></label>" +
      '<label class="field"><span>Paste JSON array or CSV</span><textarea name="data" rows="7" placeholder=\'[{"question":"...","options":{"A":"..","B":"..","C":"..","D":".."},"correct_answer":"A","topic":"..","difficulty":"medium"}]\' required></textarea></label>' +
      '<p class="muted" style="font-size:.75rem">CSV header: question,option_a,option_b,option_c,option_d,correct_answer,topic,difficulty,explanation</p>' +
      '<div class="alert bad hidden" id="importError"></div>' +
      '<button class="btn primary block" type="submit">Import questions</button></form>');

    document.getElementById("importForm").addEventListener("submit", async function (event) {
      event.preventDefault();
      var form = event.target;
      var box = document.getElementById("importError");
      box.classList.add("hidden");
      var subjectId = Number(form.subject_id.value);
      var rows;
      try { rows = parseImport(form.data.value); } catch (e) { rows = []; }
      if (!rows.length) {
        box.textContent = "Could not read any questions from that text.";
        box.classList.remove("hidden");
        return;
      }
      var ok = 0;
      var errors = [];
      for (var i = 0; i < rows.length; i += 1) {
        var raw = rows[i] || {};
        var options = raw.options;
        if (!options) {
          options = {};
          ["a", "b", "c", "d"].forEach(function (letter, index) {
            var value = raw["option_" + letter] || raw[letter] || raw[letter.toUpperCase()];
            if (value) options[String.fromCharCode(65 + index)] = value;
          });
        }
        var payload = {
          subject_id: subjectId,
          question: raw.question || raw.text || "",
          options: options,
          correct_answer: raw.correct_answer || raw.answer || raw.correct || "",
          explanation: raw.explanation || "",
          topic: raw.topic || "",
          difficulty: raw.difficulty || "medium",
          exam_type: raw.exam_type || "JAMB",
          published: true
        };
        try {
          await api("/admin/questions", { method: "POST", body: payload });
          ok += 1;
        } catch (error) {
          if (errors.length < 6) errors.push("Row " + (i + 1) + ": " + error.message);
        }
      }
      if (errors.length) {
        box.innerHTML = esc(ok + " imported, " + (rows.length - ok) + " rejected.") + "<br>" + errors.map(esc).join("<br>");
        box.classList.remove("hidden");
        await questions(host);
      } else {
        closeModal();
        toast(ok + " question(s) imported.");
        await questions(host);
      }
    });
  }

  /* -------------------------------- exams --------------------------------- */
  async function exams(host) {
    await subjects();
    var data = await api("/admin/exams");
    var rows = data.exams || [];
    var cards = rows.map(function (exam) {
      return '<div class="card"><div class="row between"><div class="grow"><strong>' + esc(exam.title) + "</strong>" +
        '<div class="muted" style="font-size:.76rem">' + esc(exam.subject || "") + " · " + esc(exam.exam_type) + " · " +
        Number(exam.duration_minutes) + " min · " + Number(exam.question_count) + " questions · pass " + Number(exam.pass_mark) + "%</div>" +
        '<div class="row tight" style="margin-top:.35rem"><span class="chip ' + (exam.published ? "ok" : "warn") + '">' +
        (exam.published ? "published" : "draft") + '</span><span class="chip ' + (exam.results_released ? "ok" : "") + '">' +
        (exam.results_released ? "results released" : "results held") + "</span>" +
        (exam.scheduled_at ? '<span class="chip">' + dt(exam.scheduled_at) + "</span>" : "") + "</div></div></div>" +
        '<div class="row tight" style="margin-top:.5rem;flex-wrap:wrap">' +
        '<button class="btn sm" data-exam-toggle="' + exam.id + '" data-field="published" data-value="' + (exam.published ? "0" : "1") + '">' +
        (exam.published ? "Unpublish" : "Publish") + "</button>" +
        '<button class="btn sm" data-exam-toggle="' + exam.id + '" data-field="results_released" data-value="' + (exam.results_released ? "0" : "1") + '">' +
        (exam.results_released ? "Hold results" : "Release results") + "</button>" +
        '<button class="btn sm" data-exam-attach="' + exam.id + '">Questions</button>' +
        '<button class="btn sm danger" data-exam-del="' + exam.id + '">Delete</button></div></div>';
    }).join("") || '<div class="empty">No examinations created yet.</div>';

    host.innerHTML =
      '<div class="stack"><section class="card"><div class="row between"><div class="grow"><h2 style="font-size:1rem;margin:0">Examinations</h2>' +
      '<small class="muted">Create, schedule, publish and release results.</small></div>' +
      '<button class="btn sm primary" id="newExamBtn">Create examination</button></div></section>' + cards + "</div>";

    document.getElementById("newExamBtn").addEventListener("click", examForm);
    host.querySelectorAll("[data-exam-toggle]").forEach(function (button) {
      button.addEventListener("click", async function () {
        var field = button.getAttribute("data-field");
        var payload = {};
        payload[field] = button.getAttribute("data-value") === "1";
        button.disabled = true;
        try {
          await api("/admin/exams/" + button.getAttribute("data-exam-toggle"), { method: "PATCH", body: payload });
          toast("Examination updated.");
          await exams(host);
        } catch (error) { toast(error.message, true); button.disabled = false; }
      });
    });
    host.querySelectorAll("[data-exam-del]").forEach(function (button) {
      button.addEventListener("click", async function () {
        if (!(await App.confirm("Delete examination?", "Examinations that already have submissions cannot be deleted."))) return;
        try {
          await api("/admin/exams/" + button.getAttribute("data-exam-del"), { method: "DELETE" });
          toast("Examination deleted.");
          await exams(host);
        } catch (error) { toast(error.message, true); }
      });
    });
    host.querySelectorAll("[data-exam-attach]").forEach(function (button) {
      button.addEventListener("click", function () { attachQuestions(button.getAttribute("data-exam-attach"), host); });
    });
  }

  function examForm() {
    modal("Create examination",
      '<form id="examForm">' +
      '<label class="field"><span>Title</span><input name="title" required minlength="3" placeholder="JAMB Mock — Biology Paper 1"></label>' +
      '<div class="grid-2"><label class="field"><span>Subject</span><select name="subject_id" required>' + subjectOptions("") + "</select></label>" +
      '<label class="field"><span>Exam type</span><select name="exam_type"><option>JAMB</option><option>WAEC</option></select></label></div>' +
      '<div class="grid-2"><label class="field"><span>Duration (minutes)</span><input name="duration_minutes" type="number" min="1" max="240" value="60"></label>' +
      '<label class="field"><span>Questions</span><input name="question_count" type="number" min="1" max="200" value="40"></label></div>' +
      '<div class="grid-2"><label class="field"><span>Pass mark (%)</span><input name="pass_mark" type="number" min="0" max="100" value="50"></label>' +
      '<label class="field"><span>Scheduled start (optional)</span><input name="scheduled_at" type="datetime-local"></label></div>' +
      '<label class="field"><span>Instructions</span><textarea name="instructions" rows="3" placeholder="Read all questions carefully…"></textarea></label>' +
      '<label class="field row" style="align-items:center;gap:.5rem"><input type="checkbox" name="published" style="width:auto"><span style="margin:0">Publish immediately</span></label>' +
      '<div class="alert bad hidden" id="examError"></div>' +
      '<button class="btn primary block" type="submit">Create examination</button></form>');

    document.getElementById("examForm").addEventListener("submit", async function (event) {
      event.preventDefault();
      var form = event.target;
      var box = document.getElementById("examError");
      box.classList.add("hidden");
      var payload = {
        title: form.title.value.trim(),
        subject_id: Number(form.subject_id.value),
        exam_type: form.exam_type.value,
        duration_minutes: Number(form.duration_minutes.value || 60),
        question_count: Number(form.question_count.value || 40),
        pass_mark: Number(form.pass_mark.value || 50),
        instructions: form.instructions.value.trim(),
        scheduled_at: form.scheduled_at.value ? new Date(form.scheduled_at.value).toISOString() : null,
        published: form.published.checked
      };
      try {
        await api("/admin/exams", { method: "POST", body: payload });
        closeModal();
        toast("Examination created. Attach questions next.");
        await App.render();
      } catch (error) {
        box.textContent = error.message;
        box.classList.remove("hidden");
      }
    });
  }

  async function attachQuestions(examId, host) {
    var data = await api("/admin/exams/" + examId + "/questions");
    var current = (data.questions || []).map(function (q) {
      return '<div class="list-item"><div class="meta"><strong style="font-weight:600">' + esc(String(q.question).slice(0, 120)) +
        '</strong><small class="muted">' + esc(q.topic || "no topic") + " · " + esc(q.difficulty) + "</small></div></div>";
    }).join("") || '<div class="empty">No questions attached yet.</div>';

    var pool = await api("/admin/questions?limit=100");
    var picker = (pool.questions || []).map(function (q) {
      return '<label class="row" style="align-items:flex-start;gap:.5rem;padding:.3rem 0;border-bottom:1px solid rgba(255,255,255,.06)">' +
        '<input type="checkbox" name="ids" value="' + q.id + '" style="width:auto;margin-top:.25rem">' +
        '<span style="font-size:.82rem">' + esc(String(q.question).slice(0, 110)) +
        '<br><small class="muted">' + esc(q.subject) + " · " + esc(q.topic || "no topic") + "</small></span></label>";
    }).join("") || '<div class="empty">No questions in the bank yet.</div>';

    modal("Questions in this paper",
      '<div class="list" style="max-height:180px;overflow:auto;margin-bottom:.6rem">' + current + "</div>" +
      '<h3 style="font-size:.9rem">Attach from the bank</h3>' +
      '<form id="attachForm"><div style="max-height:230px;overflow:auto;margin:.4rem 0">' + picker + "</div>" +
      '<button class="btn primary block" type="submit">Attach selected</button></form>');

    document.getElementById("attachForm").addEventListener("submit", async function (event) {
      event.preventDefault();
      var ids = Array.prototype.slice.call(event.target.querySelectorAll('input[name="ids"]:checked'))
        .map(function (node) { return Number(node.value); });
      if (!ids.length) { toast("Select at least one question.", true); return; }
      try {
        var res = await api("/admin/exams/" + examId + "/questions", { method: "POST", body: { question_ids: ids } });
        toast(res.message || "Questions attached.");
        closeModal();
        await exams(host);
      } catch (error) { toast(error.message, true); }
    });
  }

  /* ----------------------------- submissions ------------------------------ */
  async function submissions(host, attemptId) {
    if (attemptId) return markingSheet(host, attemptId);
    var data = await api("/admin/submissions?limit=60");
    var rows = data.submissions || [];
    var list = rows.map(function (row) {
      return '<div class="list-item"><div class="meta"><strong>' + esc(row.student || "Student") + "</strong>" +
        '<small class="muted">' + esc(row.exam_title || row.subject || "Practice") + " · " + dt(row.submitted_at) + "</small>" +
        '<small class="muted">' + esc(row.email || "") + " · " + esc(row.status) + "</small></div>" +
        '<div class="row tight">' + (row.status === "submitted" || row.status === "marked"
          ? '<span class="chip">' + Number(row.score || 0) + "/" + Number(row.total || 0) + "</span>"
          : '<span class="chip warn">in progress</span>') +
        '<button class="btn sm" data-sub="' + row.id + '">Open</button></div></div>';
    }).join("") || '<div class="empty">No submissions yet.</div>';

    host.innerHTML =
      '<div class="stack"><section class="card"><h2 style="font-size:1rem;margin-bottom:.2rem">Student submissions</h2>' +
      '<small class="muted">Open a paper to mark theory answers. Objective questions are already marked on the server.</small></section>' +
      '<section class="card"><div class="list">' + list + "</div></section></div>";

    host.querySelectorAll("[data-sub]").forEach(function (button) {
      button.addEventListener("click", function () {
        App.navigate("admin/submissions/" + button.getAttribute("data-sub"));
      });
    });
  }

  async function markingSheet(host, attemptId) {
    var data = await api("/admin/submissions/" + attemptId);
    var sub = data.submission || {};
    var questions = data.questions || [];
    var theory = questions.filter(function (q) { return (q.question_type || "objective") === "theory"; });

    var rows = theory.map(function (q) {
      var mark = q.theory_marks || {};
      return '<div class="card"><div class="q-text" style="font-size:.92rem">' + esc(q.question) + "</div>" +
        '<div class="alert" style="margin:.4rem 0;white-space:pre-wrap">' + esc(q.given || "No answer submitted") + "</div>" +
        '<div class="grid-2"><label class="field"><span>Marks awarded (max ' + Number(q.marks || 10) + ')</span>' +
        '<input name="marks_' + q.id + '" type="number" min="0" max="' + Number(q.marks || 10) + '" value="' +
        (mark && mark.marks !== undefined ? Number(mark.marks) : 0) + '"></label>' +
        '<label class="field"><span>Comment</span><input name="comment_' + q.id + '" value="' + esc((mark && mark.comment) || "") + '"></label></div>' +
        '<input type="hidden" name="max_' + q.id + '" value="' + Number(q.marks || 10) + '">' +
        '<input type="hidden" name="qid_' + q.id + '" value="' + q.id + '"></div>';
    }).join("") || '<div class="empty">This paper has no theory questions — objective marks are final.</div>';

    host.innerHTML =
      '<div class="stack"><section class="card"><div class="row between"><div class="grow">' +
      '<h2 style="font-size:1rem;margin:0">' + esc(sub.student || "Student") + "</h2>" +
      '<small class="muted">' + esc(sub.exam_title || sub.subject || "") + " · " + esc(sub.status) + " · " + dt(sub.submitted_at) + "</small></div>" +
      '<span class="chip">' + Number(sub.score || 0) + "/" + Number(sub.total || 0) + "</span></div></section>" +
      '<form id="markForm">' + rows +
      '<button class="btn primary block" type="submit">Save theory marks</button></form>' +
      '<button class="btn ghost block" data-action="go" data-path="admin/submissions">Back to submissions</button></div>';

    var form = document.getElementById("markForm");
    if (form) {
      form.addEventListener("submit", async function (event) {
        event.preventDefault();
        var marks = theory.map(function (q) {
          return {
            question_id: Number(q.id),
            marks: Number(form["marks_" + q.id].value || 0),
            max_marks: Number(q.marks || 10),
            comment: form["comment_" + q.id].value.trim()
          };
        });
        try {
          var res = await api("/admin/submissions/" + attemptId + "/marks", { method: "POST", body: { marks: marks } });
          toast("Marks saved. Score " + res.score + "/" + res.total + ".");
          await markingSheet(host, attemptId);
        } catch (error) { toast(error.message, true); }
      });
    }
  }

  /* ------------------------------- PDF library ----------------------------- */
  async function pdfLibrary(host) {
    await subjects();
    var data = await api("/admin/pdfs");
    var docs = data.documents || data.pdfs || [];
    var list = docs.map(function (doc) {
      return '<div class="list-item"><div class="meta"><strong>' + esc(doc.title) + "</strong>" +
        '<small class="muted">' + esc(doc.subject || "General") + (doc.topic ? " · " + esc(doc.topic) : "") +
        " · " + Number(doc.pages || 0) + " pages · " + Number(doc.chunks || doc.chunk_count || 0) + " indexed sections</small>" +
        (doc.description ? '<small class="muted" style="white-space:normal">' + esc(doc.description) + "</small>" : "") + "</div>" +
        '<div class="row tight"><span class="chip ' + (doc.status === "published" ? "ok" : "warn") + '">' + esc(doc.status || "draft") + "</span>" +
        '<button class="btn sm" data-pdf-toggle="' + doc.id + '" data-value="' + (doc.status === "published" ? "draft" : "published") + '">' +
        (doc.status === "published" ? "Unpublish" : "Publish") + "</button>" +
        '<button class="btn sm ghost" data-pdf-reindex="' + doc.id + '">Re-index</button>' +
        '<button class="btn sm danger" data-pdf-del="' + doc.id + '">Delete</button></div></div>';
    }).join("") || '<div class="empty">No documents uploaded yet.</div>';

    host.innerHTML =
      '<div class="stack"><section class="card"><h2 style="font-size:1rem">Upload PDF documents</h2>' +
      '<p class="muted" style="font-size:.8rem;margin:.2rem 0 .6rem">Text is extracted and split into searchable sections so the AI tutor can cite the exact page. Up to 10 files, 25 MB each.</p>' +
      '<form id="pdfForm">' +
      '<label class="field"><span>PDF files</span><input type="file" name="files" accept="application/pdf" multiple required></label>' +
      '<div class="grid-2"><label class="field"><span>Subject</span><select name="subject_id">' + subjectOptions("") + "</select></label>" +
      '<label class="field"><span>Topic (optional)</span><input name="topic" placeholder="e.g. Cell Biology"></label></div>' +
      '<label class="field"><span>Description (optional)</span><input name="description" placeholder="What this document covers"></label>' +
      '<label class="field row" style="align-items:center;gap:.5rem"><input type="checkbox" name="published" style="width:auto" checked><span style="margin:0">Publish to students immediately</span></label>' +
      '<div class="alert bad hidden" id="pdfError"></div>' +
      '<button class="btn primary block" type="submit" id="pdfSubmit">Upload and index</button></form></section>' +
      '<section class="card"><div class="card-head"><h3>Library</h3><span class="muted" style="font-size:.78rem">' + docs.length + " documents</span></div>" +
      '<div class="list">' + list + "</div></section></div>";

    document.getElementById("pdfForm").addEventListener("submit", async function (event) {
      event.preventDefault();
      var form = event.target;
      var box = document.getElementById("pdfError");
      var submit = document.getElementById("pdfSubmit");
      box.classList.add("hidden");
      if (!form.files.files.length) { toast("Choose at least one PDF.", true); return; }
      var body = new FormData();
      Array.prototype.forEach.call(form.files.files, function (file) { body.append("files", file); });
      body.append("subject_id", form.subject_id.value || "");
      body.append("topic", form.topic.value.trim());
      body.append("description", form.description.value.trim());
      body.append("publish", form.published.checked ? "1" : "0");
      submit.disabled = true;
      submit.textContent = "Uploading and indexing…";
      try {
        var res = await api("/admin/pdfs", { method: "POST", body: body });
        toast(res.message || "Document(s) uploaded.");
        await pdfLibrary(host);
      } catch (error) {
        box.textContent = error.message;
        box.classList.remove("hidden");
        submit.disabled = false;
        submit.textContent = "Upload and index";
      }
    });

    host.querySelectorAll("[data-pdf-toggle]").forEach(function (button) {
      button.addEventListener("click", async function () {
        button.disabled = true;
        try {
          await api("/admin/pdfs/" + button.getAttribute("data-pdf-toggle"), {
            method: "PATCH",
            body: { status: button.getAttribute("data-value") }
          });
          await pdfLibrary(host);
        } catch (error) { toast(error.message, true); button.disabled = false; }
      });
    });
    host.querySelectorAll("[data-pdf-reindex]").forEach(function (button) {
      button.addEventListener("click", async function () {
        button.disabled = true;
        button.textContent = "Indexing…";
        try {
          var res = await api("/admin/pdfs/" + button.getAttribute("data-pdf-reindex") + "/reindex", { method: "POST", body: {} });
          toast(res.message || "Document re-indexed.");
          await pdfLibrary(host);
        } catch (error) { toast(error.message, true); button.disabled = false; button.textContent = "Re-index"; }
      });
    });
    host.querySelectorAll("[data-pdf-del]").forEach(function (button) {
      button.addEventListener("click", async function () {
        if (!(await App.confirm("Delete document?", "The PDF and its indexed text will be removed permanently."))) return;
        try {
          await api("/admin/pdfs/" + button.getAttribute("data-pdf-del"), { method: "DELETE" });
          toast("Document deleted.");
          await pdfLibrary(host);
        } catch (error) { toast(error.message, true); }
      });
    });
  }

  /* ----------------------------- announcements ---------------------------- */
  async function announcements(host) {
    var data = await api("/admin/announcements");
    var rows = data.announcements || [];
    var list = rows.map(function (row) {
      return '<div class="list-item"><div class="meta"><strong>' + esc(row.title) + "</strong>" +
        '<small class="muted">' + dt(row.created_at) + "</small>" +
        '<div style="font-size:.84rem;color:#ccc;white-space:pre-wrap">' + esc(row.body) + "</div></div>" +
        '<button class="btn sm danger" data-ann-del="' + row.id + '">Delete</button></div>';
    }).join("") || '<div class="empty">No announcements yet.</div>';

    host.innerHTML =
      '<div class="stack"><section class="card"><h2 style="font-size:1rem">Post an announcement</h2>' +
      '<form id="annForm"><label class="field"><span>Title</span><input name="title" required minlength="3"></label>' +
      '<label class="field"><span>Message</span><textarea name="body" rows="3" required minlength="3"></textarea></label>' +
      '<button class="btn primary block" type="submit">Publish announcement</button></form></section>' +
      '<section class="card"><div class="card-head"><h3>Published announcements</h3></div><div class="list">' + list + "</div></section></div>";

    document.getElementById("annForm").addEventListener("submit", async function (event) {
      event.preventDefault();
      var form = event.target;
      try {
        await api("/admin/announcements", { method: "POST", body: { title: form.title.value.trim(), body: form.body.value.trim() } });
        toast("Announcement published.");
        await announcements(host);
      } catch (error) { toast(error.message, true); }
    });
    host.querySelectorAll("[data-ann-del]").forEach(function (button) {
      button.addEventListener("click", async function () {
        if (!(await App.confirm("Delete announcement?", "Students will no longer see this message."))) return;
        try {
          await api("/admin/announcements/" + button.getAttribute("data-ann-del"), { method: "DELETE" });
          await announcements(host);
        } catch (error) { toast(error.message, true); }
      });
    });
  }

  /* -------------------------------- reports -------------------------------- */
  async function reports(host) {
    var data = await api("/admin/reports/performance");
    var subjectsRows = (data.subjects || []).map(function (row) {
      return "<tr><td>" + esc(row.subject) + "</td><td>" + Number(row.attempts) + "</td><td>" +
        (row.average === null || row.average === undefined ? "—" : row.average + "%") + "</td></tr>";
    }).join("");
    var topRows = (data.top_students || []).map(function (row) {
      return "<tr><td>" + esc(row.name) + "</td><td>" + esc(row.email) + "</td><td>" + Number(row.attempts) + "</td><td>" +
        (row.average === null || row.average === undefined ? "—" : row.average + "%") + "</td></tr>";
    }).join("");

    host.innerHTML =
      '<div class="stack"><section class="card"><h2 style="font-size:1rem">Performance by subject</h2>' +
      '<div class="table-wrap"><table><thead><tr><th>Subject</th><th>Attempts</th><th>Average</th></tr></thead>' +
      "<tbody>" + (subjectsRows || '<tr><td colspan="3">No attempts recorded yet.</td></tr>') + "</tbody></table></div></section>" +
      '<section class="card"><h2 style="font-size:1rem">Top students</h2>' +
      '<div class="table-wrap"><table><thead><tr><th>Student</th><th>Email</th><th>Attempts</th><th>Average</th></tr></thead>' +
      "<tbody>" + (topRows || '<tr><td colspan="4">No student attempts yet.</td></tr>') + "</tbody></table></div></section>" +
      '<section class="card"><h3>Backup</h3><p class="muted" style="font-size:.8rem">Download a JSON snapshot of platform records for safekeeping.</p>' +
      '<button class="btn block" id="backupBtn">Download backup</button></section></div>';

    document.getElementById("backupBtn").addEventListener("click", async function () {
      try {
        var snapshot = await api("/admin/backup");
        var blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: "application/json" });
        var url = URL.createObjectURL(blob);
        var link = document.createElement("a");
        link.href = url;
        link.download = "utme-advantage-backup-" + new Date().toISOString().slice(0, 10) + ".json";
        link.click();
        setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
        toast("Backup downloaded.");
      } catch (error) { toast(error.message, true); }
    });
  }

  /* ------------------------------ activity log ----------------------------- */
  async function activity(host) {
    var data = await api("/admin/audit?limit=120");
    var rows = data.activity || [];
    var list = rows.map(function (row) {
      return '<div class="list-item"><div class="meta"><strong>' + esc(label(row.action)) + "</strong>" +
        '<small class="muted">' + esc(row.actor_email) + " · " + dt(row.created_at) + "</small>" +
        (row.details ? '<small class="muted" style="white-space:normal">' + esc(row.details) + "</small>" : "") + "</div></div>";
    }).join("") || '<div class="empty">No activity recorded yet.</div>';
    host.innerHTML = '<section class="card"><div class="card-head"><h3>Administrator activity</h3></div><div class="list">' + list + "</div></section>";
  }
})();
