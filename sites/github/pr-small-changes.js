(() => {
  const { register, fetchText } = sitemods;
  const PR_PAGE = /^\/modularml\/infra\/pull\/(\d+)(\/|$)/;
  const ENDPOINT = "http://127.0.0.1:9917/pr/";
  const LIVE = new Set(["queued", "reviewing"]);
  const LABELS = {
    unseen: "not seen",
    queued: "queued",
    reviewing: "reviewing…",
    waiting: "waiting",
    stale: "stale",
    approved: "approved",
    hold: "hold",
    skipped: "skipped",
    none: "no action",
  };

  let current = null;
  let timer = null;

  async function load(number) {
    try {
      return JSON.parse(await fetchText(`${ENDPOINT}${number}`));
    } catch (e) {
      return { status: "error", detail: e.message, runs: [] };
    }
  }

  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter((c) => c != null));
    return node;
  }

  function prose(text) {
    const div = el("div", { className: "sitemods-sc-text" });
    for (const part of (text ?? "").split(/(`[^`]+`)/)) {
      div.append(part.startsWith("`") && part.endsWith("`") ? el("code", { textContent: part.slice(1, -1) }) : part);
    }
    return div;
  }

  function run(r) {
    return el(
      "div",
      { className: "sitemods-sc-run" },
      el("div", { className: "sitemods-sc-meta", textContent: `${r.time} · ${(r.sha ?? "").slice(0, 9)} · ${r.class ?? ""}` }),
      r.gate ? el("div", { textContent: `gate: ${r.gate}` }) : null,
      r.evidence ? el("div", { className: "sitemods-sc-meta", textContent: r.evidence }) : null,
      r.action ? el("div", { textContent: `action: ${r.action}` }) : null,
      r.text ? prose(r.text) : null
    );
  }

  function popover(data) {
    const [latest, ...older] = data.runs ?? [];
    const box = el(
      "div",
      { className: "sitemods-sc-pop" },
      el("div", { className: "sitemods-sc-head", textContent: `small-changes: ${LABELS[data.status] ?? data.status}` }),
      data.detail ? el("div", { className: "sitemods-sc-meta", textContent: data.detail }) : null,
      data.verdict?.text ? prose(data.verdict.text) : null,
      latest ? run(latest) : el("div", { className: "sitemods-sc-meta", textContent: "no runs recorded" })
    );
    if (older.length) {
      const details = el("details", {}, el("summary", { textContent: `${older.length} earlier run(s)` }));
      for (const r of older) details.append(run(r));
      box.append(details);
    }
    return box;
  }

  function render(badge, data) {
    badge.textContent = `small-changes: ${LABELS[data.status] ?? data.status}`;
    badge.dataset.status = data.status;
    badge.title = data.detail ?? "";
    document.querySelector(".sitemods-sc-pop")?.remove();
    badge._data = data;
  }

  async function refresh(badge, number) {
    const data = await load(number);
    if (current !== badge) return;
    render(badge, data);

    clearTimeout(timer);
    if (LIVE.has(data.status)) timer = setTimeout(() => refresh(badge, number), 5000);
  }

  document.addEventListener("click", (e) => {
    const badge = e.target.closest?.(".sitemods-sc");
    const open = document.querySelector(".sitemods-sc-pop");
    if (badge) {
      if (open) return open.remove();
      if (!badge._data) return;
      const pop = popover(badge._data);
      const rect = badge.getBoundingClientRect();
      pop.style.top = `${rect.bottom + 6}px`;
      pop.style.left = `${Math.max(8, Math.min(rect.left, innerWidth - 576))}px`;
      document.body.append(pop);
      return;
    }
    if (open && !e.target.closest(".sitemods-sc-pop")) open.remove();
  });

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && current) refresh(current, current.dataset.pr);
  });

  register({
    name: "github pr small-changes status",
    match: (url) => PR_PAGE.test(url.pathname),

    run(url) {
      const [, number] = url.pathname.match(PR_PAGE);
      const anchor = document.querySelector(".sitemods-reviews") ?? document.querySelector(".sitemods-header-links");
      if (!anchor) return;
      if (current?.isConnected && current.dataset.pr === number) return;

      current?.remove();
      const badge = el("span", { className: "sitemods-sc", textContent: "small-changes: …" });
      badge.dataset.pr = number;
      anchor.after(badge);
      current = badge;
      return refresh(badge, number);
    },
  });
})();
