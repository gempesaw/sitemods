(() => {
  const PR_OVERVIEW = /^\/([^/]+)\/([^/]+)\/pull\/(\d+)\/?$/;
  const STAY = "sitemods=stay";
  const KEY = "sitemods-stay-prs";

  function stayed() {
    return new Set(JSON.parse(sessionStorage.getItem(KEY) ?? "[]"));
  }

  function check() {
    const m = location.pathname.match(PR_OVERVIEW);
    if (!m) return;
    const pr = location.pathname.replace(/\/$/, "");

    if (location.search.includes(STAY) || location.hash) {
      const prs = stayed();
      if (!prs.has(pr)) sessionStorage.setItem(KEY, JSON.stringify([...prs, pr]));
      return;
    }
    if (stayed().has(pr)) return;

    location.replace(`${pr}/changes?panel=overview`);
  }

  check();
  setInterval(check, 300);
})();
