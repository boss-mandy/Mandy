/* THE UTME ADVANTAGE — Administrator application (separate from the student app).
   Same colours and type as the original HTML design, arranged as a control centre:
   top bar + section tabs + workspace panels. Talks to the same backend (/api/admin). */
(function () {
  "use strict";

  var TOKEN_KEY = "utme_admin_token";
  var root = document.getElementById("root");
  var state = { token: localStorage.getItem(TOKEN_KEY) || "", user: null, tab: "overview", cache: {} };

  var TABS = [
    ["overview", "Overview"],
    ["students", "Students"],
    ["subjects", "Subjects & topics"],
    ["questions", "Question bank"],
    ["exams", "Examinations"],
    ["submissions", "Submissions"],
    ["pdfs", "PDF library"],
    ["announcements", "Announcements"],
    ["reports", "Reports"],
    ["audit", "Activity log"]
  ];

  /* --------------------------------- helpers -------------------------------- */
  function esc(value) {
    return String(value === null || value === undefined ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function fmt(n) {
    if (n === null || n === undefined || n === "") return "0";
    var num = Number(n);
    return isNaN(num) ? String(n) : num.toLocaleString("en-NG");
  }
  function dt(value) {
    if (!value) return "—";
    var d = new Date(value);
    return isNaN(d.getTime()) ? String(value) : d.toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" });
  }
  function label(key) {
    return String(key || "").replace(/_/g, " ").replace(/\b\w/g, function (c) { return c.toUpperCase(); });
  }
  function toast(message, bad) {
    var host = document.getElementById("toasts");
    if (!host) return;
    var node = document.createElement("div");
    node.className = "toast" + (bad ? " bad" : "");
    node.textContent = message;
    host.appendChild(node);
    setTimeout(function () { node.remove(); }, 4200);
  }
  function setToken(value) {
    state.token = value || "";
    if (value) localStorage.setItem(TOKEN_KEY, value);
    else localStorage.removeItem(TOKEN_KEY);
  }

  async function api(path, options) {
    options = options || {};
    var init = { method: options.method || "GET", headers: {} };
    if (state.token) init.headers.Authorization = "Bearer " + state.token;
    if (options.body instanceof FormData) init.body = options.body;
    else if (options.body) {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(options.body);
    }
    var response = await fetch("/api" + path, init);
    var data = null;
    var type = response.headers.get("content-type") || "";
    if (type.indexOf("application/json") >= 0) data = await response.json().catch(function () { return null; });
    if (!response.ok) {
      if (response.status === 401) { setToken(""); renderAuth("Your administrator session expired. Sign in again."); }
      throw new Error((data && data.error) || "Request failed (" + response.status + ").");
    }
    return data || {};
  }

  /* ---------------------------------- boot ---------------------------------- */
  async function boot() {
    var status = null;
    try { status = await api("/auth/setup/status"); } catch (error) { status = null; }

    if (status && status.needs_setup) return renderSetup();

    if (!state.token) return renderAuth();

    try {
      var me = await api("/auth/me");
      if (!me.user || me.user.role !== "admin") {
        setToken("");
        return renderAuth("That account is not an administrator. Sign in with an administrator account.");
      }
      state.user = me.user;
      renderShell();
    } catch (error) {
      renderAuth("Sign in to continue.");
    }
  }

  /* ---------------------------------- auth ---------------------------------- */
  function authFrame(inner) {
    document.body.classList.remove("admin-mode");
    root.className = "";
    root.innerHTML =
      '<main class="auth-wrap"><div class="auth-card">' +
      '<div class="auth-brand"><div class="brand-mark">UTME</div><div>' +
      '<strong>The UTME Advantage</strong><span>Administrator application</span></div></div>' +
      inner + "</div>" +
      '<p class="auth-foot">Students use the learning app at <a href="/">the student site</a>.</p></main>' +
      '<div class="toasts" id="toasts"></div>';
  }

  function renderAuth(message) {
    authFrame(
      (message ? '<div class="alert warn">' + esc(message) + "</div>" : "") +
      '<form id="adminLogin" novalidate>' +
      '<label class="label">Administrator email</label>' +
      '<input class="field" name="email" type="email" autocomplete="username" required placeholder="admin@example.com">' +
      '<label class="label">Password</label>' +
      '<input class="field" name="password" type="password" autocomplete="current-password" required placeholder="Your password">' +
      '<div class="alert bad hidden" id="authError"></div>' +
      '<button class="btn block" type="submit" id="authSubmit">Sign in to administration</button></form>'
    );
    var form = document.getElementById("adminLogin");
    form.addEventListener("submit", async function (event) {
      event.preventDefault();
      var errorBox = document.getElementById("authError");
      var submit = document.getElementById("authSubmit");
      errorBox.classList.add("hidden");
      submit.disabled = true;
      submit.textContent = "Signing in…";
      try {
        var data = await api("/auth/login", { method: "POST", body: { email: form.email.value.trim(), password: form.password.value } });
        if (!data.user || data.user.role !== "admin") {
          throw new Error("That account is not an administrator.");
        }
        setToken(data.token);
        state.user = data.user;
        toast("Welcome, " + String(data.user.name || "").split(" ")[0] + ".");
        renderShell();
      } catch (error) {
        errorBox.textContent = error.message;
        errorBox.classList.remove("hidden");
      } finally {
        submit.disabled = false;
        submit.textContent = "Sign in to administration";
      }
    });
  }

  function renderSetup() {
    authFrame(
      '<div class="alert warn">No administrator account exists yet. Create the first one now — this form disappears once it has been used.</div>' +
      '<form id="adminSetup" novalidate>' +
      '<label class="label">Full name</label><input class="field" name="name" autocomplete="name" required placeholder="e.g. Mrs Adaeze Nwosu">' +
      '<label class="label">Email address</label><input class="field" name="email" type="email" autocomplete="username" required placeholder="admin@example.com">' +
      '<label class="label">Password (at least 10 characters)</label>' +
      '<input class="field" name="password" type="password" autocomplete="new-password" minlength="10" required>' +
      '<div class="alert bad hidden" id="authError"></div>' +
      '<button class="btn block" type="submit" id="authSubmit">Create administrator account</button></form>'
    );
    var form = document.getElementById("adminSetup");
    form.addEventListener("submit", async function (event) {
      event.preventDefault();
      var errorBox = document.getElementById("authError");
      var submit = document.getElementById("authSubmit");
      errorBox.classList.add("hidden");
      submit.disabled = true;
      submit.textContent = "Creating account…";
      try {
        var data = await api("/auth/setup/admin", {
          method: "POST",
          body: { name: form.name.value.trim(), email: form.email.value.trim(), password: form.password.value }
        });
        setToken(data.token);
        state.user = data.user;
        toast("Administrator account created.");
        renderShell();
      } catch (error) {
        errorBox.textContent = error.message;
        errorBox.classList.remove("hidden");
      } finally {
        submit.disabled = false;
        submit.textContent = "Create administrator account";
      }
    });
  }

  /* ---------------------------------- shell --------------------------------- */
  function renderShell() {
    document.body.classList.add("admin-mode");
    root.className = "";
    root.innerHTML =
      '<header class="admin-top">' +
        '<div class="admin-brand"><div class="brand-mark">UTME</div><div><strong>Administration</strong><small>The UTME Advantage</small></div></div>' +
        '<div class="admin-top-actions">' +
          '<a class="chip" href="/">Student app</a>' +
          '<button class="chip" data-logout>Sign out</button>' +
        "</div>" +
      "</header>" +
      '<nav class="admin-tabs" aria-label="Administrator sections">' +
        TABS.map(function (t) {
          return '<a class="tab' + (t[0] === state.tab ? " active" : "") + '" href="#/' + t[0] + '">' + esc(t[1]) + "</a>";
        }).join("") +
      "</nav>" +
      '<main class="admin-page" id="adminBody"><div class="skeleton"></div></main>' +
      '<div class="toasts" id="toasts"></div>';

    root.querySelector("[data-logout]").addEventListener("click", function () {
      setToken("");
      state.user = null;
      renderAuth("Signed out.");
    });

    if (!location.hash || location.hash === "#/" || location.hash === "#") location.hash = "#/" + state.tab;
    route();
  }

  window.addEventListener("hashchange", function () {
    if (!state.user) return;
    route();
  });

  function route() {
    var name = (location.hash || "").replace(/^#\/?/, "").split("/")[0] || "overview";
    state.tab = TABS.some(function (t) { return t[0] === name; }) ? name : "overview";
    var body = document.getElementById("adminBody");
    if (!body) return;
    root.querySelectorAll(".admin-tabs .tab").forEach(function (node) {
      node.classList.toggle("active", node.getAttribute("href") === "#/" + state.tab);
    });
    body.innerHTML = '<div class="skeleton"></div>';
    var run = SECTIONS[state.tab] || SECTIONS.overview;
    run(body).catch(function (error) {
      body.innerHTML = '<div class="alert bad">' + esc(error.message) + "</div>";
    });
  }

  function panel(title, inner, action) {
    return '<section class="card"><div class="card-head"><h2>' + esc(title) + "</h2>" + (action || "") + "</div>" + inner + "</section>";
  }

  /* -------------------------------- overview -------------------------------- */
  async function overview(host) {
    var stats = (await api("/admin/stats")).stats || {};
    var tiles = Object.keys(stats).map(function (key) {
      return '<div class="stat"><b>' + esc(fmt(stats[key])) + "</b><span>" + esc(label(key)) + "</span></div>";
    }).join("");
    var log = await api("/admin/audit?limit=8").catch(function () { return { activity: [] }; });
    var recent = (log.activity || []).map(function (row) {
      return '<div class="list-item"><strong>' + esc(label(row.action)) + "</strong>" +
        '<div class="small">' + esc(row.actor_email || "") + " · " + esc(dt(row.created_at)) + "</div>" +
        (row.details ? '<div class="small">' + esc(row.details) + "</div>" : "") + "</div>";
    }).join("") || '<div class="empty">No administrator activity recorded yet.</div>';

    host.innerHTML =
      panel("Platform statistics", '<div class="stat-grid">' + (tiles || '<div class="empty">No statistics yet.</div>') + "</div>") +
      panel("Quick actions",
        '<div class="row wrap">' +
        '<a class="btn" href="#/questions">Manage questions</a>' +
        '<a class="btn orange" href="#/exams">Create examination</a>' +
        '<a class="btn graybtn" href="#/pdfs">Upload PDF</a>' +
        '<a class="btn graybtn" href="#/submissions">Mark submissions</a>' +
        "</div>") +
      panel("Recent activity", '<div class="list">' + recent + "</div>", '<a class="chip" href="#/audit">Full log</a>');
  }

  /* -------------------------------- students -------------------------------- */
  async function students(host) {
    var data = await api("/admin/students?limit=200");
    var rows = data.students || [];
    var list = rows.map(function (row) {
      var suspended = row.status === "suspended";
      return '<div class="list-item"><div class="row between">' +
        '<div class="grow"><strong>' + esc(row.name) + "</strong>" +
        '<div class="small">' + esc(row.email) + " · " + esc(label(row.role)) + " · " + esc(label(row.status)) + "</div></div>" +
        '<div class="row tight">' +
        '<button class="chip" data-student="' + row.id + '" data-status="' + (suspended ? "active" : "suspended") + '">' +
        (suspended ? "Reactivate" : "Suspend") + "</button>" +
        '<button class="chip" data-role="' + row.id + '" data-next="' + (row.role === "admin" ? "student" : "admin") + '">' +
        (row.role === "admin" ? "Make student" : "Make admin") + "</button>" +
        "</div></div></div>";
    }).join("") || '<div class="empty">No accounts registered yet.</div>';

    host.innerHTML = panel("Registered accounts (" + fmt(rows.length) + ")", '<div class="list">' + list + "</div>");

    host.querySelectorAll("[data-student]").forEach(function (button) {
      button.addEventListener("click", async function () {
        try {
          await api("/admin/students/" + button.getAttribute("data-student"), {
            method: "PATCH", body: { status: button.getAttribute("data-status") }
          });
          toast("Account updated.");
          route();
        } catch (error) { toast(error.message, true); }
      });
    });
    host.querySelectorAll("[data-role]").forEach(function (button) {
      button.addEventListener("click", async function () {
        try {
          await api("/admin/students/" + button.getAttribute("data-role"), {
            method: "PATCH", body: { role: button.getAttribute("data-next") }
          });
          toast("Role updated.");
          route();
        } catch (error) { toast(error.message, true); }
      });
    });
  }

  /* ---------------------------- subjects & topics ---------------------------- */
  async function subjectAdmin(host) {
    var subjects = (await api("/admin/subjects")).subjects || [];
    var options = subjects.map(function (s) { return '<option value="' + s.id + '">' + esc(s.name) + "</option>"; }).join("");
    var list = subjects.map(function (s) {
      return '<div class="list-item"><div class="row between"><div><strong>' + esc(s.name) + "</strong>" +
        '<div class="small">' + esc(s.exam_type || "JAMB") + "</div></div>" +
        '<button class="chip" data-del-subject="' + s.id + '">Delete</button></div></div>';
    }).join("") || '<div class="empty">No subjects yet.</div>';

    host.innerHTML =
      panel("Add subject",
        '<form id="subjectForm" class="row wrap end">' +
        '<label class="grow"><span class="label">Subject name</span><input class="field" name="name" required placeholder="e.g. Physics"></label>' +
        '<label><span class="label">Exam</span><select class="field" name="exam_type"><option>JAMB</option><option>WAEC</option></select></label>' +
        '<button class="btn" type="submit">Add subject</button></form>') +
      panel("Subjects", '<div class="list">' + list + "</div>") +
      panel("Topics",
        '<label><span class="label">Subject</span><select class="field" id="topicSubject">' + (options || "<option value=''>Add a subject first</option>") + "</select></label>" +
        '<form id="topicForm" class="row wrap end"><label class="grow"><span class="label">New topic</span>' +
        '<input class="field" name="name" placeholder="e.g. Electromagnetism"></label>' +
        '<button class="btn" type="submit">Add topic</button></form>' +
        '<div id="topicList" class="list"></div>');

    async function loadTopics() {
      var select = document.getElementById("topicSubject");
      var box = document.getElementById("topicList");
      if (!select || !select.value) { if (box) box.innerHTML = ""; return; }
      var data = await api("/admin/topics?subject_id=" + encodeURIComponent(select.value));
      var topics = data.topics || [];
      box.innerHTML = topics.map(function (t) {
        return '<div class="list-item"><div class="row between"><span>' + esc(t.name) + "</span>" +
          '<button class="chip" data-del-topic="' + t.id + '">Delete</button></div></div>';
      }).join("") || '<div class="empty">No topics for this subject yet.</div>';
      box.querySelectorAll("[data-del-topic]").forEach(function (button) {
        button.addEventListener("click", async function () {
          try {
            await api("/admin/topics/" + button.getAttribute("data-del-topic"), { method: "DELETE" });
            toast("Topic deleted.");
            loadTopics();
          } catch (error) { toast(error.message, true); }
        });
      });
    }

    document.getElementById("subjectForm").addEventListener("submit", async function (event) {
      event.preventDefault();
      try {
        await api("/admin/subjects", {
          method: "POST",
          body: { name: event.target.name.value.trim(), exam_type: event.target.exam_type.value }
        });
        toast("Subject added.");
        subjectAdmin(host);
      } catch (error) { toast(error.message, true); }
    });

    host.querySelectorAll("[data-del-subject]").forEach(function (button) {
      button.addEventListener("click", async function () {
        if (!confirm("Delete this subject?")) return;
        try {
          await api("/admin/subjects/" + button.getAttribute("data-del-subject"), { method: "DELETE" });
          toast("Subject deleted.");
          subjectAdmin(host);
        } catch (error) { toast(error.message, true); }
      });
    });

    var topicSelect = document.getElementById("topicSubject");
    if (topicSelect) {
      topicSelect.addEventListener("change", loadTopics);
      loadTopics();
    }
    document.getElementById("topicForm").addEventListener("submit", async function (event) {
      event.preventDefault();
      var select = document.getElementById("topicSubject");
      if (!select.value) return toast("Add a subject first.", true);
      try {
        await api("/admin/topics", { method: "POST", body: { subject_id: Number(select.value), name: event.target.name.value.trim() } });
        event.target.name.value = "";
        toast("Topic added.");
        loadTopics();
      } catch (error) { toast(error.message, true); }
    });
  }

  /* -------------------------------- questions ------------------------------- */
  async function questions(host) {
    var subjects = (await api("/admin/subjects")).subjects || [];
    var options = subjects.map(function (s) { return '<option value="' + s.id + '">' + esc(s.name) + "</option>"; }).join("");
    host.innerHTML =
      panel("Add a question",
        '<form id="questionForm">' +
        '<div class="row wrap end">' +
        '<label class="grow"><span class="label">Subject</span><select class="field" name="subject_id" required>' + options + "</select></label>" +
        '<label><span class="label">Difficulty</span><select class="field" name="difficulty"><option>easy</option><option selected>medium</option><option>hard</option></select></label>' +
        '<label><span class="label">Topic</span><input class="field" name="topic" placeholder="Optional"></label>' +
        "</div>" +
        '<label><span class="label">Question</span><textarea class="field" name="question" rows="3" required></textarea></label>' +
        '<div class="row wrap end">' +
        '<label class="grow"><span class="label">Option A</span><input class="field" name="a" required></label>' +
        '<label class="grow"><span class="label">Option B</span><input class="field" name="b" required></label>' +
        "</div>" +
        '<div class="row wrap end">' +
        '<label class="grow"><span class="label">Option C</span><input class="field" name="c" required></label>' +
        '<label class="grow"><span class="label">Option D</span><input class="field" name="d" required></label>' +
        "</div>" +
        '<div class="row wrap end">' +
        '<label><span class="label">Correct answer</span><select class="field" name="correct_answer"><option>A</option><option>B</option><option>C</option><option>D</option></select></label>' +
        '<label class="grow"><span class="label">Explanation</span><input class="field" name="explanation" placeholder="Why this answer is correct"></label>' +
        "</div>" +
        '<label><span class="label">Image or diagram URL (optional)</span><input class="field" name="image_url" placeholder="https://…"></label>' +
        '<button class="btn" type="submit">Save question</button></form>') +
      panel("Bulk import",
        '<form id="importForm"><label><span class="label">One question per line: question | A | B | C | D | correct | explanation</span>' +
        '<textarea class="field" name="bulk" rows="4" placeholder="What is the SI unit of force? | Newton | Joule | Watt | Pascal | A | Force is measured in newtons."></textarea></label>' +
        '<div class="row wrap end"><label><span class="label">Subject</span><select class="field" name="subject_id">' + options + "</select></label>" +
        '<button class="btn orange" type="submit">Import questions</button></div></form>') +
      panel("Question bank", '<div id="questionList"><div class="skeleton"></div></div>');

    document.getElementById("questionForm").addEventListener("submit", async function (event) {
      event.preventDefault();
      var f = event.target;
      try {
        await api("/admin/questions", {
          method: "POST",
          body: {
            subject_id: Number(f.subject_id.value),
            question: f.question.value.trim(),
            options: { A: f.a.value.trim(), B: f.b.value.trim(), C: f.c.value.trim(), D: f.d.value.trim() },
            correct_answer: f.correct_answer.value,
            explanation: f.explanation.value.trim(),
            topic: f.topic.value.trim(),
            difficulty: f.difficulty.value,
            image_url: f.image_url.value.trim(),
            published: true
          }
        });
        f.reset();
        toast("Question saved.");
        loadList();
      } catch (error) { toast(error.message, true); }
    });

    document.getElementById("importForm").addEventListener("submit", async function (event) {
      event.preventDefault();
      var f = event.target;
      var subjectId = Number(f.subject_id.value);
      var lines = f.bulk.value.split("\n").map(function (line) { return line.trim(); }).filter(Boolean);
      if (!lines.length) return toast("Paste at least one line to import.", true);
      var saved = 0;
      var failed = 0;
      for (var i = 0; i < lines.length; i++) {
        var parts = lines[i].split("|").map(function (p) { return p.trim(); });
        if (parts.length < 6) { failed++; continue; }
        try {
          await api("/admin/questions", {
            method: "POST",
            body: {
              subject_id: subjectId,
              question: parts[0],
              options: { A: parts[1], B: parts[2], C: parts[3], D: parts[4] },
              correct_answer: parts[5].toUpperCase().slice(0, 1),
              explanation: parts[6] || "",
              published: true
            }
          });
          saved++;
        } catch (error) { failed++; }
      }
      f.bulk.value = "";
      toast("Imported " + saved + " question(s)" + (failed ? ", " + failed + " skipped." : "."));
      loadList();
    });

    async function loadList() {
      var box = document.getElementById("questionList");
      if (!box) return;
      box.innerHTML = '<div class="skeleton"></div>';
      var data = await api("/admin/questions?limit=40");
      var rows = data.questions || [];
      box.innerHTML = '<p class="small">Showing ' + rows.length + " of " + fmt(data.total || rows.length) + " questions.</p>" +
        (rows.map(function (q) {
          var opts = q.options || {};
          return '<div class="list-item"><strong>' + esc(q.question) + "</strong>" +
            '<div class="small">' + esc(q.subject || "") + " · " + esc(label(q.difficulty)) + " · answer " + esc(q.correct_answer) + "</div>" +
            '<div class="small">A ' + esc(opts.A || "") + " · B " + esc(opts.B || "") + " · C " + esc(opts.C || "") + " · D " + esc(opts.D || "") + "</div>" +
            '<div class="row tight" style="margin-top:.4rem"><button class="chip" data-del-q="' + q.id + '">Delete</button></div></div>";
        }).join("") || '<div class="empty">No questions yet.</div>');
      box.querySelectorAll("[data-del-q]").forEach(function (button) {
        button.addEventListener("click", async function () {
          if (!confirm("Delete this question?")) return;
          try {
            await api("/admin/questions/" + button.getAttribute("data-del-q"), { method: "DELETE" });
            toast("Question deleted.");
            loadList();
          } catch (error) { toast(error.message, true); }
        });
      });
    }
    loadList();
  }

  /* ------------------------------ examinations ------------------------------ */
  async function exams(host) {
    var subjects = (await api("/admin/subjects")).subjects || [];
    var options = subjects.map(function (s) { return '<option value="' + s.id + '">' + esc(s.name) + "</option>"; }).join("");
    var data = await api("/admin/exams");
    var rows = data.exams || [];

    host.innerHTML =
      panel("Create examination",
        '<form id="examForm">' +
        '<div class="row wrap end">' +
        '<label class="grow"><span class="label">Title</span><input class="field" name="title" required placeholder="e.g. JAMB Mock — Physics"></label>' +
        '<label><span class="label">Subject</span><select class="field" name="subject_id" required>' + options + "</select></label>" +
        "</div>" +
        '<div class="row wrap end">' +
        '<label><span class="label">Duration (minutes)</span><input class="field" name="duration_minutes" type="number" min="1" max="240" value="40"></label>' +
        '<label><span class="label">Questions</span><input class="field" name="question_count" type="number" min="1" max="200" value="40"></label>' +
        '<label><span class="label">Pass mark</span><input class="field" name="pass_mark" type="number" min="0" max="100" value="50"></label>' +
        '<label><span class="label">Scheduled for</span><input class="field" name="scheduled_at" type="datetime-local"></label>' +
        "</div>" +
        '<label><span class="label">Instructions</span><textarea class="field" name="instructions" rows="2"></textarea></label>' +
        '<button class="btn orange" type="submit">Create examination</button></form>') +
      panel("Examinations", '<div class="list">' + (rows.map(function (e) {
        return '<div class="list-item"><strong>' + esc(e.title) + "</strong>" +
          '<div class="small">' + esc(e.subject || "") + " · " + esc(e.duration_minutes) + " min · " + fmt(e.attempts) + " attempt(s) · " +
          (e.published ? "published" : "draft") + (e.results_released ? " · results released" : " · results held") + "</div>" +
          '<div class="row wrap" style="margin-top:.45rem">' +
          '<button class="chip" data-exam-publish="' + e.id + '" data-next="' + (e.published ? "false" : "true") + '">' + (e.published ? "Unpublish" : "Publish") + "</button>" +
          '<button class="chip" data-exam-release="' + e.id + '" data-next="' + (e.results_released ? "false" : "true") + '">' + (e.results_released ? "Hold results" : "Release results") + "</button>" +
          '<button class="chip" data-exam-fill="' + e.id + '">Attach questions</button>' +
          '<button class="chip" data-exam-del="' + e.id + '">Delete</button>' +
          "</div></div>";
      }).join("") || '<div class="empty">No examinations created yet.</div>') + "</div>");

    document.getElementById("examForm").addEventListener("submit", async function (event) {
      event.preventDefault();
      var f = event.target;
      try {
        await api("/admin/exams", {
          method: "POST",
          body: {
            title: f.title.value.trim(),
            subject_id: Number(f.subject_id.value),
            duration_minutes: Number(f.duration_minutes.value) || 40,
            question_count: Number(f.question_count.value) || 40,
            pass_mark: Number(f.pass_mark.value) || 50,
            instructions: f.instructions.value.trim(),
            scheduled_at: f.scheduled_at.value ? new Date(f.scheduled_at.value).toISOString() : null,
            published: true
          }
        });
        toast("Examination created.");
        exams(host);
      } catch (error) { toast(error.message, true); }
    });

    host.querySelectorAll("[data-exam-publish]").forEach(function (button) {
      button.addEventListener("click", async function () {
        try {
          await api("/admin/exams/" + button.getAttribute("data-exam-publish"), {
            method: "PATCH", body: { published: button.getAttribute("data-next") === "true" }
          });
          toast("Examination updated.");
          exams(host);
        } catch (error) { toast(error.message, true); }
      });
    });

    host.querySelectorAll("[data-exam-release]").forEach(function (button) {
      button.addEventListener("click", async function () {
        try {
          await api("/admin/exams/" + button.getAttribute("data-exam-release"), {
            method: "PATCH", body: { results_released: button.getAttribute("data-next") === "true" }
          });
          toast("Result visibility updated.");
          exams(host);
        } catch (error) { toast(error.message, true); }
      });
    });

    host.querySelectorAll("[data-exam-del]").forEach(function (button) {
      button.addEventListener("click", async function () {
        if (!confirm("Delete this examination?")) return;
        try {
          await api("/admin/exams/" + button.getAttribute("data-exam-del"), { method: "DELETE" });
          toast("Examination deleted.");
          exams(host);
        } catch (error) { toast(error.message, true); }
      });
    });

    host.querySelectorAll("[data-exam-fill]").forEach(function (button) {
      button.addEventListener("click", async function () {
        var examId = button.getAttribute("data-exam-fill");
        try {
          var attached = await api("/admin/exams/" + examId + "/questions");
          var current = attached.questions || [];
          var pool = await api("/admin/questions?limit=100");
          var list = (pool.questions || []).slice(0, 60).map(function (q) {
            var checked = current.some(function (c) { return String(c.id) === String(q.id); }) ? " checked" : "";
            return '<label class="topic-row"><input type="checkbox" value="' + q.id + '"' + checked + ">" +
              '<span class="small">' + esc(q.question.slice(0, 110)) + "</span></label>";
          }).join("") || '<div class="empty">No questions available.</div>';
          host.innerHTML = panel("Attach questions to examination",
            '<div class="list">' + list + "</div>" +
            '<div class="row wrap" style="margin-top:.7rem"><button class="btn" id="saveAttach">Save attached questions</button>' +
            '<a class="btn graybtn" href="#/exams">Cancel</a></div>');
          document.getElementById("saveAttach").addEventListener("click", async function () {
            var ids = Array.prototype.slice.call(host.querySelectorAll('input[type="checkbox"]:checked'))
              .map(function (node) { return Number(node.value); });
            try {
              await api("/admin/exams/" + examId + "/questions", { method: "POST", body: { question_ids: ids } });
              toast(ids.length + " question(s) attached.");
              exams(host);
            } catch (error) { toast(error.message, true); }
          });
        } catch (error) { toast(error.message, true); }
      });
    });
  }

  /* ------------------------------ submissions ------------------------------- */
  async function submissions(host) {
    var data = await api("/admin/submissions?limit=60");
    var rows = data.submissions || [];
    host.innerHTML = panel("Student submissions", '<div class="list">' + (rows.map(function (s) {
      return '<div class="list-item"><div class="row between"><div class="grow">' +
        "<strong>" + esc(s.student) + "</strong>" +
        '<div class="small">' + esc(s.exam_title || s.subject) + " · " + esc(label(s.status)) +
        " · score " + esc(s.score) + "/" + esc(s.total) + " · " + esc(dt(s.submitted_at || s.started_at)) + "</div></div>" +
        '<button class="chip" data-open-sub="' + s.id + '">Open</button></div></div>';
    }).join("") || '<div class="empty">No submissions yet.</div>') + "</div>");

    host.querySelectorAll("[data-open-sub]").forEach(function (button) {
      button.addEventListener("click", async function () {
        try { await openSubmission(button.getAttribute("data-open-sub")); }
        catch (error) { toast(error.message, true); }
      });
    });
  }

  async function openSubmission(id) {
    var data = await api("/admin/submissions/" + id);
    var sub = data.submission || {};
    var items = data.questions || [];
    var rows = items.map(function (q) {
      var options = q.options || {};
      var given = q.given || q.theory_answer || "—";
      var marks = q.theory_marks || {};
      var isTheory = (q.question_type || "objective") === "theory";
      return '<div class="list-item"><strong>' + esc(q.question) + "</strong>" +
        '<div class="small">A ' + esc(options.A || "") + " · B " + esc(options.B || "") + " · C " + esc(options.C || "") + " · D " + esc(options.D || "") + "</div>" +
        '<div class="small">Student answer: ' + esc(given) + " · correct: " + esc(q.correct_answer || "—") + "</div>" +
        (isTheory
          ? '<div class="row wrap end" style="margin-top:.4rem"><label><span class="label">Marks</span>' +
            '<input class="field" type="number" min="0" data-mark="' + q.id + '" value="' + esc(marks.marks || 0) + '"></label>' +
            '<label class="grow"><span class="label">Comment</span>' +
            '<input class="field" data-comment="' + q.id + '" value="' + esc(marks.comment || "") + '"></label></div>'
          : "") +
        "</div>";
    }).join("");

    var overlay = document.createElement("div");
    overlay.className = "modal-backdrop open";
    overlay.innerHTML = '<div class="modal"><div class="close-row"><button class="chip" data-close>Close</button></div>' +
      "<h3>" + esc(sub.student) + " — " + esc(sub.exam_title || sub.subject) + "</h3>" +
      '<p class="small">Status ' + esc(label(sub.status)) + " · score " + esc(sub.score) + "/" + esc(sub.total) + "</p>" +
      '<div class="list">' + (rows || '<div class="empty">No questions in this attempt.</div>') + "</div>" +
      '<div class="row wrap" style="margin-top:.7rem"><button class="btn" id="saveMarks">Save theory marks</button></div></div>';
    document.body.appendChild(overlay);
    overlay.querySelector("[data-close]").addEventListener("click", function () { overlay.remove(); });

    var save = overlay.querySelector("#saveMarks");
    if (save) {
      save.addEventListener("click", async function () {
        var marks = Array.prototype.slice.call(overlay.querySelectorAll("[data-mark]")).map(function (input) {
          var qid = input.getAttribute("data-mark");
          var comment = overlay.querySelector('[data-comment="' + qid + '"]');
          return { question_id: Number(qid), marks: Number(input.value) || 0, comment: comment ? comment.value : "" };
        });
        if (!marks.length) return toast("This attempt has no theory questions to mark.", true);
        try {
          await api("/admin/submissions/" + id + "/marks", { method: "POST", body: { marks: marks } });
          toast("Theory marks saved.");
          overlay.remove();
          route();
        } catch (error) { toast(error.message, true); }
      });
    }
  }

  /* -------------------------------- pdf library ------------------------------ */
  async function pdfLibrary(host) {
    var subjects = (await api("/admin/subjects")).subjects || [];
    var options = subjects.map(function (s) { return '<option value="' + s.id + '">' + esc(s.name) + "</option>"; }).join("");
    var data = await api("/admin/pdfs");
    var rows = data.pdfs || [];

    host.innerHTML =
      panel("Upload a PDF",
        '<form id="pdfForm">' +
        '<label><span class="label">PDF file (max 25 MB)</span><input class="field" type="file" name="file" accept="application/pdf" required></label>' +
        '<div class="row wrap end">' +
        '<label class="grow"><span class="label">Title</span><input class="field" name="title" required></label>' +
        '<label><span class="label">Subject</span><select class="field" name="subject_id">' + options + "</select></label>" +
        "</div>" +
        '<div class="row wrap end">' +
        '<label class="grow"><span class="label">Topic</span><input class="field" name="topic"></label>' +
        '<label><span class="label">Category</span><input class="field" name="category" value="General"></label>' +
        "</div>" +
        '<label><span class="label">Description</span><input class="field" name="description"></label>' +
        '<label class="topic-row"><input type="checkbox" name="publish" checked> Publish for students immediately</label>' +
        '<button class="btn" type="submit">Upload PDF</button></form>') +
      panel("Documents", '<div class="list">' + (rows.map(function (p) {
        return '<div class="list-item"><strong>' + esc(p.title) + "</strong>" +
          '<div class="small">' + esc(p.subject || "No subject") + " · " + esc(label(p.status)) + " · " + fmt(p.pages) + " page(s) · " + esc(dt(p.created_at)) + "</div>" +
          '<div class="row wrap" style="margin-top:.4rem">' +
          '<button class="chip" data-pdf-status="' + p.id + '" data-next="' + (p.status === "published" ? "draft" : "published") + '">' +
          (p.status === "published" ? "Unpublish" : "Publish") + "</button>" +
          '<button class="chip" data-pdf-reindex="' + p.id + '">Re-process</button>' +
          '<button class="chip" data-pdf-del="' + p.id + '">Delete</button></div></div>";
      }).join("") || '<div class="empty">No documents uploaded yet.</div>') + "</div>");

    document.getElementById("pdfForm").addEventListener("submit", async function (event) {
      event.preventDefault();
      var f = event.target;
      var file = f.file.files && f.file.files[0];
      if (!file) return toast("Choose a PDF file first.", true);
      var body = new FormData();
      body.append("file", file);
      body.append("title", f.title.value.trim() || file.name);
      body.append("description", f.description.value.trim());
      body.append("subject_id", f.subject_id.value || "");
      body.append("topic", f.topic.value.trim());
      body.append("category", f.category.value.trim() || "General");
      body.append("publish", f.publish.checked ? "1" : "");
      var button = f.querySelector("button");
      button.disabled = true;
      button.textContent = "Uploading…";
      try {
        await api("/admin/pdfs", { method: "POST", body: body });
        toast("PDF uploaded and processed.");
        pdfLibrary(host);
      } catch (error) {
        toast(error.message, true);
        button.disabled = false;
        button.textContent = "Upload PDF";
      }
    });

    host.querySelectorAll("[data-pdf-status]").forEach(function (button) {
      button.addEventListener("click", async function () {
        try {
          await api("/admin/pdfs/" + button.getAttribute("data-pdf-status"), {
            method: "PATCH", body: { status: button.getAttribute("data-next") }
          });
          toast("Document updated.");
          pdfLibrary(host);
        } catch (error) { toast(error.message, true); }
      });
    });

    host.querySelectorAll("[data-pdf-reindex]").forEach(function (button) {
      button.addEventListener("click", async function () {
        try {
          await api("/admin/pdfs/" + button.getAttribute("data-pdf-reindex") + "/reindex", { method: "POST" });
          toast("Document re-processed.");
        } catch (error) { toast(error.message, true); }
      });
    });

    host.querySelectorAll("[data-pdf-del]").forEach(function (button) {
      button.addEventListener("click", async function () {
        if (!confirm("Delete this document and its searchable text?")) return;
        try {
          await api("/admin/pdfs/" + button.getAttribute("data-pdf-del"), { method: "DELETE" });
          toast("Document deleted.");
          pdfLibrary(host);
        } catch (error) { toast(error.message, true); }
      });
    });
  }

  /* ------------------------------ announcements ----------------------------- */
  async function announcements(host) {
    var data = await api("/admin/announcements");
    var rows = data.announcements || [];
    host.innerHTML =
      panel("Publish announcement",
        '<form id="annForm"><label><span class="label">Title</span><input class="field" name="title" required></label>' +
        '<label><span class="label">Message</span><textarea class="field" name="body" rows="3" required></textarea></label>' +
        '<button class="btn" type="submit">Publish</button></form>') +
      panel("Announcements", '<div class="list">' + (rows.map(function (a) {
        return '<div class="list-item"><div class="row between"><div class="grow"><strong>' + esc(a.title) + "</strong>" +
          '<div class="small">' + esc(a.body) + "</div>" +
          '<div class="small">' + esc(dt(a.created_at)) + "</div></div>" +
          '<button class="chip" data-ann-del="' + a.id + '">Delete</button></div></div>';
      }).join("") || '<div class="empty">No announcements yet.</div>') + "</div>");

    document.getElementById("annForm").addEventListener("submit", async function (event) {
      event.preventDefault();
      var f = event.target;
      try {
        await api("/admin/announcements", { method: "POST", body: { title: f.title.value.trim(), body: f.body.value.trim() } });
        toast("Announcement published.");
        announcements(host);
      } catch (error) { toast(error.message, true); }
    });

    host.querySelectorAll("[data-ann-del]").forEach(function (button) {
      button.addEventListener("click", async function () {
        try {
          await api("/admin/announcements/" + button.getAttribute("data-ann-del"), { method: "DELETE" });
          toast("Announcement deleted.");
          announcements(host);
        } catch (error) { toast(error.message, true); }
      });
    });
  }

  /* --------------------------------- reports -------------------------------- */
  async function reports(host) {
    var data = await api("/admin/reports/performance").catch(function () { return {}; });
    var rows = data.performance || data.rows || [];
    if (!rows.length) {
      host.innerHTML = panel("Performance report", '<div class="empty">No examination data to report on yet.</div>');
      return;
    }
    var keys = Object.keys(rows[0]);
    host.innerHTML = panel("Performance report",
      '<div class="table-wrap"><table class="table"><thead><tr>' +
      keys.map(function (k) { return "<th>" + esc(label(k)) + "</th>"; }).join("") +
      "</tr></thead><tbody>" +
      rows.map(function (row) {
        return "<tr>" + keys.map(function (k) { return "<td>" + esc(row[k]) + "</td>"; }).join("") + "</tr>";
      }).join("") +
      "</tbody></table></div>");
  }

  /* -------------------------------- activity -------------------------------- */
  async function audit(host) {
    var data = await api("/admin/audit?limit=150");
    var rows = data.activity || [];
    host.innerHTML = panel("Administrator activity",
      '<div class="list">' + (rows.map(function (row) {
        return '<div class="list-item"><strong>' + esc(label(row.action)) + "</strong>" +
          '<div class="small">' + esc(row.actor_email || "system") + " · " + esc(dt(row.created_at)) + "</div>" +
          (row.details ? '<div class="small">' + esc(row.details) + "</div>" : "") + "</div>";
      }).join("") || '<div class="empty">Nothing recorded yet.</div>') + "</div>");
  }

  var SECTIONS = {
    overview: overview,
    students: students,
    subjects: subjectAdmin,
    questions: questions,
    exams: exams,
    submissions: submissions,
    pdfs: pdfLibrary,
    announcements: announcements,
    reports: reports,
    audit: audit
  };

  boot().catch(function (error) {
    root.className = "";
    root.innerHTML = '<main class="auth-wrap"><div class="auth-card"><div class="alert bad">' +
      esc(error.message) + "</div></div></main>";
  });
})();
