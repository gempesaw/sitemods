const ARCHIVE_KEY = "slackArchive";
const ARCHIVE_DONE_KEY = "slackArchiveDone";
const LOOKBACK_SECONDS = 2 * 365 * 24 * 60 * 60;
const TICK_MINUTES = 0.5;

async function archiveState() {
  return (await chrome.storage.local.get(ARCHIVE_KEY))[ARCHIVE_KEY] ?? null;
}

async function saveArchive(state) {
  await chrome.storage.local.set({ [ARCHIVE_KEY]: state });
  await chrome.action.setBadgeText({ text: state ? String(state.queue.length || "…") : "" });
  await chrome.action.setTitle({ title: state ? archiveSummary(state) : "sitemods" });
}

function archiveSummary(s) {
  const listing = s.listed ? "" : `, listing page ${s.page}`;
  return `Slack files from ${s.label}: ${s.downloaded} saved, ${s.queue.length} left, ${s.skipped.length} skipped${listing}`;
}

function safe(text) {
  return (text || "").replace(/[\/\\:*?"<>|\x00-\x1f]+/g, "_").replace(/\s+/g, "_").slice(0, 120);
}

function stamp(seconds) {
  const d = new Date(seconds * 1000);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

async function userName(session, cache, id) {
  if (!id) return "unknown";
  if (!cache[id]) {
    const { user } = await slackApi(session, "users.info", { user: id });
    cache[id] = user.profile?.display_name || user.real_name || user.name || id;
  }
  return cache[id];
}

async function startArchive(channel) {
  if (await archiveState()) throw new Error("a download is already running; stop it first");
  if (!/^[CDG]/.test(channel)) throw new Error("open a DM or group DM first");

  const session = await slackSession();
  const { channel: info } = await slackApi(session, "conversations.info", { channel });
  if (!info.is_im && !info.is_mpim) throw new Error(`${channel} is a channel; only DMs and group DMs for now`);

  const names = {};
  const label = info.is_im
    ? await userName(session, names, info.user)
    : info.name.replace(/^mpdm-/, "").replace(/-\d+$/, "").replace(/--/g, "+");

  const done = (await chrome.storage.local.get(ARCHIVE_DONE_KEY))[ARCHIVE_DONE_KEY] ?? {};
  await saveArchive({
    channel,
    label,
    dir: `slack-${info.is_im ? "dm" : "group"}-${safe(label)}`,
    since: Math.floor(Date.now() / 1000) - LOOKBACK_SECONDS,
    page: 1,
    listed: false,
    queue: [],
    skipped: [],
    downloaded: 0,
    names,
    seen: Object.keys(done[channel] ?? {}).length,
  });
  chrome.alarms.create("slack-archive", { periodInMinutes: TICK_MINUTES, delayInMinutes: 0.1 });
  return label;
}

async function stopArchive() {
  await chrome.alarms.clear("slack-archive");
  await saveArchive(null);
}

async function listPage(session, s, done) {
  const r = await slackApi(session, "files.list", {
    channel: s.channel,
    ts_from: String(s.since),
    count: "100",
    page: String(s.page),
  });

  for (const f of r.files ?? []) {
    if (done[f.id]) continue;
    const url = f.url_private_download;
    if (!url || f.mode === "external" || f.mode === "hidden_by_limit" || f.is_external) {
      s.skipped.push(`${f.id} ${f.title ?? f.name ?? ""} (${f.mode ?? "no download url"})`);
      continue;
    }
    s.queue.push({ id: f.id, url, created: f.created, user: f.user, name: f.name || f.title || f.id });
  }

  const pages = r.paging?.pages ?? 1;
  if (s.page >= pages) s.listed = true;
  else s.page += 1;
}

async function downloadOne(session, s, done) {
  const f = s.queue.shift();
  const who = safe(await userName(session, s.names, f.user));
  const filename = `${s.dir}/${stamp(f.created)}_${who}_${safe(f.name)}`;

  await chrome.downloads.download({ url: f.url, filename, conflictAction: "uniquify", saveAs: false });
  done[f.id] = filename;
  s.downloaded += 1;
}

async function archiveTick() {
  const s = await archiveState();
  if (!s) return chrome.alarms.clear("slack-archive");

  const all = (await chrome.storage.local.get(ARCHIVE_DONE_KEY))[ARCHIVE_DONE_KEY] ?? {};
  const done = (all[s.channel] ??= {});

  try {
    const session = await slackSession();
    if (!s.listed) await listPage(session, s, done);
    else if (s.queue.length) await downloadOne(session, s, done);
  } catch (e) {
    s.lastError = `${new Date().toISOString()} ${e.message}`;
    console.error("slack archive:", e.message);
  }

  await chrome.storage.local.set({ [ARCHIVE_DONE_KEY]: all });

  if (s.listed && !s.queue.length) {
    console.log(`slack archive finished: ${archiveSummary(s)}`, s.skipped);
    await chrome.alarms.clear("slack-archive");
    await saveArchive(null);
    await chrome.storage.local.set({ slackArchiveLast: s });
    return;
  }
  await saveArchive(s);
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "slack-archive") archiveTick();
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: "slack-archive-start",
    title: "Start downloading all files in this DM or group DM",
    contexts: ["page", "link", "image", "selection"],
    documentUrlPatterns: ["https://app.slack.com/*"],
  });
  chrome.contextMenus.create({
    id: "slack-archive-stop",
    title: "Stop the Slack file download",
    contexts: ["page", "link", "image", "selection"],
    documentUrlPatterns: ["https://app.slack.com/*"],
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab?.id) return;

  if (info.menuItemId === "slack-archive-stop") {
    const s = await archiveState();
    await stopArchive();
    return pageToast(tab.id, s ? `Stopped: ${archiveSummary(s)}` : "No Slack download running");
  }

  if (info.menuItemId !== "slack-archive-start") return;
  const channel = new URL(tab.url).pathname.split("/")[3] ?? "";
  try {
    const label = await startArchive(channel);
    pageToast(tab.id, `Downloading files from ${label} into ~/Downloads, one every 30s. Progress is on the sitemods icon.`);
  } catch (e) {
    pageToast(tab.id, `Slack download failed: ${e.message}`, true);
  }
});
