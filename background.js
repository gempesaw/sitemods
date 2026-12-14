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


const SELF_DM = "D07FK5B346S";

async function readSession(tabId) {
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId },
    args: ["T02SX4ABHK4"],
    func: (team) => {
      const t = JSON.parse(localStorage.getItem("localConfig_v2") ?? "null")?.teams?.[team];
      return t?.token && t?.url ? { token: t.token, url: t.url } : null;
    },
  });
  return result;
}

async function slackSession() {
  const errors = [];
  for (let i = 0; i < 20; i++) {
    const tabs = await chrome.tabs.query({ url: "https://app.slack.com/*" });
    if (!tabs.length) await chrome.tabs.create({ url: SELF_DM_URL, active: false });

    for (const tab of tabs) {
      if (tab.discarded || tab.status !== "complete") continue;
      try {
        const session = await readSession(tab.id);
        if (session) return session;
        errors.push(`tab ${tab.id}: not signed in`);
      } catch (e) {
        errors.push(`tab ${tab.id}: ${e.message}`);
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`no Slack tab gave a session (${[...new Set(errors)].join("; ") || "none loaded"})`);
}

async function slackApi(session, method, params) {
  const form = new FormData();
  form.append("token", session.token);
  for (const [k, v] of Object.entries(params)) form.append(k, v);

  const url = `${session.url.replace(/\/$/, "")}/api/${method}`;
  let res;
  try {
    res = await fetch(url, { method: "POST", body: form, credentials: "include" });
  } catch (e) {
    throw new Error(`${url}: ${e.message}`);
  }
  const json = await res.json();
  if (!json.ok) throw new Error(`${method}: ${json.error}`);
  return json;
}

function slackEscape(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

async function sendToSlack(text) {
  try {
    const session = await slackSession();

    const me = (await slackApi(session, "auth.test", {})).user_id;
    const { channel } = await slackApi(session, "conversations.info", { channel: SELF_DM });
    if (!channel.is_im || channel.user !== me) throw new Error(`refusing: ${SELF_DM} is not your DM with yourself`);

    await slackApi(session, "chat.postMessage", { channel: SELF_DM, text: slackEscape(text), unfurl_links: "false", unfurl_media: "false" });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

const OUTBOX_CHANNELS = {
  C0AFNP0DN20: "test-gempesaw",
  C06V57SNFV1: "infra-platform-priv",
};

async function postToChannel(channelId, text) {
  const name = OUTBOX_CHANNELS[channelId];
  if (!name) throw new Error(`refusing: ${channelId} is not on the allowlist`);

  const session = await slackSession();
  const { channel } = await slackApi(session, "conversations.info", { channel: channelId });
  if (channel.name !== name) throw new Error(`refusing: ${channelId} is #${channel.name}, expected #${name}`);

  const posted = await slackApi(session, "chat.postMessage", { channel: channelId, text: slackEscape(text) });
  const { permalink } = await slackApi(session, "chat.getPermalink", { channel: channelId, message_ts: posted.ts });
  showChannel(channelId, name).catch((e) => console.error("showChannel:", e.message));
  return permalink;
}

async function showChannel(channelId, name) {
  const tabs = await chrome.tabs.query({ url: "https://app.slack.com/*" });
  const tab = tabs.find((t) => t.pinned) ?? tabs[0];
  if (!tab) return;

  await chrome.tabs.update(tab.id, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });

  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    world: "MAIN",
    args: [`/client/T02SX4ABHK4/${channelId}`, name],
    func: (path, name) => {
      if (location.pathname === path) return;
      const channelId = path.split("/").pop();
      const link = document.querySelector(`[data-qa-channel-sidebar-channel-id="${channelId}"]`);
      if (link) {
        link.click();
        return;
      }
      history.pushState(null, "", path);
      dispatchEvent(new PopStateEvent("popstate"));
      setTimeout(() => {
        if (!document.title.includes(name)) location.href = path;
      }, 1500);
    },
  });
}

let outbox = null;

function connectOutbox() {
  if (outbox) return;
  try {
    outbox = chrome.runtime.connectNative("sitemods_host");
  } catch (e) {
    console.error("sitemods_host connect failed:", e.message);
    outbox = null;
    return;
  }
  outbox.onDisconnect.addListener(() => {
    console.error("sitemods_host disconnected:", chrome.runtime.lastError?.message);
    outbox = null;
  });
  outbox.onMessage.addListener(async ({ id, channel, text }) => {
    try {
      const permalink = await postToChannel(channel, text);
      outbox?.postMessage({ id, ok: true, permalink });
    } catch (e) {
      outbox?.postMessage({ id, ok: false, error: e.message });
    }
  });
}

chrome.runtime.onStartup.addListener(connectOutbox);
chrome.runtime.onInstalled.addListener(connectOutbox);
chrome.alarms.create("outbox", { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener(connectOutbox);
connectOutbox();

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== "slack-self-dm" || !tab?.id) return;

  const text = await selectedText(tab, info);
  if (!text?.trim()) return pageToast(tab.id, "Nothing selected", true);

  const r = await sendToSlack(`${text}\n\n${tab.url}`);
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
