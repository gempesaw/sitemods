async function github({ method = "GET", path, body, query, variables }) {
  const { githubToken } = await chrome.storage.local.get("githubToken");
  if (!githubToken) {
    chrome.runtime.openOptionsPage();
    throw new Error("Set a GitHub token in the sitemods options");
  }

  const graphql = query !== undefined;
  const res = await fetch(`https://api.github.com${graphql ? "/graphql" : path}`, {
    method: graphql ? "POST" : method,
    headers: {
      Authorization: `Bearer ${githubToken}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(graphql || body ? { "Content-Type": "application/json" } : {}),
    },
    body: graphql ? JSON.stringify({ query, variables }) : body ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  if (!res.ok) throw new Error(json?.message ?? `${res.status} ${res.statusText}`);
  if (json?.errors?.length) throw new Error(json.errors.map((e) => e.message).join("; "));
  return graphql ? json.data : json;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "github") {
    github(message)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }

  if (message?.type !== "fetch") return false;

  fetch(message.url, { credentials: "include", redirect: "follow" })
    .then(async (res) => {
      if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${message.url}`);
      sendResponse({ ok: true, text: await res.text() });
    })
    .catch((e) => sendResponse({ ok: false, error: e.message }));

  return true;
});

const SELF_DM_URL = "https://app.slack.com/client/T02SX4ABHK4/D07FK5B346S";

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: "slack-self-dm", title: "DM this to myself in Slack", contexts: ["selection"] });
  chrome.contextMenus.create({
    id: "gif-github-embed",
    title: "Copy as GitHub embed",
    contexts: ["page", "image", "link"],
    documentUrlPatterns: ["https://tenor.com/*", "https://giphy.com/gifs/*"],
  });
});

function pageToast(tabId, message, error = false) {
  chrome.scripting.executeScript({
    target: { tabId },
    args: [message, error],
    func: (message, error) => {
      const el = document.createElement("div");
      el.textContent = message;
      el.style.cssText = `position:fixed;right:16px;bottom:16px;z-index:2147483647;padding:10px 14px;border-radius:6px;color:#fff;background:${error ? "#da3633" : "#238636"};font:13px system-ui,sans-serif;box-shadow:0 4px 12px rgba(0,0,0,.3)`;
      document.body.append(el);
      setTimeout(() => el.remove(), error ? 8000 : 3000);
    },
  }).catch(() => {});
}

async function selectedText(tab, info) {
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [info.frameId ?? 0] },
      func: () => getSelection().toString(),
    });
    return result?.result || info.selectionText;
  } catch {
    return info.selectionText;
  }
}

async function slackTab() {
  const [existing] = await chrome.tabs.query({ url: "https://app.slack.com/*" });
  if (existing) return existing.id;
  const tab = await chrome.tabs.create({ url: SELF_DM_URL, active: false });
  return tab.id;
}

async function sendToSlack(tabId, text) {
  for (let i = 0; i < 30; i++) {
    try {
      const r = await chrome.tabs.sendMessage(tabId, { type: "slack-self-dm", text });
      if (r) return r;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return { ok: false, error: "Slack tab never answered" };
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== "slack-self-dm" || !tab?.id) return;

  const text = await selectedText(tab, info);
  if (!text?.trim()) return pageToast(tab.id, "Nothing selected", true);

  const r = await sendToSlack(await slackTab(), `${text}\n\n${tab.url}`);
  pageToast(tab.id, r.ok ? "Sent to your Slack DM" : `Slack DM failed: ${r.error}`, !r.ok);
});

function gifEmbed(href, ogGif) {
  const url = new URL(href);

  const tenor = url.pathname.match(/^\/(?:[a-z-]+\/)?view\/(.+)-gif-\d+/);
  if (url.hostname === "tenor.com" && tenor) {
    if (!ogGif) throw new Error("no GIF on this page");
    return { src: ogGif, alt: tenor[1].replace(/-/g, " ") };
  }

  const giphy = url.pathname.match(/^\/gifs\/(?:(.+)-)?([A-Za-z0-9]+)\/?$/);
  if (url.hostname === "giphy.com" && giphy) {
    return { src: `https://media.giphy.com/media/${giphy[2]}/giphy-downsized-medium.gif`, alt: (giphy[1] ?? "gif").replace(/-/g, " ") };
  }

  throw new Error("not a Tenor or Giphy GIF page");
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== "gif-github-embed" || !tab?.id) return;

  const [{ result: page }] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => ({
      href: location.href,
      ogGif: document.querySelector('meta[property="og:image"][content$=".gif"]')?.content ?? null,
    }),
  });

  let html;
  try {
    const { src, alt } = gifEmbed(page.href, page.ogGif);
    html = `<img src="${src}" width="400" alt="${alt.replace(/"/g, "&quot;")}">`;
  } catch (e) {
    return pageToast(tab.id, `GitHub embed failed: ${e.message}`, true);
  }

  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    args: [html],
    func: async (html) => {
      try {
        await navigator.clipboard.writeText(html);
      } catch {
        const area = Object.assign(document.createElement("textarea"), { value: html });
        document.body.append(area);
        area.select();
        document.execCommand("copy");
        area.remove();
      }
    },
  });
  pageToast(tab.id, `Copied ${html}`);
});
