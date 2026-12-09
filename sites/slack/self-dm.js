(() => {
  const TEAM = "T02SX4ABHK4";

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== "slack-session") return false;
    try {
      const t = JSON.parse(localStorage.getItem("localConfig_v2") ?? "null")?.teams?.[TEAM];
      if (!t?.token || !t?.url) throw new Error("not signed in to the Slack workspace in this tab");
      sendResponse({ ok: true, token: t.token, url: t.url });
    } catch (e) {
      sendResponse({ ok: false, error: e.message });
    }
    return false;
  });
})();
