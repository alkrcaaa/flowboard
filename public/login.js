"use strict";
(function () {
  try {
    const t = localStorage.getItem("flowboard-theme") || "dark";
    document.documentElement.dataset.theme = t;
  } catch (_) { /* ignore */ }
  const form = document.getElementById("loginForm");
  const err = document.getElementById("loginErr");
  const btn = document.getElementById("loginBtn");
  form.addEventListener("submit", async e => {
    e.preventDefault();
    err.hidden = true;
    btn.disabled = true;
    try {
      const r = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          username: document.getElementById("uName").value.trim(),
          password: document.getElementById("uPass").value,
        }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        err.textContent = d.error || "Giriş başarısız.";
        err.hidden = false;
        btn.disabled = false;
        return;
      }
      location.replace("/");
    } catch (_) {
      err.textContent = "Sunucuya ulaşılamadı.";
      err.hidden = false;
      btn.disabled = false;
    }
  });
})();
