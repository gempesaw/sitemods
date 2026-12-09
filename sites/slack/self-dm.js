(() => {
  const TEAM = "T02SX4ABHK4";
  const SELF_DM = "D07FK5B346S";

  function team() {
    const config = JSON.parse(localStorage.getItem("localConfig_v2") ?? "null");
    const t = config?.teams?.[TEAM];
    if (!t?.token || !t?.url) throw new Error("not signed in to the Slack workspace in this tab");
    return t;
  }

  async function api(t, method, params) {
    const form = new FormData();
    form.append("token", t.token);
    for (const [k, v] of Object.entries(params)) form.append(k, v);

    const res = await fetch(`${t.url.replace(/\/$/, "")}/api/${method}`, { method: "POST", body: form, credentials: "include" });
    const json = await res.json();
    if (!json.ok) throw new Error(`${method}: ${json.error}`);
    return json;
  }

  function escape(text) {
    return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  async function sendToSelf(text) {
    const t = team();

    const me = (await api(t, "auth.test", {})).user_id;
    const { channel } = await api(t, "conversations.info", { channel: SELF_DM });
    if (!channel.is_im || channel.user !== me) {
      throw new Error(`refusing: ${SELF_DM} is not your DM with yourself`);
    }

    const posted = await api(t, "chat.postMessage", { channel: SELF_DM, text: escape(text), unfurl_links: "false", unfurl_media: "false" });
    return posted.ts;
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== "slack-self-dm") return false;
    sendToSelf(message.text)
      .then((ts) => sendResponse({ ok: true, ts }))
      .catch((e) => sendResponse({ ok: false, error: e.message }));
    return true;
  });
})();
