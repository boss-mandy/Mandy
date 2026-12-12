/* THE UTME ADVANTAGE — Administrator application.
   Separate, secure control centre that talks to the same backend (/api/admin)
   and the same database as the student app. Sidebar layout, 14 sections. */
(function () {
  "use strict";

  var TOKEN_KEY = "utme_admin_token";
  var root = document.getElementById("root");
  var state = { token: localStorage.getItem(TOKEN_KEY) || "", user: null, data: {} };
  var current = "dashboard";

  var SECTIONS = [
    ["dashboard", "Dashboard", "📊", "Overview"],
    ["questions", "Question Bank", "📝", "Content"],
    ["subjects", "Subjects & Topics", "🗂️", "Content"],
    ["exams", "CBT Management", "🧪", "Content"],
    ["results", "Examination Results", "🏁", "Content"],
    ["students", "Student Management", "👥", "People"],
    ["pdfs", "PDF & Learning Materials", "📚", "Learning"],
    ["videos", "Video Management", "🎬", "Learning"],
    ["knowledge", "AI Knowledge Centre", "🤖", "Learning"],
    ["announcements", "Announcements", "📣", "Communication"],
    ["payments", "Payments & Subscriptions", "💳", "Commerce"],
    ["analytics", "Analytics & Reports", "📈", "Insight"],
    ["settings", "Application Settings", "⚙️", "System"],
    ["audit", "Audit Logs", "🕘", "System"]
  ];

  /* --------------------------------- helpers -------------------------------- */
  function esc(v) {
    return String(v === undefined || v === null ? "" : v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function rowsOf(data) {
    if (!data) return [];
    var keys = ["rows", "students", "users", "subjects", "topics", "questions", "exams", "submissions",
      "pdfs", "documents", "videos", "announcements", "payments", "activity", "results", "items", "list"];
    for (var i = 0; i < keys.length; i++) if (Array.isArray(data[keys[i]])) return data[keys[i]];
    for (var k in data) if (Array.isArray(data[k])) return data[k];
    return [];
  }
  function dt(v) {
    if (!v) return "—";
    var d = new Date(v);
    if (isNaN(d.getTime())) { var n = Number(v); if (!isFinite(n)) return String(v); d = new Date(n); }
    return d.toLocaleDateString("en-NG", { day: "2-digit", month: "short", year: "numeric" }) +
      " · " + d.toLocaleTimeString("en-NG", { hour: "2-digit", minute: "2-digit" });
  }
  function pill(text, kind) { return '<span class="pill ' + (kind || "") + '">' + esc(text) + "</span>"; }
  function toast(message, kind) {
    var box = document.getElementById("toast");
    if (!box) return;
    box.innerHTML = '<div class="notice ' + (kind || "ok") + '">' + esc(message) + "</div>";
    box.scrollIntoView({ block: "nearest" });
    setTimeout(function () { if (box) box.innerHTML = ""; }, 6000);
  }

  async function api(path, options) {
    options = options || {};
    var init = { method: options.method || "GET", headers: {} };
    if (state.token) init.headers.Authorization = "Bearer " + state.token;
    if (options.form) init.body = options.form;
    else if (options.body !== undefined) {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(options.body);
    }
    var response = await fetch("/api" + path, init);
    var text = await response.text();
    var data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = { raw: text }; }
    if (!response.ok) {
      var error = new Error((data && (data.error || data.message)) || "Request failed (" + response.status + ")");
      error.status = response.status;
      error.data = data;
      throw error;
    }
    return data || {};
  }

  /* ---------------------------------- auth ---------------------------------- */
  function authScreen(mode, message) {
    var setup = mode === "setup";
    root.innerHTML =
      '<div class="auth-wrap"><div class="auth-card">' +
      '<div class="row" style="margin-bottom:.8rem"><div class="side-brand" style="padding:0">' +
      '<div class="mark">UTME</div><div><strong>The UTME Advantage</strong>' +
      "<span>Administration</span></div></div></div>" +
      "<h1>" + (setup ? "Create administrator" : "Administrator sign-in") + "</h1>" +
      '<p class="hint">' + (setup
        ? "No administrator exists yet. Create the first administrator account for this platform."
        : "This area is restricted to administrators. Students sign in on the main application.") + "</p>" +
      '<div id="toast"></div>' +
      (message ? '<div class="notice error">' + esc(message) + "</div>" : "") +
      '<form id="authForm">' +
      (setup ? '<label class="field"><span>Full name</span><input name="name" autocomplete="name" required></label>' : "") +
      '<label class="field"><span>Email address</span><input name="email" type="email" autocomplete="username" required></label>' +
      '<label class="field"><span>Password</span><input name="password" type="password" autocomplete="' +
      (setup ? "new-password" : "current-password") + '" required minlength="' + (setup ? 10 : 1) + '"></label>' +
      '<button class="btn primary block" type="submit">' + (setup ? "Create administrator" : "Sign in") + "</button>" +
      "</form>" +
      '<p class="muted" style="margin-top:.9rem;text-align:center">' +
      (setup ? '<a href="/">← Back to the student application</a>'
        : '<a href="/">← Student application</a>') + "</p>" +
      "</div></div>";

    document.getElementById("authForm").addEventListener("submit", async function (event) {
      event.preventDefault();
      var form = event.target;
      var button = form.querySelector("button");
      button.disabled = true;
      try {
        var body = {
          email: form.email.value.trim(),
          password: form.password.value
        };
        if (setup) body.name = form.name.value.trim();
        var result = await api(setup ? "/auth/setup/admin" : "/auth/login", { method: "POST", body: body });
        state.token = result.token;
        state.user = result.user;
        localStorage.setItem(TOKEN_KEY, state.token);
        boot();
      } catch (error) {
        button.disabled = false;
        toast(error.message, "error");
      }
    });
  }

  /* ---------------------------------- shell --------------------------------- */
  function shell() {
    var groups = {};
    SECTIONS.forEach(function (s) { (groups[s[3]] = groups[s[3]] || []).push(s); });
    var nav = Object.keys(groups).map(function (group) {
      return '<div class="side-group"><div class="cap">' + esc(group) + "</div>" +
        groups[group].map(function (s) {
          return '<button class="nav-item' + (s[0] === current ? " active" : "") + '" data-nav="' + s[0] + '">' +
            '<span class="ic">' + s[2] + "</span><span>" + esc(s[1]) + "</span></button>";
        }).join("") + "</div>";
    }).join("");

    root.innerHTML =
      '<div class="shell">' +
      '<aside class="sidebar" id="sidebar">' +
      '<div class="side-brand"><div class="mark">UTME</div><div><strong>The UTME Advantage</strong>' +
      "<span>Administration</span></div></div>" + nav +
      '<div class="side-group"><button class="nav-item" data-action="logout"><span class="ic">⎋</span>Sign out</button></div>' +
      "</aside>" +
      '<div class="main">' +
      '<header class="topbar">' +
      '<button class="icon-btn only-mobile" data-action="toggle-nav" aria-label="Open menu">☰</button>' +
      "<h1 id=\"pageTitle\">Dashboard</h1><div class=\"spacer\"></div>" +
      '<span class="muted" style="font-size:.76rem">' + esc(state.user ? state.user.email : "") + "</span>" +
      '<a class="icon-btn" href="/" title="Student application">↗</a>' +
      "</header>" +
      '<main class="content" id="view"></main>' +
      "</div></div>" +
      '<div id="toast"></div>';

    root.addEventListener("click", async function (event) {
      var navBtn = event.target.closest("[data-nav]");
      if (navBtn) {
        document.body.classList.remove("nav-open");
        go(navBtn.getAttribute("data-nav"));
        return;
      }
      var actionBtn = event.target.closest("[data-action]");
      if (!actionBtn) return;
      var action = actionBtn.getAttribute("data-action");
      if (action === "toggle-nav") { document.body.classList.toggle("nav-open"); return; }
      if (action === "logout") {
        state.token = ""; state.user = null;
        localStorage.removeItem(TOKEN_KEY);
        authScreen("login");
        return;
      }
      var handler = actions[action];
      if (handler) {
        event.preventDefault();
        await handler(actionBtn, event);
      }
    });
  }

  function go(section) {
    current = SECTIONS.some(function (s) { return s[0] === section; }) ? section : "dashboard";
    if (location.hash !== "#" + current) location.hash = current;
    var meta = SECTIONS.filter(function (s) { return s[0] === current; })[0];
    var title = document.getElementById("pageTitle");
    if (title) title.textContent = meta[1];
    document.querySelectorAll(".nav-item").forEach(function (btn) {
      btn.classList.toggle("active", btn.getAttribute("data-nav") === current);
    });
    render[current]();
  }

  function view(html) { document.getElementById("view").innerHTML = html; }
  function loading(label) { view('<div class="card"><p class="sub">Loading ' + esc(label) + "…</p></div>"); }
  function fail(error) {
    view('<div class="card"><h2>Could not load this section</h2><p class="sub">' + esc(error.message) + "</p>" +
      '<div class="quick" style="margin-top:.7rem"><button class="btn" data-action="reload">Try again</button></div></div>');
  }

  /* ---------------------------------- modal --------------------------------- */
  var modalHost = null;
  function openModal(title, bodyHtml, footHtml) {
    closeModal();
    modalHost = document.createElement("div");
    modalHost.className = "modal-back";
    modalHost.innerHTML = '<div class="modal"><h2>' + esc(title) + "</h2>" + bodyHtml +
      '<div class="foot">' + (footHtml || '<button class="btn" data-action="close-modal">Close</button>') + "</div></div>";
    document.body.appendChild(modalHost);
    modalHost.addEventListener("click", function (event) {
      if (event.target === modalHost) closeModal();
    });
  }
  function closeModal() {
    if (modalHost && modalHost.parentNode) modalHost.parentNode.removeChild(modalHost);
    modalHost = null;
  }
  function confirmDialog(title, message, confirmLabel, run) {
    openModal(title, '<p class="sub">' + esc(message) + "</p>",
      '<button class="btn" data-action="close-modal">Cancel</button>' +
      '<button class="btn danger" id="confirmYes">' + esc(confirmLabel) + "</button>");
    document.getElementById("confirmYes").addEventListener("click", async function () {
      this.disabled = true;
      try { await run(); closeModal(); } catch (error) { toast(error.message, "error"); this.disabled = false; }
    });
  }

  /* --------------------------------- charts --------------------------------- */
  function barChart(series, key) {
    if (!series || !series.length) return '<p class="muted">No data yet.</p>';
    var max = Math.max.apply(null, series.map(function (p) { return num(p[key]); }).concat([1]));
    return '<div class="bars">' + series.map(function (p) {
      var h = Math.max(2, Math.round((num(p[key]) / max) * 100));
      return '<div class="bar" style="height:' + h + '%" title="' + esc(p.label + ": " + num(p[key])) + '"></div>';
    }).join("") + "</div>" +
      '<div class="bar-labels">' + series.map(function (p) { return "<span>" + esc(p.label) + "</span>"; }).join("") + "</div>";
  }
  function hBars(items, labelKey, valueKey, suffix) {
    if (!items || !items.length) return '<p class="muted">No data yet.</p>';
    var max = Math.max.apply(null, items.map(function (i) { return num(i[valueKey]); }).concat([1]));
    return items.map(function (item) {
      var pct = Math.round((num(item[valueKey]) / max) * 100);
      return '<div class="hbar"><div class="lbl"><span>' + esc(item[labelKey]) + "</span><span>" +
        esc(num(item[valueKey]) + (suffix || "")) + '</span></div><div class="track"><div class="fill" style="width:' +
        pct + '%"></div></div></div>';
    }).join("");
  }

  /* -------------------------------- dashboard ------------------------------- */
  var render = {};

  render.dashboard = async function () {
    loading("the dashboard");
    try {
      var results = await Promise.all([
        api("/admin/stats").catch(function () { return {}; }),
        api("/admin/analytics").catch(function () { return {}; }),
        api("/admin/submissions?limit=6").catch(function () { return {}; }),
        api("/admin/audit?limit=8").catch(function () { return {}; })
      ]);
      var stats = results[0].stats || {};
      var analytics = results[1];
      var totals = analytics.totals || {};
      var submissions = rowsOf(results[2]);
      var activity = rowsOf(results[3]);

      var cards = [
        ["Registered students", totals.students !== undefined ? totals.students : stats.total_students, ""],
        ["Active students", totals.active !== undefined ? totals.active : stats.active_students, "green"],
        ["Examinations", totals.exams !== undefined ? totals.exams : stats.total_exams, ""],
        ["Published exams", totals.published_exams !== undefined ? totals.published_exams : stats.published_exams, "green"],
        ["Questions", totals.questions !== undefined ? totals.questions : stats.total_questions, ""],
        ["Submitted attempts", totals.attempts !== undefined ? totals.attempts : stats.total_attempts, "orange"]
      ];

      view(
        '<div class="stat-grid">' + cards.map(function (c) {
          return '<div class="stat ' + c[2] + '"><b>' + esc(num(c[1])) + "</b><span>" + esc(c[0]) + "</span></div>";
        }).join("") + "</div>" +
        '<div class="card"><h2>Quick actions</h2><div class="quick">' +
        '<button class="btn primary" data-nav="questions">＋ Add Question</button>' +
        '<button class="btn" data-nav="exams">＋ Create Examination</button>' +
        '<button class="btn" data-nav="pdfs">＋ Upload PDF</button>' +
        '<button class="btn" data-nav="students">＋ Students</button>' +
        '<button class="btn accent" data-nav="announcements">＋ Publish Announcement</button>' +
        "</div></div>" +
        '<div class="card"><h2>Student registration trend</h2><p class="sub">New accounts per week, last 8 weeks.</p>' +
        barChart(analytics.registrations, "registrations") + "</div>" +
        '<div class="card"><h2>Subject performance</h2><p class="sub">Average score per subject from submitted attempts.</p>' +
        hBars(analytics.subject_performance, "subject", "average", "%") + "</div>" +
        '<div class="card"><h2>Score distribution</h2><p class="sub">How submitted attempts are spread.</p>' +
        barChart(analytics.score_distribution, "count") + "</div>" +
        '<div class="card"><h2>Recent submissions</h2>' +
        (submissions.length ? '<div class="table-wrap"><table><thead><tr><th>Student</th><th>Examination</th>' +
          "<th>Score</th><th>Submitted</th></tr></thead><tbody>" + submissions.map(function (s) {
            return "<tr><td>" + esc(s.student || s.name || s.user_name || "Student") + "</td><td>" +
              esc(s.exam || s.exam_title || s.title || "—") + "</td><td>" +
              esc(num(s.score) + " / " + num(s.total)) + "</td><td>" + esc(dt(s.submitted_at || s.updated_at)) + "</td></tr>";
          }).join("") + "</tbody></table></div>" : '<p class="muted">No submissions yet.</p>') + "</div>" +
        '<div class="card"><h2>Recent administrator activity</h2>' +
        (activity.length ? activity.map(function (a) {
          return '<div class="row between" style="border-bottom:1px solid #333;padding:.4rem 0">' +
            '<span class="muted">' + esc(a.action || a.event || "activity") + " · " + esc(a.detail || "") + "</span>" +
            '<span class="mono">' + esc(dt(a.created_at)) + "</span></div>";
        }).join("") : '<p class="muted">No activity recorded yet.</p>') + "</div>"
      );
    } catch (error) { fail(error); }
  };

  /* --------------------------------- questions ------------------------------ */
  function subjectOptions(subjects, selected) {
    return '<option value="">All subjects</option>' + subjects.map(function (s) {
      return '<option value="' + s.id + '"' + (String(selected) === String(s.id) ? " selected" : "") + ">" +
        esc(s.name) + "</option>";
    }).join("");
  }

  render.questions = async function () {
    loading("the question bank");
    try {
      var [bank, subjectData] = await Promise.all([
        api("/admin/questions?limit=100"),
        api("/admin/subjects").catch(function () { return { subjects: [] }; })
      ]);
      state.data.subjects = rowsOf(subjectData);
      var questions = rowsOf(bank);
      view(
        '<div class="card"><div class="row between"><div class="grow"><h2>Question bank</h2>' +
        '<p class="sub">' + questions.length + " question(s) loaded. Filter, preview, edit or import.</p></div>" +
        '<div class="quick"><button class="btn primary" data-action="question-new">＋ Add question</button>' +
        '<button class="btn" data-action="question-import">Bulk import</button></div></div>' +
        '<div class="row" style="margin-top:.7rem">' +
        '<select class="field grow" id="qSubject" style="margin:0">' + subjectOptions(state.data.subjects) + "</select>" +
        '<select class="field" id="qDifficulty" style="margin:0"><option value="">Any difficulty</option>' +
        '<option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option></select>' +
        '<input class="field grow" id="qSearch" placeholder="Search question text…" style="margin:0">' +
        "</div></div>" +
        '<div id="qList" class="card"></div>'
      );
      var draw = function () {
        var subjectId = document.getElementById("qSubject").value;
        var difficulty = document.getElementById("qDifficulty").value;
        var term = document.getElementById("qSearch").value.toLowerCase();
        var filtered = questions.filter(function (q) {
          if (subjectId && String(q.subject_id) !== String(subjectId)) return false;
          if (difficulty && String(q.difficulty) !== difficulty) return false;
          if (term && String(q.question || "").toLowerCase().indexOf(term) === -1) return false;
          return true;
        });
        document.getElementById("qList").innerHTML = filtered.length ?
          '<div class="table-wrap"><table><thead><tr><th>Question</th><th>Subject</th><th>Type</th>' +
          "<th>Difficulty</th><th>State</th><th>Actions</th></tr></thead><tbody>" + filtered.map(function (q) {
            return "<tr><td>" + esc(String(q.question || "").slice(0, 90)) +
              (q.image_url ? ' <span class="pill">image</span>' : "") + "</td><td>" +
              esc(q.subject || q.subject_name || "—") + "</td><td>" + esc(q.question_type || "objective") + "</td><td>" +
              esc(q.difficulty || "medium") + "</td><td>" +
              (q.published ? pill("published", "ok") : pill("draft", "warn")) + '</td><td><div class="row">' +
              '<button class="btn sm" data-action="question-preview" data-id="' + esc(q.id) + '">Preview</button>' +
              '<button class="btn sm" data-action="question-edit" data-id="' + esc(q.id) + '">Edit</button>' +
              '<button class="btn sm" data-action="question-duplicate" data-id="' + esc(q.id) + '">Copy</button>' +
              '<button class="btn sm danger" data-action="question-delete" data-id="' + esc(q.id) + '">Delete</button>' +
              "</div></td></tr>";
          }).join("") + "</tbody></table></div>" : '<p class="empty">No questions match this filter.</p>';
      };
      state.data.questions = questions;
      ["qSubject", "qDifficulty"].forEach(function (id) {
        document.getElementById(id).addEventListener("change", draw);
      });
      document.getElementById("qSearch").addEventListener("input", draw);
      draw();
    } catch (error) { fail(error); }
  };

  function questionForm(question) {
    var q = question || {};
    var options = q.options && typeof q.options === "object" ? q.options : {};
    if (Array.isArray(q.options)) {
      options = { A: q.options[0] || "", B: q.options[1] || "", C: q.options[2] || "", D: q.options[3] || "" };
    }
    var correct = String(q.correct_answer || q.correct || "A").toUpperCase().slice(0, 1);
    var body =
      '<label class="field"><span>Subject</span><select name="subject_id">' +
      subjectOptions(state.data.subjects || [], q.subject_id) + "</select></label>" +
      '<label class="field"><span>Question</span><textarea name="question" required>' + esc(q.question || "") + "</textarea></label>" +
      ["A", "B", "C", "D"].map(function (letter) {
        return '<label class="field"><span>Option ' + letter + "</span><input name=\"opt" + letter +
          '" value="' + esc(options[letter] || "") + '"></label>';
      }).join("") +
      '<label class="field"><span>Correct answer</span><select name="correct_answer">' +
      ["A", "B", "C", "D"].map(function (l) {
        return '<option value="' + l + '"' + (l === correct ? " selected" : "") + ">Option " + l + "</option>";
      }).join("") + "</select></label>" +
      '<label class="field"><span>Explanation</span><textarea name="explanation">' + esc(q.explanation || "") + "</textarea></label>" +
      '<div class="row"><label class="field grow"><span>Topic</span><input name="topic" value="' + esc(q.topic || "") + '"></label>' +
      '<label class="field grow"><span>Difficulty</span><select name="difficulty">' +
      ["easy", "medium", "hard"].map(function (d) {
        return '<option value="' + d + '"' + (d === (q.difficulty || "medium") ? " selected" : "") + ">" + d + "</option>";
      }).join("") + "</select></label>" +
      '<label class="field grow"><span>Type</span><select name="question_type">' +
      ["objective", "theory"].map(function (t) {
        return '<option value="' + t + '"' + (t === (q.question_type || "objective") ? " selected" : "") + ">" + t + "</option>";
      }).join("") + "</select></label></div>" +
      '<label class="field"><span>Image or diagram (upload or paste a link)</span>' +
      '<input type="file" accept="image/*" id="qImageFile"><input name="image_url" placeholder="https://… or upload above" value="' +
      (String(q.image_url || "").slice(0, 200)) + '"></label>' +
      '<div id="qImagePreview"></div>' +
      '<label class="field"><span>Published</span><select name="published">' +
      '<option value="1"' + (q.published === false ? "" : " selected") + ">Published</option>" +
      '<option value="0"' + (q.published === false ? " selected" : "") + ">Draft</option></select></label>";

    openModal(question ? "Edit question" : "Add question", '<form id="qForm">' + body + "</form>",
      '<button class="btn" data-action="close-modal">Cancel</button>' +
      '<button class="btn primary" id="qSave">' + (question ? "Save changes" : "Save question") + "</button>");

    var imageInput = document.querySelector('#qForm input[name="image_url"]');
    var preview = document.getElementById("qImagePreview");
    var showPreview = function () {
      preview.innerHTML = imageInput.value
        ? '<img class="img-prev" alt="Question image preview" src="' + esc(imageInput.value) + '">' : "";
    };
    showPreview();
    imageInput.addEventListener("input", showPreview);
    document.getElementById("qImageFile").addEventListener("change", function (event) {
      var file = event.target.files && event.target.files[0];
      if (!file) return;
      if (file.size > 1500000) { toast("Please choose an image smaller than 1.5 MB.", "error"); return; }
      var reader = new FileReader();
      reader.onload = function () { imageInput.value = String(reader.result); showPreview(); };
      reader.readAsDataURL(file);
    });

    document.getElementById("qSave").addEventListener("click", async function () {
      var form = document.getElementById("qForm");
      var button = this;
      button.disabled = true;
      try {
        var payload = {
          subject_id: Number(form.subject_id.value) || undefined,
          question: form.question.value.trim(),
          options: { A: form.optA.value, B: form.optB.value, C: form.optC.value, D: form.optD.value },
          correct_answer: form.correct_answer.value,
          explanation: form.explanation.value,
          topic: form.topic.value,
          difficulty: form.difficulty.value,
          question_type: form.question_type.value,
          image_url: form.image_url.value.trim(),
          published: form.published.value === "1"
        };
        if (!payload.subject_id) throw new Error("Choose the subject for this question.");
        if (question && question.id) await api("/admin/questions/" + question.id, { method: "PATCH", body: payload });
        else await api("/admin/questions", { method: "POST", body: payload });
        closeModal();
        toast(question ? "Question updated." : "Question saved.");
        render.questions();
      } catch (error) { toast(error.message, "error"); button.disabled = false; }
    });
  }

  /* --------------------------------- subjects ------------------------------- */
  render.subjects = async function () {
    loading("subjects and topics");
    try {
      var subjectData = await api("/admin/subjects");
      var subjects = rowsOf(subjectData);
      state.data.subjects = subjects;
      view(
        '<div class="card"><div class="row between"><div class="grow"><h2>Subjects</h2>' +
        '<p class="sub">' + subjects.length + " subject(s). Topics organise questions under each subject.</p></div>" +
        '<button class="btn primary" data-action="subject-new">＋ Add subject</button></div></div>' +
        '<div class="card">' + (subjects.length ? '<div class="table-wrap"><table><thead><tr><th>Subject</th>' +
          "<th>Questions</th><th>Actions</th></tr></thead><tbody>" + subjects.map(function (s) {
            return "<tr><td>" + esc(s.name) + "</td><td>" + esc(num(s.question_count)) + '</td><td><div class="row">' +
              '<button class="btn sm" data-action="topic-manage" data-id="' + esc(s.id) + '" data-name="' + esc(s.name) +
              '">Topics</button><button class="btn sm danger" data-action="subject-delete" data-id="' + esc(s.id) +
              '">Delete</button></div></td></tr>';
          }).join("") + "</tbody></table></div>" : '<p class="empty">No subjects yet.</p>') + "</div>"
      );
    } catch (error) { fail(error); }
  };

  /* ---------------------------------- exams --------------------------------- */
  render.exams = async function () {
    loading("examinations");
    try {
      var [examData, subjectData] = await Promise.all([
        api("/admin/exams"),
        api("/admin/subjects").catch(function () { return { subjects: [] }; })
      ]);
      state.data.subjects = rowsOf(subjectData);
      var exams = rowsOf(examData);
      state.data.exams = exams;
      view(
        '<div class="card"><div class="row between"><div class="grow"><h2>Examinations</h2>' +
        '<p class="sub">' + exams.length + " examination(s). Publishing makes an exam available to students.</p></div>" +
        '<button class="btn primary" data-action="exam-new">＋ Create examination</button></div></div>' +
        '<div class="card">' + (exams.length ? '<div class="table-wrap"><table><thead><tr><th>Title</th><th>Subject</th>' +
          "<th>Questions</th><th>Attempts</th><th>Duration</th><th>State</th><th>Results</th><th>Actions</th></tr></thead><tbody>" +
          exams.map(function (e) {
            return "<tr><td>" + esc(e.title) + "</td><td>" + esc(e.subject || "—") + "</td><td>" +
              esc(num(e.fixed_questions || e.question_count)) + "</td><td>" + esc(num(e.attempts)) + "</td><td>" +
              esc(num(e.duration_minutes) + " min") + "</td><td>" +
              (e.published ? pill("published", "ok") : pill("draft", "warn")) + "</td><td>" +
              (e.results_released ? pill("released", "ok") : pill("withheld", "warn")) + '</td><td><div class="row">' +
              '<button class="btn sm" data-action="exam-questions" data-id="' + esc(e.id) + '">Questions</button>' +
              '<button class="btn sm" data-action="exam-toggle" data-id="' + esc(e.id) + '" data-published="' +
              (e.published ? "1" : "0") + '">' + (e.published ? "Unpublish" : "Publish") + "</button>" +
              '<button class="btn sm" data-action="exam-release" data-id="' + esc(e.id) + '" data-released="' +
              (e.results_released ? "1" : "0") + '">' + (e.results_released ? "Withhold results" : "Release results") + "</button>" +
              '<button class="btn sm danger" data-action="exam-delete" data-id="' + esc(e.id) + '">Delete</button>' +
              "</div></td></tr>";
          }).join("") + "</tbody></table></div>" : '<p class="empty">No examinations yet.</p>') + "</div>"
      );
    } catch (error) { fail(error); }
  };

  /* --------------------------------- results -------------------------------- */
  render.results = async function () {
    loading("submissions");
    try {
      var data = await api("/admin/submissions?limit=50");
      var rows = rowsOf(data);
      state.data.submissions = rows;
      view(
        '<div class="card"><h2>Student submissions</h2><p class="sub">' +
        rows.length + " submission(s). Objective scores are marked on the server; theory answers need your marks.</p></div>" +
        '<div class="card">' + (rows.length ? '<div class="table-wrap"><table><thead><tr><th>Student</th><th>Examination</th>' +
          "<th>Objective</th><th>Theory</th><th>Total</th><th>Status</th><th>Submitted</th><th></th></tr></thead><tbody>" +
          rows.map(function (r) {
            return "<tr><td>" + esc(r.student || r.name || "Student") + "<br><span class=\"mono\">" +
              esc(r.reg_number || r.email || "") + "</span></td><td>" + esc(r.exam || r.exam_title || "—") + "</td><td>" +
              esc(num(r.objective_score !== undefined ? r.objective_score : r.score)) + "</td><td>" +
              esc(num(r.theory_score)) + "</td><td>" + esc(num(r.total)) + "</td><td>" +
              pill(r.status || "submitted", String(r.status || "").indexOf("marked") > -1 ? "ok" : "warn") +
              "</td><td>" + esc(dt(r.submitted_at || r.updated_at)) + '</td><td><button class="btn sm" data-action="submission-view" data-id="' +
              esc(r.id) + '">Open</button></td></tr>';
          }).join("") + "</tbody></table></div>" : '<p class="empty">No submissions yet.</p>') + "</div>"
      );
    } catch (error) { fail(error); }
  };

  /* --------------------------------- students ------------------------------- */
  render.students = async function () {
    loading("students");
    try {
      var data = await api("/admin/students?limit=200");
      var students = rowsOf(data);
      state.data.students = students;
      view(
        '<div class="card"><div class="row between"><div class="grow"><h2>Students</h2>' +
        '<p class="sub">' + students.length + " registered account(s).</p></div>" +
        '<button class="btn" data-action="export-students">Export CSV</button></div>' +
        '<input class="field" id="sSearch" placeholder="Search name, email or registration number…" style="margin-top:.7rem">' +
        "</div><div id=\"sList\" class=\"card\"></div>"
      );
      var draw = function () {
        var term = document.getElementById("sSearch").value.toLowerCase();
        var filtered = students.filter(function (s) {
          return !term || [s.name, s.email, s.reg_number].join(" ").toLowerCase().indexOf(term) > -1;
        });
        document.getElementById("sList").innerHTML = filtered.length ?
          '<div class="table-wrap"><table><thead><tr><th>Name</th><th>Email</th><th>Registered</th>' +
          "<th>Status</th><th>Actions</th></tr></thead><tbody>" + filtered.map(function (s) {
            var suspended = String(s.status || "").toLowerCase() === "suspended";
            return "<tr><td>" + esc(s.name) + '<br><span class="mono">' + esc(s.reg_number || "") + "</span></td><td>" +
              esc(s.email) + "</td><td>" + esc(dt(s.created_at)) + "</td><td>" +
              (suspended ? pill("suspended", "bad") : pill(s.status || "active", "ok")) + '</td><td><div class="row">' +
              '<button class="btn sm" data-action="student-history" data-id="' + esc(s.id) + '">History</button>' +
              '<button class="btn sm ' + (suspended ? "" : "danger") + '" data-action="student-status" data-id="' +
              esc(s.id) + '" data-next="' + (suspended ? "active" : "suspended") + '">' +
              (suspended ? "Reactivate" : "Suspend") + "</button></div></td></tr>";
          }).join("") + "</tbody></table></div>" : '<p class="empty">No students match that search.</p>';
      };
      document.getElementById("sSearch").addEventListener("input", draw);
      draw();
    } catch (error) { fail(error); }
  };

  /* ----------------------------------- pdfs --------------------------------- */
  render.pdfs = async function () {
    loading("learning materials");
    try {
      var [pdfData, subjectData] = await Promise.all([
        api("/admin/pdfs"),
        api("/admin/subjects").catch(function () { return { subjects: [] }; })
      ]);
      state.data.subjects = rowsOf(subjectData);
      var pdfs = rowsOf(pdfData);
      view(
        '<div class="card"><h2>Upload learning material</h2><p class="sub">PDF files are text-extracted, split into ' +
        "searchable sections and offered to the AI tutor.</p>" +
        '<form id="pdfForm" style="margin-top:.7rem">' +
        '<label class="field"><span>Title</span><input name="title" required></label>' +
        '<div class="row"><label class="field grow"><span>Subject</span><select name="subject_id">' +
        subjectOptions(state.data.subjects) + '</select></label>' +
        '<label class="field grow"><span>Topic</span><input name="topic"></label>' +
        '<label class="field grow"><span>Category</span><input name="category" placeholder="Textbook, revision…"></label></div>' +
        '<label class="field"><span>Description</span><textarea name="description"></textarea></label>' +
        '<label class="field"><span>PDF files (up to 10)</span><input type="file" name="files" accept="application/pdf" multiple required></label>' +
        '<button class="btn primary" type="submit">Upload</button></form></div>' +
        '<div class="card"><h2>Documents</h2>' + (pdfs.length ? '<div class="table-wrap"><table><thead><tr>' +
          "<th>Title</th><th>Subject</th><th>Pages</th><th>Status</th><th>Actions</th></tr></thead><tbody>" +
          pdfs.map(function (p) {
            return "<tr><td>" + esc(p.title) + "</td><td>" + esc(p.subject || "—") + "</td><td>" + esc(num(p.pages)) +
              "</td><td>" + (String(p.status) === "published" ? pill("published", "ok") : pill(p.status || "draft", "warn")) +
              '</td><td><div class="row">' +
              '<a class="btn sm" href="/api/admin/pdfs/' + esc(p.id) + '/file" target="_blank" rel="noopener">Preview</a>' +
              '<button class="btn sm" data-action="pdf-toggle" data-id="' + esc(p.id) + '" data-status="' +
              (String(p.status) === "published" ? "published" : "draft") + '">' +
              (String(p.status) === "published" ? "Unpublish" : "Publish") + "</button>" +
              '<button class="btn sm" data-action="pdf-reindex" data-id="' + esc(p.id) + '">Re-process</button>' +
              '<button class="btn sm danger" data-action="pdf-delete" data-id="' + esc(p.id) + '">Delete</button>' +
              "</div></td></tr>";
          }).join("") + "</tbody></table></div>" : '<p class="empty">No documents uploaded yet.</p>') + "</div>"
      );
      document.getElementById("pdfForm").addEventListener("submit", async function (event) {
        event.preventDefault();
        var form = event.target;
        var button = form.querySelector("button");
        button.disabled = true;
        try {
          var body = new FormData();
          body.append("title", form.title.value.trim());
          if (form.subject_id.value) body.append("subject_id", form.subject_id.value);
          body.append("topic", form.topic.value);
          body.append("category", form.category.value);
          body.append("description", form.description.value);
          body.append("published", "1");
          Array.prototype.forEach.call(form.files.files, function (file) { body.append("files", file); });
          var result = await api("/admin/pdfs", { method: "POST", form: body });
          toast(result.message || "Upload complete.");
          render.pdfs();
        } catch (error) { toast(error.message, "error"); button.disabled = false; }
      });
    } catch (error) { fail(error); }
  };

  /* ---------------------------------- videos -------------------------------- */
  render.videos = async function () {
    loading("videos");
    try {
      var [videoData, subjectData] = await Promise.all([
        api("/admin/videos"),
        api("/admin/subjects").catch(function () { return { subjects: [] }; })
      ]);
      state.data.subjects = rowsOf(subjectData);
      var videos = rowsOf(videoData);
      view(
        '<div class="card"><div class="row between"><div class="grow"><h2>Video lessons</h2>' +
        '<p class="sub">Link lessons from YouTube or another platform, then publish them for students.</p></div>' +
        '<button class="btn primary" data-action="video-new">＋ Add video</button></div></div>' +
        '<div class="card">' + (videos.length ? '<div class="table-wrap"><table><thead><tr><th>Title</th><th>Subject</th>' +
          "<th>Playlist</th><th>State</th><th>Actions</th></tr></thead><tbody>" + videos.map(function (v) {
            return "<tr><td>" + esc(v.title) + '<br><span class="mono">' + esc(String(v.url).slice(0, 48)) +
              "</span></td><td>" + esc(v.subject || "—") + "</td><td>" + esc(v.playlist || "—") + "</td><td>" +
              (v.status === "published" ? pill("published", "ok") : pill("draft", "warn")) + '</td><td><div class="row">' +
              '<a class="btn sm" href="' + esc(v.url) + '" target="_blank" rel="noopener">Open</a>' +
              '<button class="btn sm" data-action="video-toggle" data-id="' + esc(v.id) + '" data-status="' +
              esc(v.status) + '">' + (v.status === "published" ? "Unpublish" : "Publish") + "</button>" +
              '<button class="btn sm danger" data-action="video-delete" data-id="' + esc(v.id) + '">Delete</button>' +
              "</div></td></tr>";
          }).join("") + "</tbody></table></div>" : '<p class="empty">No videos added yet.</p>') + "</div>"
      );
    } catch (error) { fail(error); }
  };

  /* -------------------------------- knowledge ------------------------------- */
  render.knowledge = async function () {
    loading("the AI knowledge centre");
    try {
      var data = await api("/admin/ai/knowledge");
      var docs = rowsOf(data);
      view(
        '<div class="card"><h2>AI knowledge centre</h2><p class="sub">These documents feed the student AI tutor through ' +
        "retrieval-augmented generation. A document with sections indexed is searchable by the tutor.</p>" +
        (data.ai_configured ? '<div class="notice ok">An AI provider key is configured.</div>'
          : '<div class="notice info">No AI provider key is configured yet. Uploaded documents are still processed and ' +
            "stored, but tutor answers stay disabled until a provider key is added in Settings.</div>") + "</div>" +
        '<div class="card">' + (docs.length ? '<div class="table-wrap"><table><thead><tr><th>Document</th><th>Subject</th>' +
          "<th>Sections</th><th>Processing</th><th>Actions</th></tr></thead><tbody>" + docs.map(function (d) {
            var chunks = num(d.chunks);
            return "<tr><td>" + esc(d.title) + "</td><td>" + esc(d.subject || "—") + "</td><td>" + esc(chunks) +
              "</td><td>" + (chunks > 0 ? pill("processed", "ok") : pill("pending", "warn")) + '</td><td><div class="row">' +
              '<button class="btn sm" data-action="pdf-reindex" data-id="' + esc(d.id) + '">Retry processing</button>' +
              '<a class="btn sm" href="/api/admin/pdfs/' + esc(d.id) + '/file" target="_blank" rel="noopener">Preview</a>' +
              "</div></td></tr>";
          }).join("") + "</tbody></table></div>" : '<p class="empty">No documents uploaded yet.</p>') + "</div>"
      );
    } catch (error) { fail(error); }
  };

  /* ------------------------------ announcements ----------------------------- */
  render.announcements = async function () {
    loading("announcements");
    try {
      var data = await api("/admin/announcements");
      var items = rowsOf(data);
      view(
        '<div class="card"><h2>New announcement</h2>' +
        '<form id="annForm" style="margin-top:.6rem">' +
        '<label class="field"><span>Title</span><input name="title" required></label>' +
        '<label class="field"><span>Message</span><textarea name="body" required></textarea></label>' +
        '<button class="btn primary" type="submit">Publish announcement</button></form></div>' +
        '<div class="card"><h2>Published</h2>' + (items.length ? items.map(function (a) {
          return '<div style="border-bottom:1px solid #333;padding:.6rem 0"><div class="row between">' +
            "<strong>" + esc(a.title) + '</strong><span class="mono">' + esc(dt(a.created_at)) + "</span></div>" +
            '<p class="sub">' + esc(a.body || a.message || "") + "</p>" +
            '<button class="btn sm danger" data-action="announcement-delete" data-id="' + esc(a.id) + '">Delete</button></div>';
        }).join("") : '<p class="empty">No announcements yet.</p>') + "</div>"
      );
      document.getElementById("annForm").addEventListener("submit", async function (event) {
        event.preventDefault();
        var form = event.target;
        var button = form.querySelector("button");
        button.disabled = true;
        try {
          await api("/admin/announcements", {
            method: "POST",
            body: { title: form.title.value.trim(), body: form.body.value.trim() }
          });
          toast("Announcement published.");
          render.announcements();
        } catch (error) { toast(error.message, "error"); button.disabled = false; }
      });
    } catch (error) { fail(error); }
  };

  /* --------------------------------- payments ------------------------------- */
  render.payments = async function () {
    loading("subscriptions");
    try {
      var [payData, studentData] = await Promise.all([
        api("/admin/payments"),
        api("/admin/students?limit=200").catch(function () { return {}; })
      ]);
      state.data.students = rowsOf(studentData);
      var payments = rowsOf(payData);
      view(
        '<div class="card"><h2>Subscriptions</h2><p class="sub">No online payment provider is connected. Record a ' +
        "payment only after you have verified its reference with the provider — nothing is marked paid automatically.</p>" +
        '<div class="row" style="margin-top:.6rem"><button class="btn primary" data-action="payment-new">＋ Record payment</button></div></div>' +
        '<div class="card">' + (payments.length ? '<div class="table-wrap"><table><thead><tr><th>Student</th><th>Plan</th>' +
          "<th>Reference</th><th>Amount</th><th>Expires</th><th>Status</th><th>Actions</th></tr></thead><tbody>" +
          payments.map(function (p) {
            return "<tr><td>" + esc(p.student || "—") + "</td><td>" + esc(p.plan) + '</td><td><span class="mono">' +
              esc(p.reference) + "</span></td><td>" + esc("₦" + num(p.amount).toLocaleString()) + "</td><td>" +
              esc(p.expires_at ? dt(p.expires_at) : "—") + "</td><td>" +
              (p.status === "active" ? pill("active", "ok") : pill(p.status || "pending", "warn")) +
              '</td><td><button class="btn sm" data-action="payment-verify" data-id="' + esc(p.id) + '" data-status="' +
              esc(p.status) + '">' + (p.status === "active" ? "Mark pending" : "Mark verified") + "</button></td></tr>";
          }).join("") + "</tbody></table></div>" : '<p class="empty">No payments recorded.</p>') + "</div>"
      );
    } catch (error) { fail(error); }
  };

  /* --------------------------------- analytics ------------------------------ */
  render.analytics = async function () {
    loading("analytics");
    try {
      var data = await api("/admin/analytics");
      var totals = data.totals || {};
      view(
        '<div class="stat-grid">' + [
          ["Students", totals.students], ["Submitted attempts", totals.attempts],
          ["Questions", totals.questions], ["Published questions", totals.published_questions],
          ["Examinations", totals.exams], ["Published exams", totals.published_exams]
        ].map(function (c) {
          return '<div class="stat"><b>' + esc(num(c[1])) + "</b><span>" + esc(c[0]) + "</span></div>";
        }).join("") + "</div>" +
        '<div class="card"><div class="row between"><h2>Registration trend</h2>' +
        '<button class="btn sm" data-action="export-report">Export report (CSV)</button></div>' +
        barChart(data.registrations, "registrations") + "</div>" +
        '<div class="card"><h2>Subject performance</h2>' + hBars(data.subject_performance, "subject", "average", "%") + "</div>" +
        '<div class="card"><h2>Score distribution</h2>' + barChart(data.score_distribution, "count") + "</div>" +
        '<div class="card"><h2>Examination participation</h2>' + hBars(data.participation, "title", "attempts") + "</div>" +
        '<div class="card"><h2>Question bank by difficulty</h2><div class="row">' +
        pill("Easy " + num(data.difficulty && data.difficulty.easy)) +
        pill("Medium " + num(data.difficulty && data.difficulty.medium)) +
        pill("Hard " + num(data.difficulty && data.difficulty.hard)) + "</div></div>"
      );
    } catch (error) { fail(error); }
  };

  /* --------------------------------- settings ------------------------------- */
  render.settings = async function () {
    loading("settings");
    try {
      var data = await api("/admin/settings");
      var s = data.settings || {};
      view(
        '<div class="card"><h2>Application settings</h2>' +
        '<p class="sub">These values control registration and examination defaults across the platform.</p>' +
        '<form id="setForm" style="margin-top:.7rem">' +
        '<div class="row"><label class="field grow"><span>Application name</span><input name="app_name" value="' +
        esc(s.app_name) + '"></label><label class="field grow"><span>Support email</span><input name="support_email" value="' +
        esc(s.support_email) + '"></label></div>' +
        '<div class="row"><label class="field grow"><span>Registration open</span><select name="registration_open">' +
        '<option value="1"' + (s.registration_open === "1" ? " selected" : "") + ">Yes</option>" +
        '<option value="0"' + (s.registration_open !== "1" ? " selected" : "") + ">No</option></select></label>" +
        '<label class="field grow"><span>Practice enabled</span><select name="practice_enabled">' +
        '<option value="1"' + (s.practice_enabled === "1" ? " selected" : "") + ">Yes</option>" +
        '<option value="0"' + (s.practice_enabled !== "1" ? " selected" : "") + ">No</option></select></label>" +
        '<label class="field grow"><span>AI tutor enabled</span><select name="tutor_enabled">' +
        '<option value="1"' + (s.tutor_enabled === "1" ? " selected" : "") + ">Yes</option>" +
        '<option value="0"' + (s.tutor_enabled !== "1" ? " selected" : "") + ">No</option></select></label></div>" +
        '<div class="row"><label class="field grow"><span>Default exam duration (minutes)</span><input name="default_exam_minutes" value="' +
        esc(s.default_exam_minutes) + '"></label><label class="field grow"><span>Default question count</span><input name="default_question_count" value="' +
        esc(s.default_question_count) + '"></label><label class="field grow"><span>Pass mark (%)</span><input name="pass_mark" value="' +
        esc(s.pass_mark) + '"></label></div>' +
        '<button class="btn primary" type="submit">Save settings</button></form></div>' +
        '<div class="card"><h2>AI service</h2><p class="sub">' +
        (data.ai_configured
          ? "A provider key is configured for the tutor."
          : "No AI provider key is configured. Add one in Settings → Environment variables; keys are never shown in the browser.") +
        "</p></div>"
      );
      document.getElementById("setForm").addEventListener("submit", async function (event) {
        event.preventDefault();
        var form = event.target;
        var button = form.querySelector("button");
        button.disabled = true;
        try {
          var body = {};
          ["app_name", "support_email", "registration_open", "practice_enabled", "tutor_enabled",
            "default_exam_minutes", "default_question_count", "pass_mark"].forEach(function (k) {
              body[k] = form[k].value;
            });
          await api("/admin/settings", { method: "PATCH", body: body });
          toast("Settings saved.");
        } catch (error) { toast(error.message, "error"); }
        button.disabled = false;
      });
    } catch (error) { fail(error); }
  };

  /* ----------------------------------- audit -------------------------------- */
  render.audit = async function () {
    loading("audit logs");
    try {
      var data = await api("/admin/audit?limit=100");
      var rows = rowsOf(data);
      view('<div class="card"><h2>Administrator activity</h2><p class="sub">' + rows.length +
        " recorded action(s), newest first.</p></div><div class=\"card\">" + (rows.length ?
          '<div class="table-wrap"><table><thead><tr><th>When</th><th>Administrator</th><th>Action</th><th>Detail</th></tr></thead><tbody>' +
          rows.map(function (r) {
            return "<tr><td>" + esc(dt(r.created_at)) + "</td><td>" + esc(r.actor || r.email || r.user || "—") +
              "</td><td>" + esc(r.action || r.event || "—") + "</td><td>" + esc(r.detail || "") + "</td></tr>";
          }).join("") + "</tbody></table></div>" : '<p class="empty">No audit entries yet.</p>') + "</div>");
    } catch (error) { fail(error); }
  };

  /* --------------------------------- actions -------------------------------- */
  var actions = {};

  actions.reload = function () { render[current](); };
  actions["close-modal"] = function () { closeModal(); };

  actions["question-new"] = function () { questionForm(null); };
  actions["question-edit"] = function (btn) {
    var id = btn.getAttribute("data-id");
    var q = (state.data.questions || []).filter(function (x) { return String(x.id) === String(id); })[0];
    if (q) questionForm(q);
  };
  actions["question-preview"] = function (btn) {
    var id = btn.getAttribute("data-id");
    var q = (state.data.questions || []).filter(function (x) { return String(x.id) === String(id); })[0];
    if (!q) return;
    var options = q.options && typeof q.options === "object" ? q.options : {};
    var correct = String(q.correct_answer || "A").toUpperCase();
    openModal("Question preview",
      '<div class="q-preview"><p><strong>' + esc(q.question) + "</strong></p>" +
      (q.image_url ? '<img src="' + esc(q.image_url) + '" alt="Question diagram">' : "") +
      ["A", "B", "C", "D"].map(function (l) {
        if (!options[l]) return "";
        return "<p>" + (l === correct ? "✅ " : "▫️ ") + "<strong>" + l + ".</strong> " + esc(options[l]) + "</p>";
      }).join("") +
      '<p class="sub" style="margin-top:.6rem"><strong>Explanation:</strong> ' + esc(q.explanation || "—") + "</p>" +
      '<p class="muted">' + esc((q.subject || "") + " · " + (q.topic || "no topic") + " · " + (q.difficulty || "medium")) + "</p></div>");
  };
  actions["question-duplicate"] = async function (btn) {
    var id = btn.getAttribute("data-id");
    var q = (state.data.questions || []).filter(function (x) { return String(x.id) === String(id); })[0];
    if (!q) return;
    try {
      await api("/admin/questions", {
        method: "POST",
        body: {
          subject_id: q.subject_id, question: q.question, options: q.options, correct_answer: q.correct_answer,
          explanation: q.explanation, topic: q.topic, difficulty: q.difficulty, question_type: q.question_type,
          image_url: q.image_url, published: false
        }
      });
      toast("Duplicated as a draft.");
      render.questions();
    } catch (error) { toast(error.message, "error"); }
  };
  actions["question-delete"] = function (btn) {
    var id = btn.getAttribute("data-id");
    confirmDialog("Delete question", "This permanently removes the question from the bank.", "Delete", async function () {
      await api("/admin/questions/" + id, { method: "DELETE" });
      toast("Question deleted.");
      render.questions();
    });
  };
  actions["question-import"] = function () {
    openModal("Bulk import questions",
      '<p class="sub">Paste a JSON array or CSV. CSV columns: question, option_a, option_b, option_c, option_d, ' +
      "correct_answer, explanation, subject_id, topic, difficulty.</p>" +
      '<label class="field"><span>Subject for rows without subject_id</span><select id="impSubject">' +
      subjectOptions(state.data.subjects || []) + "</select></label>" +
      '<label class="field"><span>Data</span><textarea id="impData" style="min-height:170px" placeholder="[ { &quot;question&quot;: &quot;…&quot; } ]"></textarea></label>',
      '<button class="btn" data-action="close-modal">Cancel</button><button class="btn primary" id="impGo">Validate &amp; import</button>');
    document.getElementById("impGo").addEventListener("click", async function () {
      var raw = document.getElementById("impData").value.trim();
      var subjectId = document.getElementById("impSubject").value;
      if (!raw) return toast("Paste question data first.", "error");
      var rows = [];
      try {
        if (raw[0] === "[" || raw[0] === "{") {
          var parsed = JSON.parse(raw);
          rows = Array.isArray(parsed) ? parsed : parsed.questions || [];
        } else {
          var lines = raw.split(/\r?\n/).filter(Boolean);
          var header = lines.shift().split(",").map(function (h) { return h.trim().toLowerCase(); });
          rows = lines.map(function (line) {
            var cells = line.split(",");
            var row = {};
            header.forEach(function (key, index) { row[key] = (cells[index] || "").trim(); });
            return row;
          });
        }
      } catch (error) { return toast("That data is not valid JSON: " + error.message, "error"); }

      var prepared = [];
      var invalid = [];
      rows.forEach(function (row, index) {
        var question = String(row.question || row.prompt || "").trim();
        var options = row.options || {
          A: row.option_a || row.a || "", B: row.option_b || row.b || "",
          C: row.option_c || row.c || "", D: row.option_d || row.d || ""
        };
        var correct = String(row.correct_answer || row.correct || "").toUpperCase().slice(0, 1);
        if (!question || !options.A || !options.B || !options.C || !options.D || ["A", "B", "C", "D"].indexOf(correct) === -1) {
          invalid.push("Row " + (index + 1));
          return;
        }
        prepared.push({
          subject_id: Number(row.subject_id || subjectId) || undefined,
          question: question, options: options, correct_answer: correct,
          explanation: row.explanation || "", topic: row.topic || "",
          difficulty: ["easy", "medium", "hard"].indexOf(String(row.difficulty)) > -1 ? row.difficulty : "medium",
          published: false
        });
      });
      if (!prepared.length) return toast("No valid questions found. " + invalid.join(", "), "error");
      try {
        var result = await api("/admin/questions/import", { method: "POST", body: { questions: prepared } });
        closeModal();
        toast((result.message || prepared.length + " question(s) imported.") +
          (invalid.length ? " Skipped: " + invalid.join(", ") : ""));
        render.questions();
      } catch (error) { toast(error.message, "error"); }
    });
  };

  actions["subject-new"] = function () {
    openModal("Add subject",
      '<label class="field"><span>Subject name</span><input id="subName" placeholder="e.g. Literature in English"></label>',
      '<button class="btn" data-action="close-modal">Cancel</button><button class="btn primary" id="subSave">Save subject</button>');
    document.getElementById("subSave").addEventListener("click", async function () {
      var name = document.getElementById("subName").value.trim();
      if (!name) return toast("Enter a subject name.", "error");
      try {
        await api("/admin/subjects", { method: "POST", body: { name: name } });
        closeModal();
        toast("Subject created.");
        render.subjects();
      } catch (error) { toast(error.message, "error"); }
    });
  };
  actions["subject-delete"] = function (btn) {
    var id = btn.getAttribute("data-id");
    confirmDialog("Delete subject", "Subjects that still have questions cannot be deleted.", "Delete", async function () {
      await api("/admin/subjects/" + id, { method: "DELETE" });
      toast("Subject deleted.");
      render.subjects();
    });
  };
  actions["topic-manage"] = async function (btn) {
    var id = btn.getAttribute("data-id");
    var name = btn.getAttribute("data-name");
    try {
      var data = await api("/admin/topics?subject_id=" + encodeURIComponent(id));
      var topics = rowsOf(data);
      openModal(name + " — topics",
        '<div class="row"><input class="field grow" id="topicName" placeholder="New topic name">' +
        '<button class="btn primary" id="topicAdd">Add</button></div>' +
        (topics.length ? topics.map(function (t) {
          return '<div class="row between" style="border-bottom:1px solid #333;padding:.4rem 0">' +
            "<span>" + esc(t.name) + '</span><button class="btn sm danger" data-topic-del="' + esc(t.id) + '">Remove</button></div>';
        }).join("") : '<p class="muted">No topics yet.</p>'));
      document.getElementById("topicAdd").addEventListener("click", async function () {
        var value = document.getElementById("topicName").value.trim();
        if (!value) return;
        try {
          await api("/admin/topics", { method: "POST", body: { subject_id: Number(id), name: value } });
          closeModal();
          actions["topic-manage"](btn);
          toast("Topic added.");
        } catch (error) { toast(error.message, "error"); }
      });
      document.querySelectorAll("[data-topic-del]").forEach(function (del) {
        del.addEventListener("click", async function () {
          try {
            await api("/admin/topics/" + del.getAttribute("data-topic-del"), { method: "DELETE" });
            closeModal();
            actions["topic-manage"](btn);
            toast("Topic removed.");
          } catch (error) { toast(error.message, "error"); }
        });
      });
    } catch (error) { toast(error.message, "error"); }
  };

  actions["exam-new"] = function () {
    var s = state.data.subjects || [];
    openModal("Create examination",
      '<form id="examForm">' +
      '<label class="field"><span>Title</span><input name="title" required></label>' +
      '<div class="row"><label class="field grow"><span>Subject</span><select name="subject_id">' +
      s.map(function (x) { return '<option value="' + x.id + '">' + esc(x.name) + "</option>"; }).join("") +
      '</select></label><label class="field grow"><span>Exam type</span><input name="exam_type" value="JAMB"></label></div>' +
      '<div class="row"><label class="field grow"><span>Duration (minutes)</span><input name="duration_minutes" value="40"></label>' +
      '<label class="field grow"><span>Question count</span><input name="question_count" value="40"></label></div>' +
      '<label class="field"><span>Instructions</span><textarea name="instructions"></textarea></label>' +
      '<label class="field"><span>Publish immediately</span><select name="published"><option value="0">No, keep as draft</option>' +
      '<option value="1">Yes, publish now</option></select></label></form>',
      '<button class="btn" data-action="close-modal">Cancel</button><button class="btn primary" id="examSave">Create</button>');
    document.getElementById("examSave").addEventListener("click", async function () {
      var form = document.getElementById("examForm");
      if (!form.title.value.trim()) return toast("Enter an examination title.", "error");
      try {
        await api("/admin/exams", {
          method: "POST",
          body: {
            title: form.title.value.trim(),
            subject_id: Number(form.subject_id.value),
            exam_type: form.exam_type.value.trim() || "JAMB",
            duration_minutes: Number(form.duration_minutes.value) || 40,
            question_count: Number(form.question_count.value) || 40,
            instructions: form.instructions.value,
            published: form.published.value === "1"
          }
        });
        closeModal();
        toast("Examination created.");
        render.exams();
      } catch (error) { toast(error.message, "error"); }
    });
  };
  actions["exam-toggle"] = async function (btn) {
    var id = btn.getAttribute("data-id");
    var published = btn.getAttribute("data-published") === "1";
    try {
      await api("/admin/exams/" + id, { method: "PATCH", body: { published: !published } });
      toast(published ? "Examination unpublished." : "Examination published.");
      render.exams();
    } catch (error) { toast(error.message, "error"); }
  };
  actions["exam-release"] = async function (btn) {
    var id = btn.getAttribute("data-id");
    var released = btn.getAttribute("data-released") === "1";
    confirmDialog(released ? "Withhold results" : "Release results",
      released ? "Students will no longer see this examination's results."
        : "Students will immediately be able to see their results for this examination.",
      released ? "Withhold" : "Release", async function () {
        await api("/admin/exams/" + id, { method: "PATCH", body: { results_released: !released } });
        toast(released ? "Results withheld." : "Results released.");
        render.exams();
      });
  };
  actions["exam-delete"] = function (btn) {
    var id = btn.getAttribute("data-id");
    confirmDialog("Delete examination", "This removes the examination and its question links.", "Delete", async function () {
      await api("/admin/exams/" + id, { method: "DELETE" });
      toast("Examination deleted.");
      render.exams();
    });
  };
  actions["exam-questions"] = async function (btn) {
    var id = btn.getAttribute("data-id");
    try {
      var [bank, attached] = await Promise.all([
        api("/admin/questions?limit=100"),
        api("/admin/exams/" + id + "/questions").catch(function () { return {}; })
      ]);
      var questions = rowsOf(bank);
      var linked = rowsOf(attached).map(function (q) { return String(q.id); });
      openModal("Attach questions to examination",
        '<p class="sub">' + linked.length + " question(s) already attached. Tick more and save.</p>" +
        '<div style="max-height:320px;overflow:auto;margin-top:.6rem">' + questions.map(function (q) {
          return '<label class="row" style="padding:.3rem 0;border-bottom:1px solid #333">' +
            '<input type="checkbox" value="' + esc(q.id) + '"' + (linked.indexOf(String(q.id)) > -1 ? " checked" : "") + ">" +
            "<span>" + esc(String(q.question || "").slice(0, 90)) + "</span></label>";
        }).join("") + "</div>",
        '<button class="btn" data-action="close-modal">Cancel</button><button class="btn primary" id="attachGo">Attach selected</button>');
      document.getElementById("attachGo").addEventListener("click", async function () {
        var ids = Array.prototype.slice.call(document.querySelectorAll(".modal input[type=checkbox]:checked"))
          .map(function (box) { return Number(box.value); });
        try {
          await api("/admin/exams/" + id + "/questions", { method: "POST", body: { question_ids: ids } });
          closeModal();
          toast("Questions attached.");
          render.exams();
        } catch (error) { toast(error.message, "error"); }
      });
    } catch (error) { toast(error.message, "error"); }
  };

  actions["submission-view"] = async function (btn) {
    var id = btn.getAttribute("data-id");
    try {
      var data = await api("/admin/submissions/" + id);
      var detail = data.submission || data;
      var answers = detail.answers || detail.responses || [];
      var theory = answers.filter(function (a) { return a.question_type === "theory"; });
      openModal("Submission detail",
        '<p class="sub">' + esc(detail.student || detail.name || "Student") + " · " +
        esc(detail.exam || detail.exam_title || "") + "</p>" +
        '<div class="row" style="margin:.5rem 0">' + pill("Objective " + num(detail.objective_score !== undefined ? detail.objective_score : detail.score)) +
        pill("Theory " + num(detail.theory_score)) + pill("Total " + num(detail.total)) + "</div>" +
        (theory.length ? theory.map(function (t) {
          return '<div style="border-top:1px solid #333;padding:.6rem 0"><strong>' + esc(t.question || t.prompt || "Theory question") +
            '</strong><p class="sub">' + esc(t.answer || t.response || "") + '</p>' +
            '<div class="row"><label class="field grow" style="margin:0"><span>Marks</span><input type="number" min="0" data-marks="' +
            esc(t.question_id || t.id) + '" value="' + num(t.marks) + '"></label>' +
            '<label class="field grow" style="margin:0"><span>Comment</span><input data-comment="' +
            esc(t.question_id || t.id) + '" value="' + esc(t.comment || "") + '"></label></div></div>';
        }).join("") : '<p class="muted">No theory answers in this submission.</p>'),
        '<button class="btn" data-action="close-modal">Close</button>' +
        (theory.length ? '<button class="btn primary" id="marksSave">Save marks</button>' : ""));
      var saveBtn = document.getElementById("marksSave");
      if (saveBtn) saveBtn.addEventListener("click", async function () {
        var marks = Array.prototype.slice.call(document.querySelectorAll("[data-marks]")).map(function (input) {
          return {
            question_id: Number(input.getAttribute("data-marks")),
            marks: Number(input.value) || 0,
            comment: (document.querySelector('[data-comment="' + input.getAttribute("data-marks") + '"]') || {}).value || ""
          };
        });
        try {
          await api("/admin/submissions/" + id + "/marks", { method: "POST", body: { marks: marks } });
          closeModal();
          toast("Marks saved.");
          render.results();
        } catch (error) { toast(error.message, "error"); }
      });
    } catch (error) { toast(error.message, "error"); }
  };

  actions["student-status"] = function (btn) {
    var id = btn.getAttribute("data-id");
    var next = btn.getAttribute("data-next");
    confirmDialog(next === "suspended" ? "Suspend account" : "Reactivate account",
      next === "suspended" ? "The student will be blocked from signing in until reactivated."
        : "The student will be able to sign in again.",
      next === "suspended" ? "Suspend" : "Reactivate", async function () {
        await api("/admin/students/" + id, { method: "PATCH", body: { status: next } });
        toast("Student account updated.");
        render.students();
      });
  };
  actions["student-history"] = async function (btn) {
    var id = btn.getAttribute("data-id");
    var student = (state.data.students || []).filter(function (s) { return String(s.id) === String(id); })[0] || {};
    try {
      var data = await api("/admin/submissions?limit=200");
      var mine = rowsOf(data).filter(function (r) { return String(r.user_id || r.student_id) === String(id); });
      openModal((student.name || "Student") + " — examination history",
        mine.length ? '<div class="table-wrap"><table><thead><tr><th>Examination</th><th>Score</th><th>Submitted</th></tr></thead><tbody>' +
          mine.map(function (r) {
            return "<tr><td>" + esc(r.exam || r.exam_title || "—") + "</td><td>" + esc(num(r.score) + " / " + num(r.total)) +
              "</td><td>" + esc(dt(r.submitted_at)) + "</td></tr>";
          }).join("") + "</tbody></table></div>" : '<p class="muted">No submissions recorded for this student.</p>');
    } catch (error) { toast(error.message, "error"); }
  };
  actions["export-students"] = function () {
    var rows = state.data.students || [];
    var csv = [["Name", "Email", "Registration", "Status", "Registered"].join(",")].concat(rows.map(function (s) {
      return [s.name, s.email, s.reg_number, s.status, dt(s.created_at)].map(function (v) {
        return '"' + String(v === undefined || v === null ? "" : v).replace(/"/g, '""') + '"';
      }).join(",");
    })).join("\n");
    download("students.csv", csv);
  };
  actions["export-report"] = async function () {
    try {
      var data = await api("/admin/analytics");
      var lines = [["Metric", "Value"].join(",")];
      Object.keys(data.totals || {}).forEach(function (k) { lines.push([k, data.totals[k]].join(",")); });
      lines.push("");
      lines.push(["Subject", "Attempts", "Average %"].join(","));
      (data.subject_performance || []).forEach(function (s) {
        lines.push([s.subject, s.attempts, s.average].join(","));
      });
      download("platform-report.csv", lines.join("\n"));
    } catch (error) { toast(error.message, "error"); }
  };
  function download(name, content) {
    var blob = new Blob([content], { type: "text/csv;charset=utf-8" });
    var link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = name;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast(name + " downloaded.");
  }

  actions["pdf-toggle"] = async function (btn) {
    var id = btn.getAttribute("data-id");
    var status = btn.getAttribute("data-status");
    try {
      await api("/admin/pdfs/" + id, { method: "PATCH", body: { status: status === "published" ? "draft" : "published" } });
      toast("Document updated.");
      render.pdfs();
    } catch (error) { toast(error.message, "error"); }
  };
  actions["pdf-reindex"] = async function (btn) {
    var id = btn.getAttribute("data-id");
    try {
      var result = await api("/admin/pdfs/" + id + "/reindex", { method: "POST" });
      toast(result.message || "Document re-processed.");
      render[current]();
    } catch (error) { toast(error.message, "error"); }
  };
  actions["pdf-delete"] = function (btn) {
    var id = btn.getAttribute("data-id");
    confirmDialog("Delete document", "The PDF and its indexed sections are removed from the tutor's knowledge.", "Delete", async function () {
      await api("/admin/pdfs/" + id, { method: "DELETE" });
      toast("Document deleted.");
      render.pdfs();
    });
  };

  actions["video-new"] = function () {
    var s = state.data.subjects || [];
    openModal("Add video lesson",
      '<form id="videoForm">' +
      '<label class="field"><span>Title</span><input name="title" required></label>' +
      '<label class="field"><span>Video link</span><input name="url" placeholder="https://youtube.com/watch?v=…" required></label>' +
      '<div class="row"><label class="field grow"><span>Subject</span><select name="subject_id"><option value="">None</option>' +
      s.map(function (x) { return '<option value="' + x.id + '">' + esc(x.name) + "</option>"; }).join("") + "</select></label>" +
      '<label class="field grow"><span>Topic</span><input name="topic"></label>' +
      '<label class="field grow"><span>Playlist</span><input name="playlist"></label></div>' +
      '<label class="field"><span>Description</span><textarea name="description"></textarea></label>' +
      '<label class="field"><span>Publish</span><select name="status"><option value="draft">Save as draft</option>' +
      '<option value="published">Publish now</option></select></label></form>',
      '<button class="btn" data-action="close-modal">Cancel</button><button class="btn primary" id="videoSave">Save video</button>');
    document.getElementById("videoSave").addEventListener("click", async function () {
      var form = document.getElementById("videoForm");
      try {
        await api("/admin/videos", {
          method: "POST",
          body: {
            title: form.title.value.trim(), url: form.url.value.trim(),
            subject_id: form.subject_id.value || null, topic: form.topic.value,
            playlist: form.playlist.value, description: form.description.value, status: form.status.value
          }
        });
        closeModal();
        toast("Video saved.");
        render.videos();
      } catch (error) { toast(error.message, "error"); }
    });
  };
  actions["video-toggle"] = async function (btn) {
    var id = btn.getAttribute("data-id");
    var status = btn.getAttribute("data-status");
    try {
      await api("/admin/videos/" + id, { method: "PATCH", body: { status: status === "published" ? "draft" : "published" } });
      toast("Video updated.");
      render.videos();
    } catch (error) { toast(error.message, "error"); }
  };
  actions["video-delete"] = function (btn) {
    var id = btn.getAttribute("data-id");
    confirmDialog("Delete video", "This removes the video link from the platform.", "Delete", async function () {
      await api("/admin/videos/" + id, { method: "DELETE" });
      toast("Video deleted.");
      render.videos();
    });
  };

  actions["announcement-delete"] = function (btn) {
    var id = btn.getAttribute("data-id");
    confirmDialog("Delete announcement", "Students will no longer see this announcement.", "Delete", async function () {
      await api("/admin/announcements/" + id, { method: "DELETE" });
      toast("Announcement deleted.");
      render.announcements();
    });
  };

  actions["payment-new"] = function () {
    var students = state.data.students || [];
    openModal("Record payment",
      '<p class="sub">Only record a payment after verifying its reference with the payment provider.</p>' +
      '<form id="payForm">' +
      '<label class="field"><span>Student</span><select name="student_id">' +
      students.map(function (s) { return '<option value="' + s.id + '">' + esc(s.name + " — " + s.email) + "</option>"; }).join("") +
      '</select></label>' +
      '<div class="row"><label class="field grow"><span>Plan</span><input name="plan" value="standard"></label>' +
      '<label class="field grow"><span>Amount (₦)</span><input name="amount" type="number" min="0" value="0"></label></div>' +
      '<label class="field"><span>Provider reference</span><input name="reference" required></label>' +
      '<div class="row"><label class="field grow"><span>Starts</span><input name="starts_at" type="date"></label>' +
      '<label class="field grow"><span>Expires</span><input name="expires_at" type="date"></label></div>' +
      '<label class="field"><span>Verified with provider</span><select name="verified"><option value="0">Not yet</option>' +
      '<option value="1">Yes, verified</option></select></label></form>',
      '<button class="btn" data-action="close-modal">Cancel</button><button class="btn primary" id="paySave">Record</button>');
    document.getElementById("paySave").addEventListener("click", async function () {
      var form = document.getElementById("payForm");
      try {
        await api("/admin/payments", {
          method: "POST",
          body: {
            student_id: Number(form.student_id.value), plan: form.plan.value,
            amount: Number(form.amount.value) || 0, reference: form.reference.value.trim(),
            starts_at: form.starts_at.value || null, expires_at: form.expires_at.value || null,
            verified: form.verified.value === "1"
          }
        });
        closeModal();
        toast("Subscription recorded.");
        render.payments();
      } catch (error) { toast(error.message, "error"); }
    });
  };
  actions["payment-verify"] = async function (btn) {
    var id = btn.getAttribute("data-id");
    var status = btn.getAttribute("data-status");
    try {
      await api("/admin/payments/" + id, { method: "PATCH", body: { status: status === "active" ? "pending" : "active" } });
      toast("Subscription updated.");
      render.payments();
    } catch (error) { toast(error.message, "error"); }
  };

  /* ---------------------------------- boot ---------------------------------- */
  async function boot() {
    if (!state.token) {
      try {
        var status = await fetch("/api/auth/setup/status").then(function (r) { return r.json(); });
        if (status && status.needs_setup) return authScreen("setup");
      } catch (error) { /* offline: fall through to the sign-in form */ }
      return authScreen("login");
    }
    try {
      var me = await api("/auth/me");
      state.user = me.user;
      if (!state.user || state.user.role !== "admin") {
        state.token = "";
        localStorage.removeItem(TOKEN_KEY);
        return authScreen("login", "This account is not an administrator.");
      }
    } catch (error) {
      state.token = "";
      localStorage.removeItem(TOKEN_KEY);
      return authScreen("login", error.status === 401 ? "Your session expired. Sign in again." : error.message);
    }
    shell();
    window.addEventListener("hashchange", function () {
      var name = (location.hash || "").replace("#", "");
      if (name && name !== current) go(name);
    });
    go((location.hash || "").replace("#", "") || "dashboard");
  }

  boot();
})();
