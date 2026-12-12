/* THE UTME ADVANTAGE — student application.
   Single-page app with hash routing so Android/browser back navigation always works. */
(function () {
  "use strict";

  var TOKEN_KEY = "utme_token";
  var App = window.App = {};
  var state = App.state = { user: null, busy: false };
  var cleanup = null;

  /* ------------------------------- helpers ------------------------------- */
  function esc(value) {
    return String(value === null || value === undefined ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  App.esc = esc;

  function token() { return localStorage.getItem(TOKEN_KEY) || ""; }
  function setToken(value) {
    if (value) localStorage.setItem(TOKEN_KEY, value);
    else localStorage.removeItem(TOKEN_KEY);
  }

  async function api(path, options) {
    options = options || {};
    var init = { method: options.method || "GET", headers: {} };
    var t = token();
    if (t) init.headers.Authorization = "Bearer " + t;
    if (options.body instanceof FormData) {
      init.body = options.body;
    } else if (options.body !== undefined) {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(options.body);
    }
    var res;
    try {
      res = await fetch("/api" + path, init);
    } catch (error) {
      throw new Error("No connection. Check your internet and try again.");
    }
    var raw = await res.text();
    var data = {};
    if (raw) { try { data = JSON.parse(raw); } catch (e) { data = { error: "Unexpected server response." }; } }
    if (res.status === 401 && path.indexOf("/auth/") !== 0) {
      setToken("");
      state.user = null;
      renderAuth("Your session expired. Please sign in again.");
      throw new Error("Your session expired. Please sign in again.");
    }
    if (!res.ok) {
      var err = new Error(data.error || "Request failed (" + res.status + ").");
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }
  App.api = api;

  function fmtDate(value) {
    if (!value) return "—";
    var d = new Date(value);
    if (isNaN(d.getTime())) return "—";
    return d.toLocaleString("en-NG", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  }
  function fmtDay(value) {
    if (!value) return "—";
    var d = new Date(value);
    if (isNaN(d.getTime())) return "—";
    return d.toLocaleDateString("en-NG", { day: "2-digit", month: "short", year: "numeric" });
  }
  App.fmtDate = fmtDate;

  function toast(message, bad) {
    var host = document.querySelector(".toasts");
    if (!host) {
      host = document.createElement("div");
      host.className = "toasts";
      document.body.appendChild(host);
    }
    var el = document.createElement("div");
    el.className = "toast" + (bad ? " bad" : "");
    el.textContent = message;
    host.appendChild(el);
    setTimeout(function () { el.remove(); }, 4200);
  }
  App.toast = toast;

  var modalEl = null;
  function modal(title, html, options) {
    closeModal();
    options = options || {};
    var wrap = document.createElement("div");
    wrap.className = "modal-backdrop";
    wrap.innerHTML =
      '<div class="modal" role="dialog" aria-modal="true">' +
      '<div class="row between" style="margin-bottom:.5rem">' +
      '<h2 style="margin:0">' + esc(title) + "</h2>" +
      '<button class="icon-btn" data-action="close-modal" aria-label="Close">✕</button></div>' +
      '<div class="modal-body">' + html + "</div></div>";
    document.body.appendChild(wrap);
    modalEl = wrap;
    wrap.addEventListener("click", function (event) {
      if (event.target === wrap || event.target.closest('[data-action="close-modal"]')) closeModal();
    });
    var first = wrap.querySelector("input,textarea,select,button.btn");
    if (first && options.focus !== false) { try { first.focus(); } catch (e) {} }
    return wrap;
  }
  function closeModal() {
    if (modalEl) { modalEl.remove(); modalEl = null; }
  }
  App.modal = modal;
  App.closeModal = closeModal;

  function markdown(source) {
    var s = esc(source || "");
    var blocks = [];
    s = s.replace(/```([\s\S]*?)```/g, function (_m, code) {
      blocks.push("<pre>" + code.replace(/^\n+|\n+$/g, "") + "</pre>");
      return "\u0000" + (blocks.length - 1) + "\u0000";
    });
    s = s.replace(/`([^`\n]+)`/g, "<code>$1</code>");
    s = s.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/(^|[\s(])\*([^*\n]+)\*/g, "$1<em>$2</em>");
    s = s.replace(/\$([^$\n]+)\$/g, '<span class="math">$1</span>');
    var lines = s.split("\n");
    var out = [];
    var inList = false;
    lines.forEach(function (line) {
      var heading = line.match(/^\s*#{1,4}\s+(.*)$/);
      var bullet = line.match(/^\s*[-*]\s+(.*)$/);
      var ordered = line.match(/^\s*\d+[.)]\s+(.*)$/);
      if (bullet || ordered) {
        if (!inList) { out.push("<ul>"); inList = true; }
        out.push("<li>" + (bullet ? bullet[1] : ordered[1]) + "</li>");
        return;
      }
      if (inList) { out.push("</ul>"); inList = false; }
      if (heading) { out.push("<h4>" + heading[1] + "</h4>"); return; }
      out.push(line + "\n");
    });
    if (inList) out.push("</ul>");
    var html = out.join("");
    html = html.replace(/\n{2,}/g, "</p><p>").replace(/\n/g, "<br>");
    html = "<p>" + html + "</p>";
    html = html.replace(/<p>\s*(<h4>|<ul>|<pre>)/g, "$1").replace(/(<\/h4>|<\/ul>|<\/pre>)\s*<\/p>/g, "$1");
    html = html.replace(/\u0000(\d+)\u0000/g, function (_m, i) { return blocks[Number(i)] || ""; });
    return html;
  }
  App.markdown = markdown;

  /* -------------------------------- router ------------------------------- */
  function parseRoute() {
    var raw = (location.hash || "").replace(/^#\/?/, "");
    var parts = raw.split("/").filter(Boolean);
    return { name: parts[0] || "home", params: parts.slice(1) };
  }
  function navigate(path) {
    var target = "#/" + String(path).replace(/^#?\/?/, "");
    if (location.hash === target) render();
    else location.hash = target;
  }
  App.navigate = navigate;

  var NAV = [
    { key: "home", label: "Home", icon: "🏠", path: "home" },
    { key: "practice", label: "Practice", icon: "📚", path: "practice" },
    { key: "exams", label: "Exams", icon: "⏱️", path: "exams" },
    { key: "library", label: "Library", icon: "📄", path: "library" },
    { key: "tutor", label: "AI Tutor", icon: "🎓", path: "tutor" }
  ];

  var TITLES = {
    home: "Dashboard", practice: "Practice", exams: "Examinations", exam: "Examination in progress",
    library: "Knowledge Centre", doc: "Reader", tutor: "AI Learning Assistant", results: "My Results",
    result: "Result detail", profile: "My Profile", admin: "Administration"
  };

  /* --------------------------------- shell -------------------------------- */
  function shell(body, activeKey, options) {
    options = options || {};
    var user = state.user || {};
    var nav = NAV.map(function (item) {
      return '<a href="#/' + item.path + '" class="' + (activeKey === item.key ? "active" : "") + '" data-nav="' + item.key + '">' +
        '<span class="ni" aria-hidden="true">' + item.icon + "</span><span>" + item.label + "</span></a>";
    }).join("");

    var drawerLinks = [
      ["home", "🏠", "Home", "home"],
      ["results", "📊", "My Results", "results"],
      ["profile", "👤", "My Profile", "profile"],
      ["tutor", "🎓", "AI Learning Assistant", "tutor"]
    ];
    if (user.role === "admin") drawerLinks.push(["admin", "🛠️", "Admin Control Centre", "admin"]);
    drawerLinks.push(["logout", "↩️", "Sign out", "logout"]);

    var drawerHtml = drawerLinks.map(function (link) {
      return '<a class="navlink" href="#/' + link[3] + '" data-nav="' + link[0] + '">' +
        '<span class="ni">' + link[1] + "</span>" + link[2] + "</a>";
    }).join("");

    /* Back navigation is available on every page except the dashboard, so a
       student can never get stuck in a section on a phone. */
    var showBack = options.back || activeKey !== "home";

    document.getElementById("app").innerHTML =
      '<header class="topbar">' +
      (showBack ? '<button class="icon-btn back-btn" data-action="back" aria-label="Go back">‹</button>' : "") +
      '<div class="brand"><div class="brand-mark">UTME</div><div class="brand-text">' +
      "<strong>The UTME Advantage</strong><span>" + esc(TITLES[activeKey] || "Learning") + "</span></div></div>" +
      '<button class="icon-btn" data-action="open-drawer" aria-label="Open menu">☰</button>' +
      "</header>" +
      '<main class="view" id="view">' + body + "</main>" +
      '<nav class="bottom-nav" aria-label="Main navigation">' + nav + "</nav>" +
      '<div class="drawer-backdrop" data-action="close-drawer"></div>' +
      '<aside class="drawer" aria-label="Menu"><div class="row between" style="margin-bottom:.6rem">' +
      '<h3 style="margin:0">Menu</h3><button class="icon-btn" data-action="close-drawer" aria-label="Close menu">✕</button></div>' +
      '<div class="card" style="margin-bottom:.7rem"><strong style="font-family:var(--font-serif)">' + esc(user.name || "") + "</strong>" +
      '<div class="muted" style="font-size:.78rem;overflow-wrap:anywhere">' + esc(user.email || "") + "</div>" +
      '<div style="margin-top:.4rem"><span class="chip">' + esc((user.role || "student").toUpperCase()) + "</span></div></div>" +
      '<div class="stack">' + drawerHtml + "</div></aside>" +
      '<div class="toasts"></div>';
  }

  function view() { return document.getElementById("view"); }
  App.view = view;

  /* ------------------------------- auth page ------------------------------ */
  function renderAuth(message) {
    if (cleanup) { cleanup(); cleanup = null; }
    document.getElementById("app").innerHTML =
      '<main class="view" style="max-width:520px;padding-top:1.4rem">' +
      '<div class="hero" style="margin-bottom:1rem"><div class="row" style="gap:.6rem;margin-bottom:.6rem">' +
      '<div class="brand-mark">UTME</div><div class="brand-text"><strong>The UTME Advantage</strong>' +
      '<span>Learning &amp; CBT platform</span></div></div>' +
      "<h1>Pass UTME with structure.</h1>" +
      "<p>Practice 3,000+ past questions, sit timed CBT examinations, read your subject PDFs and ask the AI tutor to explain anything you missed.</p></div>" +
      (message ? '<div class="alert warn" style="margin-bottom:.8rem">' + esc(message) + "</div>" : "") +
      '<div class="card"><div class="row tight" style="margin-bottom:.8rem">' +
      '<button class="chip filter active" data-action="auth-tab" data-tab="login">Sign in</button>' +
      '<button class="chip filter" data-action="auth-tab" data-tab="register">Create account</button></div>' +
      '<form id="authForm" data-mode="login" novalidate>' +
      '<label class="field" data-register-only style="display:none"><span>Full name</span>' +
      '<input name="name" autocomplete="name" placeholder="e.g. Chinedu Okafor"></label>' +
      '<label class="field"><span>Email address</span><input name="email" type="email" autocomplete="email" inputmode="email" required placeholder="you@example.com"></label>' +
      '<label class="field"><span>Password</span><input name="password" type="password" autocomplete="current-password" required minlength="8" placeholder="At least 8 characters"></label>' +
      '<div class="alert bad hidden" id="authError"></div>' +
      '<button class="btn primary block" type="submit" id="authSubmit">Sign in</button></form>' +
      '<p class="center muted" style="font-size:.78rem;margin:.8rem 0 0">New students register free. Administrators use the account issued by the school.</p>' +
      "</div></main>" +
      '<div class="toasts"></div>';

    var form = document.getElementById("authForm");
    form.addEventListener("submit", async function (event) {
      event.preventDefault();
      var mode = form.getAttribute("data-mode");
      var errorBox = document.getElementById("authError");
      var submit = document.getElementById("authSubmit");
      var payload = {
        email: form.email.value.trim(),
        password: form.password.value
      };
      if (mode === "register") payload.name = form.name.value.trim();
      errorBox.classList.add("hidden");
      submit.disabled = true;
      submit.textContent = mode === "register" ? "Creating account…" : "Signing in…";
      try {
        var data = await api("/auth/" + (mode === "register" ? "register" : "login"), { method: "POST", body: payload });
        setToken(data.token);
        state.user = data.user;
        toast(mode === "register" ? "Welcome to The UTME Advantage." : "Welcome back, " + data.user.name.split(" ")[0] + ".");
        navigate("home");
      } catch (error) {
        errorBox.textContent = error.message;
        errorBox.classList.remove("hidden");
      } finally {
        submit.disabled = false;
        submit.textContent = mode === "register" ? "Create my account" : "Sign in";
      }
    });
  }
  App.renderAuth = renderAuth;

  function logout(silent) {
    setToken("");
    state.user = null;
    if (!silent) toast("Signed out.");
    navigate("home");
    renderAuth();
  }
  App.logout = logout;

  /* --------------------------------- pages -------------------------------- */
  var pages = App.pages = {};

  pages.home = async function (host) {
    host.innerHTML = '<div class="stack"><div class="skeleton" style="height:110px"></div><div class="skeleton" style="height:80px"></div></div>';
    var data = await api("/dashboard");
    var stats = data.stats || {};
    var user = state.user || {};
    var first = String(user.name || "Student").split(" ")[0];
    var tiles = [
      ["practice", "📚", "Practice questions", "Topic drills from the question bank", "lav"],
      ["exams", "⏱️", "CBT examinations", "Timed, auto-marked, exam conditions", "mint"],
      ["library", "📄", "Knowledge Centre", "Read uploaded subject PDFs", "pink"],
      ["tutor", "🎓", "AI tutor", "Explanations and step-by-step help", "orange"]
    ].map(function (tile) {
      return '<button class="tile ' + tile[4] + '" data-action="go" data-path="' + tile[0] + '">' +
        '<span class="tile-icon">' + tile[1] + "</span><span><strong>" + tile[2] + "</strong><br>" +
        "<small>" + tile[3] + "</small></span></button>";
    }).join("");

    var announcements = (data.announcements || []).map(function (item) {
      return '<div class="list-item"><div class="meta"><strong>' + esc(item.title) + "</strong>" +
        '<small class="muted">' + fmtDate(item.created_at) + "</small>" +
        '<div style="font-size:.86rem;margin-top:.25rem;white-space:pre-wrap">' + esc(item.body) + "</div></div></div>";
    }).join("") || '<div class="empty">No announcements yet.</div>';

    var upcoming = (data.upcoming_exams || []).map(function (exam) {
      return '<div class="list-item"><div class="meta"><strong>' + esc(exam.title) + "</strong>" +
        "<small class=\"muted\">" + esc(exam.subject) + " · " + esc(exam.duration_minutes) + " minutes" +
        (exam.scheduled_at ? " · " + fmtDate(exam.scheduled_at) : "") + "</small></div>" +
        '<button class="btn sm" data-action="open-exam" data-id="' + exam.id + '">Open</button></div>';
    }).join("") || '<div class="empty">No published examinations yet.</div>';

    var recent = (data.recent_results || []).map(function (row) {
      var pct = Number(row.total) > 0 ? Math.round((Number(row.score) / Number(row.total)) * 100) : null;
      return '<div class="list-item"><div class="meta"><strong>' + esc(row.subject) + "</strong>" +
        '<small class="muted">' + fmtDate(row.submitted_at) + "</small></div>" +
        "<span>" + (pct === null ? '<span class="chip">—</span>' :
          '<span class="chip ' + (pct >= 50 ? "ok" : "bad") + '">' + pct + "%</span>") + "</span></div>";
    }).join("") || '<div class="empty">You have not written any examination yet.</div>';

    host.innerHTML =
      '<div class="stack">' +
      '<section class="hero"><h1>Welcome, ' + esc(first) + ".</h1>" +
      "<p>Everything you need for UTME success: practice, timed examinations, your PDF library and an AI tutor that explains what you missed.</p>" +
      '<div class="stats">' +
      '<div class="stat"><b>' + Number(stats.exams_taken || 0) + "</b><span>Exams taken</span></div>" +
      '<div class="stat"><b>' + (stats.average_percent === null || stats.average_percent === undefined ? "—" : stats.average_percent + "%") + "</b><span>Average</span></div>" +
      '<div class="stat"><b>' + Number(stats.questions_available || 0).toLocaleString() + "</b><span>Questions</span></div>" +
      '<div class="stat"><b>' + Number(stats.documents || 0) + "</b><span>PDF resources</span></div>" +
      "</div></section>" +
      '<div class="tiles">' + tiles + "</div>" +
      '<section class="card"><div class="card-head"><h3>Announcements</h3>' +
      '<button class="btn sm ghost" data-action="go" data-path="exams">Examinations</button></div>' +
      '<div class="list">' + announcements + "</div></section>" +
      '<section class="card"><div class="card-head"><h3>Upcoming examinations</h3></div>' +
      '<div class="list">' + upcoming + "</div></section>" +
      '<section class="card"><div class="card-head"><h3>Recent results</h3>' +
      '<button class="btn sm ghost" data-action="go" data-path="results">All results</button></div>' +
      '<div class="list">' + recent + "</div></section>" +
      "</div>";
  };

  pages.practice = async function (host) {
    host.innerHTML = '<div class="skeleton" style="height:120px"></div>';
    var data = await api("/subjects");
    var subjects = data.subjects || [];
    var grid = subjects.map(function (subject) {
      return '<button class="tile" data-action="practice-subject" data-id="' + subject.id + '" data-name="' + esc(subject.name) + '">' +
        '<span class="tile-icon">📘</span><span><strong>' + esc(subject.name) + "</strong><br>" +
        "<small>" + Number(subject.question_count || 0).toLocaleString() + " questions · " + esc(subject.exam_type) + "</small></span></button>";
    }).join("");
    host.innerHTML =
      '<div class="stack"><section class="card"><h1 style="font-size:1.3rem">Practice question bank</h1>' +
      '<p class="muted" style="margin:0">Choose a subject, then drill by topic, difficulty or mixed practice. Explanations appear immediately in practice mode.</p></section>' +
      (subjects.length ? '<div class="tiles">' + grid + "</div>" : '<div class="empty">No subjects available yet.</div>') + "</div>";
  };

  pages.exams = async function (host) {
    host.innerHTML = '<div class="skeleton" style="height:120px"></div>';
    var data = await api("/exams");
    var exams = data.exams || [];
    var list = exams.map(function (exam) {
      var status = exam.scheduled_at && new Date(exam.scheduled_at) > new Date()
        ? '<span class="chip warn">Scheduled ' + fmtDay(exam.scheduled_at) + "</span>"
        : '<span class="chip ok">Open</span>';
      return '<div class="card"><div class="row between" style="align-items:flex-start">' +
        '<div class="grow"><h3 style="margin-bottom:.15rem">' + esc(exam.title) + "</h3>" +
        '<div class="muted" style="font-size:.8rem">' + esc(exam.subject) + " · " + esc(exam.exam_type) +
        " · " + Number(exam.question_count) + " questions · " + Number(exam.duration_minutes) + " minutes</div></div>" + status + "</div>" +
        (exam.instructions ? '<p style="font-size:.86rem;color:#ccc;margin:.5rem 0">' + esc(exam.instructions) + "</p>" : "") +
        '<button class="btn primary block" data-action="open-exam" data-id="' + exam.id + '">View instructions &amp; start</button></div>';
    }).join("");
    host.innerHTML =
      '<div class="stack"><section class="card"><h1 style="font-size:1.3rem">CBT examinations</h1>' +
      '<p class="muted" style="margin:0">Timed, server-marked and automatically saved. If your phone closes the page, your answers are kept.</p></section>' +
      (exams.length ? list : '<div class="empty">No examination has been published yet.</div>') + "</div>";
  };

  pages.library = async function (host, params) {
    if (params && params.length) return renderReader(host, params[0]);
    var term = "";
    host.innerHTML =
      '<div class="stack"><section class="card"><h1 style="font-size:1.3rem">PDF Knowledge Centre</h1>' +
      '<p class="muted" style="margin:.2rem 0 .6rem">Search inside every published document, read on your phone and ask the AI tutor about what you read.</p>' +
      '<form id="docSearch" class="row" style="gap:.5rem"><input name="q" placeholder="Search a topic, e.g. photosynthesis" class="grow" autocomplete="off">' +
      '<button class="btn primary" type="submit">Search</button></form></section>' +
      '<div id="docResults"></div></div>';

    async function load(query) {
      var box = document.getElementById("docResults");
      box.innerHTML = '<div class="skeleton" style="height:90px"></div>';
      var data = query && query.length >= 2 ? await api("/pdfs/search?q=" + encodeURIComponent(query)) : await api("/pdfs");
      var docs = data.documents || [];
      var cards = docs.map(function (doc) {
        return '<div class="list-item"><div class="meta"><strong>' + esc(doc.title) + "</strong>" +
          '<small class="muted">' + esc(doc.subject || "General") + " · " + Number(doc.pages || 0) + " pages" +
          (doc.topic ? " · " + esc(doc.topic) : "") + "</small>" +
          (doc.description ? '<div style="font-size:.82rem;color:#bbb;margin-top:.2rem">' + esc(doc.description) + "</div>" : "") +
          '</div><button class="btn sm" data-action="open-doc" data-id="' + doc.id + '">Read</button></div>';
      }).join("") || '<div class="empty">No document matches that search.</div>';

      var matches = (data.matches || []).map(function (match) {
        return '<div class="list-item"><div class="meta"><strong>' + esc(match.title) + " — page " + Number(match.page) + "</strong>" +
          '<small class="muted" style="white-space:normal">' + esc(String(match.content || "").slice(0, 220)) + "…</small></div>" +
          '<button class="btn sm ghost" data-action="open-doc" data-id="' + match.pdf_id + '" data-page="' + match.page + '">Open</button></div>';
      }).join("");

      box.innerHTML =
        (matches ? '<section class="card" style="margin-bottom:.8rem"><h3>Inside the documents</h3><div class="list">' + matches + "</div></section>" : "") +
        '<section class="card"><div class="card-head"><h3>' + (query ? "Documents" : "All documents") + "</h3></div>" +
        '<div class="list">' + cards + "</div></section>";
    }

    document.getElementById("docSearch").addEventListener("submit", function (event) {
      event.preventDefault();
      term = event.target.q.value.trim();
      load(term).catch(function (error) { toast(error.message, true); });
    });
    await load("");
  };

  async function renderReader(host, id) {
    var page = 1;
    var doc = null;
    host.innerHTML = '<div class="skeleton" style="height:200px"></div>';

    async function load(nextPage) {
      var data = await api("/pdfs/" + id + "?page=" + nextPage);
      doc = data.document;
      var pages = data.pages || [];
      var body = pages.map(function (chunk) {
        return '<article class="reader-page" style="margin-bottom:1rem"><div class="muted" style="font-size:.7rem;text-transform:uppercase;letter-spacing:.08em;margin-bottom:.3rem">Page ' +
          Number(chunk.page) + "</div>" + esc(chunk.content) + "</article>";
      }).join("") || '<div class="empty">This document has no extracted text.</div>';

      host.innerHTML =
        '<div class="stack"><section class="card"><div class="row between"><div class="grow">' +
        '<h1 style="font-size:1.15rem;margin-bottom:.1rem">' + esc(doc.title) + "</h1>" +
        '<div class="muted" style="font-size:.78rem">' + esc(doc.subject || "General") + " · " + Number(doc.pages || 0) + " pages</div></div>" +
        '<a class="btn sm" href="/api/pdfs/' + doc.id + '/file" target="_blank" rel="noopener">Open PDF</a></div>' +
        (doc.description ? '<p style="font-size:.86rem;color:#ccc;margin:.5rem 0 0">' + esc(doc.description) + "</p>" : "") + "</section>" +
        '<section class="reader">' + body + "</section>" +
        '<div class="row between"><button class="btn" data-action="doc-page" data-page="' + Math.max(1, nextPage - 1) + '" ' + (nextPage <= 1 ? "disabled" : "") + ">‹ Previous</button>" +
        '<span class="muted" style="font-size:.8rem">Page ' + nextPage + " of " + Number(doc.pages || 1) + "</span>" +
        '<button class="btn" data-action="doc-page" data-page="' + (nextPage + 1) + '" ' + (nextPage >= Number(doc.pages || 1) ? "disabled" : "") + ">Next ›</button></div>" +
        '<button class="btn warn block" data-action="ask-doc" data-id="' + doc.id + '" data-title="' + esc(doc.title) + '">Ask the AI tutor about this document</button>' +
        "</div>";
    }
    App._docLoad = load;
    await load(page);
  }

  pages.tutor = async function (host, params) {
    var status = { configured: false };
    try { status = await api("/ai/status"); } catch (e) {}
    var activeId = params && params.length ? params[0] : null;

    if (!status.configured) {
      host.innerHTML =
        '<div class="stack"><section class="card"><h1 style="font-size:1.3rem">AI Learning Assistant</h1>' +
        '<div class="alert warn" style="margin-top:.5rem">The AI tutor is not active yet. An administrator must add an AI provider key ' +
        "(<code>OPENAI_API_KEY</code>, <code>OPENROUTER_API_KEY</code>, <code>GROQ_API_KEY</code> or <code>GEMINI_API_KEY</code>) in the environment settings. " +
        "Until then no answers are generated — this page will never show invented responses.</div>" +
        '<p class="muted" style="font-size:.85rem;margin-top:.6rem">Your PDF library, practice questions and results remain fully available.</p>' +
        '<button class="btn primary block" data-action="go" data-path="library">Open the Knowledge Centre</button></section></div>';
      return;
    }

    host.innerHTML = '<div class="skeleton" style="height:120px"></div>';
    var convos = await api("/ai/conversations");
    var list = (convos.conversations || []).map(function (chat) {
      return '<div class="list-item"><div class="meta"><strong>' + esc(chat.title) + "</strong>" +
        '<small class="muted">' + fmtDate(chat.updated_at || chat.created_at) + " · " + Number(chat.message_count || 0) + " messages</small></div>" +
        '<button class="btn sm" data-action="open-chat" data-id="' + chat.id + '">Open</button></div>';
    }).join("") || '<div class="empty">No conversations yet. Start a new one below.</div>';

    host.innerHTML =
      '<div class="stack">' +
      '<section class="card"><div class="row between"><div class="grow"><h1 style="font-size:1.25rem;margin-bottom:.1rem">AI Learning Assistant</h1>' +
      '<div class="muted" style="font-size:.78rem">' + esc(status.provider || "") + " · " + esc(status.model || "") +
      " · " + Number(status.documents_indexed || 0) + " indexed sections</div></div></div>" +
      '<button class="btn primary block" style="margin-top:.6rem" data-action="new-chat">Start a new conversation</button></section>' +
      '<section class="card"><div class="card-head"><h3>Your conversations</h3></div><div class="list">' + list + "</div></section>" +
      "</div>";

    if (activeId) renderChat(host, activeId);
  };

  async function renderChat(host, chatId) {
    var data = await api("/ai/conversations/" + chatId);
    var messages = data.messages || [];
    var bubbles = messages.map(function (msg) {
      var sources = (msg.citations || []).map(function (cite) {
        return '<div>📄 ' + esc(cite.title) + (cite.page ? " — page " + Number(cite.page) : "") + "</div>";
      }).join("");
      return '<div class="msg ' + (msg.role === "user" ? "user" : "assistant") + '">' +
        (msg.role === "user" ? esc(msg.content).replace(/\n/g, "<br>") : markdown(msg.content)) +
        (sources ? '<div class="sources">' + sources + "</div>" : "") + "</div>";
    }).join("") || '<div class="empty">Ask your first question below.</div>';

    host.innerHTML =
      '<div class="stack" style="padding-bottom:.5rem">' +
      '<section class="card"><div class="row between"><div class="grow"><h2 style="font-size:1.05rem;margin:0">' + esc(data.conversation.title) + "</h2>" +
      '<small class="muted">Answers are generated by AI. Verify important facts with your textbooks.</small></div>' +
      '<button class="btn sm ghost" data-action="go" data-path="tutor">All chats</button></div></section>' +
      '<section class="card"><div class="chat-scroll" id="chatScroll">' + bubbles + "</div></section>" +
      '<form class="chat-input" id="chatForm"><textarea name="message" rows="1" placeholder="Ask anything: explain photosynthesis, solve this calculation…" required></textarea>' +
      '<button class="btn primary" type="submit" id="chatSend">Send</button></form></div>';

    var scroll = document.getElementById("chatScroll");
    if (scroll) scroll.scrollIntoView({ block: "end" });

    document.getElementById("chatForm").addEventListener("submit", async function (event) {
      event.preventDefault();
      var form = event.target;
      var message = form.message.value.trim();
      if (!message) return;
      var send = document.getElementById("chatSend");
      form.message.value = "";
      send.disabled = true;
      send.textContent = "…";
      scroll.insertAdjacentHTML("beforeend", '<div class="msg user">' + esc(message).replace(/\n/g, "<br>") + "</div>");
      scroll.insertAdjacentHTML("beforeend", '<div class="msg assistant" id="thinking"><span class="spinner"></span> Thinking…</div>');
      scroll.scrollIntoView({ block: "end" });
      try {
        var reply = await api("/ai/chat", {
          method: "POST",
          body: { conversation_id: Number(chatId), message: message }
        });
        var thinking = document.getElementById("thinking");
        if (thinking) thinking.remove();
        var sources = (reply.citations || []).map(function (cite) {
          return '<div>📄 ' + esc(cite.title) + (cite.page ? " — page " + Number(cite.page) : "") + "</div>";
        }).join("");
        scroll.insertAdjacentHTML("beforeend",
          '<div class="msg assistant">' + markdown(reply.answer || "") +
          (sources ? '<div class="sources">' + sources + "</div>" : "") + "</div>");
        scroll.scrollIntoView({ block: "end" });
      } catch (error) {
        var box = document.getElementById("thinking");
        if (box) box.remove();
        toast(error.message, true);
        scroll.insertAdjacentHTML("beforeend",
          '<div class="msg assistant"><span class="muted">The tutor could not answer: ' + esc(error.message) + "</span></div>");
      } finally {
        send.disabled = false;
        send.textContent = "Send";
      }
    });
  }

  pages.results = async function (host) {
    host.innerHTML = '<div class="skeleton" style="height:120px"></div>';
    var data = await api("/results?limit=50");
    var rows = data.results || [];
    var list = rows.map(function (row) {
      var pct = Number(row.total) > 0 ? Math.round((Number(row.score) / Number(row.total)) * 100) : null;
      return '<div class="list-item"><div class="meta"><strong>' + esc(row.exam_title || row.subject) + "</strong>" +
        '<small class="muted">' + esc(row.subject) + " · " + fmtDate(row.submitted_at) + "</small></div>" +
        "<div class=\"row tight\">" + (pct === null ? "" : '<span class="chip ' + (pct >= 50 ? "ok" : "bad") + '">' + pct + "%</span>") +
        (row.released === false ? '<span class="chip warn">Awaiting release</span>' :
          '<button class="btn sm" data-action="open-result" data-id="' + row.id + '">Review</button>') + "</div></div>";
    }).join("") || '<div class="empty">No results yet. Sit an examination to see your score here.</div>';
    host.innerHTML =
      '<div class="stack"><section class="card"><h1 style="font-size:1.3rem">My results</h1>' +
      '<p class="muted" style="margin:0">Objective papers are marked on the server the moment you submit. Your review unlocks when the administrator releases results.</p></section>' +
      '<section class="card"><div class="list">' + list + "</div></section></div>";
  };

  pages.result = async function (host, params) {
    var id = params[0];
    host.innerHTML = '<div class="skeleton" style="height:160px"></div>';
    var data = await api("/results/" + id);
    var result = data.result || {};
    var questions = data.questions || [];
    var review = questions.map(function (q, index) {
      var options = q.options || {};
      var keys = Object.keys(options);
      var given = q.given;
      var opts = keys.map(function (key) {
        var cls = "option";
        if (key === q.correct_answer) cls += " correct";
        else if (given && key === String(given)) cls += " wrong";
        return '<div class="' + cls + '"><span class="letter">' + esc(key) + '</span><span class="opt-body">' +
          esc(options[key]) + (key === q.correct_answer ? " ✓" : "") + "</span></div>";
      }).join("");
      return '<section class="card"><div class="row between" style="margin-bottom:.3rem">' +
        '<span class="chip">Q' + (index + 1) + "</span>" +
        '<span class="chip ' + (given ? (String(given).toUpperCase() === String(q.correct_answer).toUpperCase() ? "ok" : "bad") : "warn") + '">' +
        (given ? "Answered " + esc(String(given).toUpperCase()) : "Not answered") + "</span></div>" +
        '<div class="q-text">' + esc(q.question) + "</div>" +
        (q.image_url ? '<img src="' + esc(q.image_url) + '" alt="Question diagram" loading="lazy">' : "") +
        '<div class="options">' + opts + "</div>" +
        (q.explanation ? '<div class="alert ok" style="margin-top:.6rem"><strong>Explanation:</strong> ' + esc(q.explanation) + "</div>" : "") +
        '<button class="btn sm ghost" style="margin-top:.5rem" data-action="ask-question" data-index="' + (index + 1) + '" data-id="' + esc(q.id) + '">Ask the tutor about this question</button>' +
        "</section>";
    }).join("");

    host.innerHTML =
      '<div class="stack"><section class="hero"><h1 style="font-size:1.25rem">' + esc(result.exam_title || result.subject) + "</h1>" +
      '<p style="margin:0 0 .6rem">' + esc(result.subject) + " · submitted " + fmtDate(result.submitted_at) + "</p>" +
      '<div class="stats"><div class="stat"><b>' + Number(result.score || 0) + "/" + Number(result.total || 0) + "</b><span>Score</span></div>" +
      '<div class="stat"><b>' + (result.percent === null || result.percent === undefined ? "—" : result.percent + "%") + "</b><span>Percentage</span></div>" +
      '<div class="stat"><b>' + (result.pass_mark === undefined || result.pass_mark === null ? "—" : result.pass_mark + "%") + "</b><span>Pass mark</span></div>" +
      '<div class="stat"><b>' + questions.length + "</b><span>Questions</span></div></div></section>" +
      (questions.length ? review : '<div class="empty">Detailed review is not available for this paper.</div>') +
      '<button class="btn warn block" data-action="ask-exam">Ask the AI tutor to review this paper</button></div>';
    App._lastResult = result;
  };

  pages.profile = async function (host) {
    var user = state.user || {};
    var data = await api("/auth/me").catch(function () { return { user: user }; });
    user = data.user || user;
    host.innerHTML =
      '<div class="stack"><section class="card"><h1 style="font-size:1.25rem">My profile</h1>' +
      '<div class="list" style="margin-top:.5rem"><div class="list-item"><div class="meta"><strong>' + esc(user.name) + "</strong>" +
      '<small class="muted">' + esc(user.email) + "</small></div><span class=\"chip\">" + esc((user.role || "").toUpperCase()) + "</span></div>" +
      '<div class="list-item"><div class="meta"><strong>Account status</strong><small class="muted">Member since ' + fmtDay(user.created_at) + "</small></div>" +
      '<span class="chip ' + (user.status === "suspended" ? "bad" : "ok") + '">' + esc(user.status || "active") + "</span></div></div></section>" +
      '<section class="card"><h3>Change password</h3><form id="pwForm">' +
      '<label class="field"><span>Current password</span><input name="current_password" type="password" autocomplete="current-password" required></label>' +
      '<label class="field"><span>New password</span><input name="new_password" type="password" autocomplete="new-password" minlength="8" required></label>' +
      '<div class="alert bad hidden" id="pwError"></div><button class="btn primary block" type="submit">Update password</button></form></section>' +
      (user.role === "admin" ? '<button class="btn block" data-action="go" data-path="admin">Open admin control centre</button>' : "") +
      '<button class="btn danger block" data-action="logout">Sign out</button></div>';

    document.getElementById("pwForm").addEventListener("submit", async function (event) {
      event.preventDefault();
      var form = event.target;
      var box = document.getElementById("pwError");
      box.classList.add("hidden");
      try {
        await api("/auth/password", {
          method: "POST",
          body: { current_password: form.current_password.value, new_password: form.new_password.value }
        });
        form.reset();
        toast("Password updated.");
      } catch (error) {
        box.textContent = error.message;
        box.classList.remove("hidden");
      }
    });
  };

  /* ------------------------------ exam engine ----------------------------- */
  var exam = null;

  async function openExamScreen(attemptId, meta) {
    navigate("exam/" + attemptId);
    return meta;
  }

  async function startExamModal(examId) {
    var data = await api("/exams/" + examId);
    var e = data.exam;
    var html =
      "<h3>" + esc(e.title) + "</h3>" +
      '<div class="row tight" style="margin-bottom:.6rem"><span class="chip">' + esc(e.subject) + "</span>" +
      '<span class="chip">' + Number(e.question_count) + " questions</span>" +
      '<span class="chip">' + Number(e.duration_minutes) + " minutes</span>" +
      '<span class="chip">Pass ' + Number(e.pass_mark) + "%</span></div>" +
      '<div class="alert" style="margin-bottom:.6rem;white-space:pre-wrap">' +
      esc(e.instructions || "Answer all questions. Your progress is saved automatically. The paper submits itself when the timer ends.") + "</div>" +
      '<button class="btn primary block" data-action="begin-exam" data-id="' + e.id + '">Start examination</button>';
    modal("Examination instructions", html);
  }

  async function beginExam(examId) {
    closeModal();
    try {
      var data = await api("/exams/" + examId + "/start", { method: "POST", body: {} });
      toast(data.resumed ? "Resuming your saved attempt." : "Examination started. Good luck!");
      navigate("exam/" + data.attempt.id);
    } catch (error) {
      toast(error.message, true);
    }
  }

  async function practiceSubjectModal(subjectId, name) {
    var topics = await api("/topics?subject_id=" + subjectId).catch(function () { return { topics: [] }; });
    var topicOptions = (topics.topics || []).map(function (topic) {
      return '<option value="' + esc(topic.name) + '">' + esc(topic.name) + " (" + Number(topic.question_count || 0) + ")</option>";
    }).join("");
    modal("Practice " + name,
      '<form id="practiceForm">' +
      '<div class="grid-2"><label class="field"><span>Topic</span><select name="topic"><option value="">All topics</option>' + topicOptions + "</select></label>" +
      '<label class="field"><span>Difficulty</span><select name="difficulty"><option value="">Mixed</option><option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option></select></label></div>' +
      '<div class="grid-2"><label class="field"><span>Questions</span><select name="count"><option>10</option><option selected>20</option><option>40</option></select></label>' +
      '<label class="field"><span>Mode</span><select name="timed"><option value="no">Untimed practice</option><option value="yes">Timed</option></select></label></div>' +
      '<button class="btn primary block" type="submit">Start practice</button></form>');

    document.getElementById("practiceForm").addEventListener("submit", async function (event) {
      event.preventDefault();
      var form = event.target;
      var timed = form.timed.value === "yes";
      try {
        var data = await api("/practice/start", {
          method: "POST",
          body: {
            subject_id: Number(subjectId),
            count: Number(form.count.value),
            topic: form.topic.value || null,
            difficulty: form.difficulty.value || null,
            timed: timed,
            duration_minutes: timed ? 20 : null
          }
        });
        closeModal();
        navigate("exam/" + data.attempt.id);
      } catch (error) {
        toast(error.message, true);
      }
    });
  }

  pages.exam = async function (host, params) {
    var attemptId = params[0];
    var data = await api("/attempts/" + attemptId);
    var questions = data.questions || [];
    var attempt = data.attempt || {};

    if (!questions.length && attempt.exam_id) {
      var resumed = await api("/exams/" + attempt.exam_id + "/start", { method: "POST", body: {} });
      questions = resumed.questions || [];
    }
    if (attempt.status && attempt.status !== "in_progress") {
      navigate("result/" + attemptId);
      return;
    }
    if (!questions.length) {
      host.innerHTML = '<div class="empty">This paper has no questions.</div>';
      return;
    }

    exam = {
      id: attemptId,
      examId: attempt.exam_id || null,
      questions: questions,
      answers: data.answers || {},
      flagged: new Set((data.flagged || []).map(String)),
      index: 0,
      endsAt: attempt.ends_at ? new Date(attempt.ends_at).getTime() : null,
      title: attempt.title || "Practice",
      subject: attempt.subject || ""
    };

    var saveTimer = null;
    var submitting = false;

    async function persistAnswers() {
      try {
        await api("/attempts/" + exam.id + "/answers", { method: "PUT", body: { answers: exam.answers } });
      } catch (error) {
        toast("Could not save progress: " + error.message, true);
      }
    }
    function queueSave() {
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(persistAnswers, 700);
    }

    function paint() {
      var q = exam.questions[exam.index];
      var total = exam.questions.length;
      var answered = Object.keys(exam.answers).filter(function (key) {
        return exam.answers[key] !== null && exam.answers[key] !== undefined && exam.answers[key] !== "";
      }).length;
      var options = Object.keys(q.options || {}).map(function (key) {
        var selected = String(exam.answers[String(q.id)] || "").toUpperCase() === key.toUpperCase();
        return '<button type="button" class="option' + (selected ? " selected" : "") + '" data-action="choose" data-key="' + esc(key) + '">' +
          '<span class="letter">' + esc(key) + '</span><span class="opt-body">' + esc(q.options[key]) + "</span></button>";
      }).join("");
      var palette = exam.questions.map(function (item, index) {
        var cls = "";
        var given = exam.answers[String(item.id)];
        if (given) cls += " answered";
        if (exam.flagged.has(String(item.id))) cls += " flagged";
        if (index === exam.index) cls += " current";
        return '<button type="button" class="' + cls.trim() + '" data-action="jump" data-index="' + index + '">' + (index + 1) + "</button>";
      }).join("");

      host.innerHTML =
        '<div class="exam-shell">' +
        '<div class="exam-bar"><div class="grow"><strong style="font-family:var(--font-serif);font-size:.95rem">' + esc(exam.title) + "</strong>" +
        '<div class="muted" style="font-size:.72rem">Question ' + (exam.index + 1) + " of " + total + " · " + answered + " answered</div></div>" +
        '<div class="timer" id="examTimer">--:--</div></div>' +
        '<div class="q-card"><div class="row between" style="margin-bottom:.4rem"><span class="chip">Q' + (exam.index + 1) + "</span>" +
        (exam.flagged.has(String(q.id)) ? '<span class="chip warn">Flagged</span>' : "") + "</div>" +
        '<div class="q-text">' + esc(q.question) + "</div>" +
        (q.image_url ? '<img src="' + esc(q.image_url) + '" alt="Question diagram" loading="lazy">' : "") +
        '<div class="options">' + options + "</div>" +
        (q.question_type === "theory" ? '<textarea id="theoryAnswer" placeholder="Type your theory answer…" style="margin-top:.6rem">' +
          esc((data.theory_answers || {})[String(q.id)] || "") + "</textarea>" : "") +
        "</div>" +
        '<div class="row between"><button class="btn" data-action="prev">‹ Previous</button>' +
        '<button class="btn" data-action="flag">' + (exam.flagged.has(String(q.id)) ? "Unflag" : "⚑ Flag") + "</button>" +
        '<button class="btn" data-action="next">Next ›</button></div>' +
        '<section class="card"><div class="card-head"><h3 style="margin:0">Question map</h3><span class="muted" style="font-size:.75rem">' + answered + "/" + total + '</span></div>' +
        '<div class="palette">' + palette + "</div>" +
        '<div class="legend" style="margin-top:.5rem"><span>🟩 answered</span><span>🟧 flagged</span><span>⬛ unanswered</span></div>' +
        '<div class="row tight" style="margin-top:.6rem"><button class="btn sm ghost" data-action="first-unanswered">First unanswered</button>' +
        '<span class="muted" style="font-size:.75rem" id="saveState"></span></div></section>' +
        '<button class="btn primary block" data-action="submit-exam">Submit examination</button>' +
        "</div>";

      var area = document.getElementById("theoryAnswer");
      if (area) {
        area.addEventListener("input", function () {
          data.theory_answers = data.theory_answers || {};
          data.theory_answers[String(q.id)] = area.value;
        });
      }
      tick();
    }

    function tick() {
      var node = document.getElementById("examTimer");
      if (!node) return;
      if (!exam.endsAt) { node.textContent = "Untimed"; node.classList.remove("low", "critical"); return; }
      var remaining = exam.endsAt - Date.now();
      if (remaining <= 0) {
        node.textContent = "00:00";
        node.className = "timer critical";
        submit(true);
        return;
      }
      var mins = Math.floor(remaining / 60000);
      var secs = Math.floor((remaining % 60000) / 1000);
      node.textContent = (mins < 10 ? "0" : "") + mins + ":" + (secs < 10 ? "0" : "") + secs;
      node.className = "timer" + (remaining < 60000 ? " critical" : remaining < 300000 ? " low" : "");
    }

    async function submit(auto) {
      if (submitting) return;
      if (!auto) {
        var unanswered = exam.questions.length - Object.keys(exam.answers).filter(function (k) {
          return exam.answers[k];
        }).length;
        var confirmed = await confirmDialog("Submit examination?",
          unanswered > 0
            ? "You still have " + unanswered + " unanswered question(s). You cannot return after submitting."
            : "All questions answered. Submit for marking?");
        if (!confirmed) return;
      }
      submitting = true;
      try {
        if (saveTimer) clearTimeout(saveTimer);
        await api("/attempts/" + exam.id + "/answers", { method: "PUT", body: { answers: exam.answers } });
        var payload = { answers: exam.answers };
        if (data.theory_answers && Object.keys(data.theory_answers).length) payload.theory_answers = data.theory_answers;
        var result = await api("/attempts/" + exam.id + "/submit", { method: "POST", body: payload });
        exam = null;
        toast(auto ? "Time up — your paper was submitted." : "Submitted. Your paper has been marked.");
        navigate("result/" + attemptId);
        return result;
      } catch (error) {
        toast(error.message, true);
      } finally {
        submitting = false;
      }
    }

    App._examAction = async function (action, target) {
      if (!exam) return;
      if (action === "choose") {
        exam.answers[String(exam.questions[exam.index].id)] = target.getAttribute("data-key");
        var stateNode = document.getElementById("saveState");
        if (stateNode) stateNode.textContent = "Saving…";
        queueSave();
        paint();
        var node = document.getElementById("saveState");
        if (node) node.textContent = "Saved on this device; syncing…";
        return;
      }
      if (action === "jump") { exam.index = Number(target.getAttribute("data-index")); paint(); return; }
      if (action === "prev") { exam.index = Math.max(0, exam.index - 1); paint(); return; }
      if (action === "next") { exam.index = Math.min(exam.questions.length - 1, exam.index + 1); paint(); return; }
      if (action === "flag") {
        var id = String(exam.questions[exam.index].id);
        if (exam.flagged.has(id)) exam.flagged.delete(id); else exam.flagged.add(id);
        api("/attempts/" + exam.id + "/flags", { method: "PUT", body: { flagged: Array.from(exam.flagged) } }).catch(function () {});
        paint();
        return;
      }
      if (action === "first-unanswered") {
        var missing = exam.questions.findIndex(function (q) { return !exam.answers[String(q.id)]; });
        if (missing >= 0) exam.index = missing; else toast("Every question is answered.");
        paint();
        return;
      }
      if (action === "submit-exam") { submit(false); return; }
    };

    paint();
    var timer = setInterval(tick, 1000);
    var warn = function (event) { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    cleanup = function () {
      clearInterval(timer);
      window.removeEventListener("beforeunload", warn);
      exam = null;
      App._examAction = null;
    };
  };

  function confirmDialog(title, message) {
    return new Promise(function (resolve) {
      var wrap = modal(title,
        '<p style="font-size:.92rem">' + esc(message) + "</p>" +
        '<div class="row tight" style="margin-top:.6rem"><button class="btn grow" data-confirm="no">Cancel</button>' +
        '<button class="btn primary grow" data-confirm="yes">Confirm</button></div>', { focus: false });
      wrap.addEventListener("click", function (event) {
        var btn = event.target.closest("[data-confirm]");
        if (!btn) return;
        closeModal();
        resolve(btn.getAttribute("data-confirm") === "yes");
      });
    });
  }
  App.confirm = confirmDialog;

  /* --------------------------------- render -------------------------------- */
  async function render() {
    if (cleanup) { cleanup(); cleanup = null; }
    if (!token()) { renderAuth(); return; }
    var route = parseRoute();
    if (!state.user) {
      try {
        var me = await api("/auth/me");
        state.user = me.user;
      } catch (error) {
        renderAuth();
        return;
      }
    }
    if (route.name === "admin" && state.user.role !== "admin") {
      shell('<div class="empty">Administrator access is required.</div>', "profile", { back: true });
      return;
    }

    var needsBack = ["exam", "result", "doc", "profile"].indexOf(route.name) >= 0 || (route.name === "admin" && route.params.length > 0);
    shell('<div class="skeleton" style="height:120px"></div>', route.name === "doc" ? "library" : route.name, { back: needsBack });

    try {
      if (route.name === "admin") {
        if (!window.Admin) throw new Error("Admin interface failed to load. Refresh the page.");
        await window.Admin.render(view(), route.params);
      } else if (pages[route.name]) {
        await pages[route.name](view(), route.params);
      } else {
        view().innerHTML = '<div class="empty">Page not found. <a href="#/home">Go home</a></div>';
      }
      window.scrollTo({ top: 0, behavior: "instant" in window ? "instant" : "auto" });
    } catch (error) {
      view().innerHTML = '<div class="alert bad">' + esc(error.message) + "</div>" +
        '<button class="btn" style="margin-top:.6rem" data-action="go" data-path="home">Back to dashboard</button>';
    }
  }
  App.render = render;

  /* ------------------------------ interactions ----------------------------- */
  document.addEventListener("click", async function (event) {
    var target = event.target.closest("[data-action]");
    if (!target) return;
    var action = target.getAttribute("data-action");

    if (action === "open-drawer") {
      document.querySelector(".drawer").classList.add("open");
      document.querySelector(".drawer-backdrop").classList.add("open");
      return;
    }
    if (action === "close-drawer") {
      document.querySelector(".drawer").classList.remove("open");
      document.querySelector(".drawer-backdrop").classList.remove("open");
      return;
    }
    if (action === "back") {
      if (history.length > 1) history.back();
      else navigate("home");
      return;
    }
    if (action === "go") { navigate(target.getAttribute("data-path")); return; }
    if (action === "logout") { logout(); return; }
    if (action === "close-modal") { closeModal(); return; }
    if (action === "auth-tab") {
      var tab = target.getAttribute("data-tab");
      var form = document.getElementById("authForm");
      form.setAttribute("data-mode", tab);
      document.querySelectorAll('[data-action="auth-tab"]').forEach(function (node) {
        node.classList.toggle("active", node === target);
      });
      document.querySelectorAll("[data-register-only]").forEach(function (node) {
        node.style.display = tab === "register" ? "" : "none";
      });
      document.getElementById("authSubmit").textContent = tab === "register" ? "Create my account" : "Sign in";
      form.password.setAttribute("autocomplete", tab === "register" ? "new-password" : "current-password");
      return;
    }
    if (action === "open-exam") {
      try { await startExamModal(target.getAttribute("data-id")); } catch (error) { toast(error.message, true); }
      return;
    }
    if (action === "begin-exam") { beginExam(target.getAttribute("data-id")); return; }
    if (action === "practice-subject") {
      try {
        await practiceSubjectModal(target.getAttribute("data-id"), target.getAttribute("data-name"));
      } catch (error) { toast(error.message, true); }
      return;
    }
    if (action === "open-doc") {
      var page = target.getAttribute("data-page");
      navigate("library/" + target.getAttribute("data-id"));
      if (page && App._docLoad) setTimeout(function () { App._docLoad(Number(page)); }, 400);
      return;
    }
    if (action === "doc-page" && App._docLoad) { App._docLoad(Number(target.getAttribute("data-page"))); return; }
    if (action === "open-result") { navigate("result/" + target.getAttribute("data-id")); return; }
    if (action === "open-chat") { navigate("tutor/" + target.getAttribute("data-id")); return; }
    if (action === "new-chat") {
      try {
        var chat = await api("/ai/conversations", { method: "POST", body: { title: "Study session " + new Date().toLocaleDateString("en-NG") } });
        navigate("tutor/" + chat.conversation.id);
      } catch (error) { toast(error.message, true); }
      return;
    }
    if (action === "ask-doc" || action === "ask-exam" || action === "ask-question") {
      var prompt = "";
      if (action === "ask-doc") {
        prompt = "Explain the key ideas in the document \"" + (target.getAttribute("data-title") || "this document") + "\" and summarise it for UTME revision.";
      } else if (action === "ask-exam") {
        var last = App._lastResult || {};
        prompt = "I just wrote " + (last.subject || "an examination") + " and scored " + (last.score || 0) + "/" + (last.total || 0) +
          ". Based on the questions I got wrong, what should I revise first?";
      } else {
        prompt = "Explain question " + target.getAttribute("data-index") + " of my " + ((App._lastResult || {}).subject || "past") +
          " paper: why is the correct answer right and why are the other options wrong?";
      }
      try {
        var created = await api("/ai/conversations", { method: "POST", body: { title: "Revision help" } });
        navigate("tutor/" + created.conversation.id);
        setTimeout(function () {
          var box = document.querySelector('#chatForm textarea[name="message"]');
          if (box) { box.value = prompt; box.focus(); }
        }, 700);
      } catch (error) { toast(error.message, true); }
      return;
    }
    if (action === "choose" || action === "jump" || action === "prev" || action === "next" ||
        action === "flag" || action === "submit-exam" || action === "first-unanswered") {
      if (App._examAction) await App._examAction(action, target);
      return;
    }
  });

  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") closeModal();
  });

  window.addEventListener("hashchange", function () {
    render().catch(function (error) { toast(error.message, true); });
  });

  /* ---------------------------------- boot -------------------------------- */
  async function boot() {
    try {
      var health = await fetch("/api/health").then(function (r) { return r.json(); });
      if (health && health.storage) state.storage = health.storage;
      if (health && health.ai_configured === false) state.aiConfigured = false;
    } catch (e) {}
    await render();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
