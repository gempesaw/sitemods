(() => {
  const { register, toast, github } = sitemods;
  const PR_PAGE = /^\/([^/]+)\/([^/]+)\/pull\/(\d+)(\/|$)/;
  const QUERY = `query($owner: String!, $repo: String!, $number: Int!) {
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) { headRefName baseRefName }
    }
  }`;
  const cache = new Map();

  function lookup(owner, repo, number) {
    const key = `${owner}/${repo}#${number}`;
    if (!cache.has(key)) {
      cache.set(key, github({ query: QUERY, variables: { owner, repo, number: Number(number) } }).catch(() => null));
    }
    return cache.get(key);
  }

  register({
    name: "github pr branch",
    match: (url) => PR_PAGE.test(url.pathname),

    async run(url) {
      const [, owner, repo, number] = url.pathname.match(PR_PAGE);
      const existing = document.querySelector(".sitemods-branch");
      if (existing?.dataset.path === url.pathname) return;

      const pr = (await lookup(owner, repo, number))?.repository?.pullRequest;
      const actions = sitemods.reviewOpener()?.parentElement;
      if (!pr || !actions) return;

      const button = document.createElement("button");
      button.type = "button";
      button.className = "sitemods-branch";
      button.dataset.path = url.pathname;
      button.title = `${pr.headRefName} → ${pr.baseRefName}; click to copy`;
      button.textContent = pr.baseRefName === "main" ? pr.headRefName : `${pr.headRefName} → ${pr.baseRefName}`;
      button.addEventListener("click", async () => {
        await navigator.clipboard.writeText(pr.headRefName);
        toast(`Copied ${pr.headRefName}`);
      });

      document.querySelector(".sitemods-branch")?.remove();
      actions.before(button);
    },
  });
})();
