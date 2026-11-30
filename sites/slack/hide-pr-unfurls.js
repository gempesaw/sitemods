(() => {
  const { register, waitFor, toast } = sitemods;
  const PR_LINK = 'a.c-message_attachment__title_link[href*="github.com/"][href*="/pull/"]';

  function myUserId() {
    try {
      const teamId = location.pathname.match(/\/client\/(T[A-Z0-9]+)/)?.[1];
      const config = JSON.parse(localStorage.getItem("localConfig_v2"));
      return config.teams[teamId]?.user_id ?? null;
    } catch {
      return null;
    }
  }

  function senderOf(attachment) {
    let item = attachment.closest(".c-virtual_list__item, [data-qa='message_container'], .c-message_kit__message");
    while (item) {
      const sender = item.querySelector("[data-message-sender]");
      if (sender) return sender.dataset.messageSender;
      item = item.previousElementSibling;
    }
    return null;
  }

  function hover(el) {
    for (const type of ["mouseover", "mouseenter", "mousemove"]) {
      el.dispatchEvent(new MouseEvent(type, { bubbles: true }));
    }
  }

  function removeButton(attachment) {
    return [...attachment.querySelectorAll("button, [role='button']")].find((b) =>
      /remove.*(preview|attachment)|(preview|attachment).*remove/i.test(
        `${b.getAttribute("aria-label") ?? ""} ${b.dataset.qa ?? ""}`
      )
    );
  }

  function confirmButton() {
    const dialog = [...document.querySelectorAll("[role='dialog']")].find((d) =>
      /preview|attachment/i.test(d.textContent)
    );
    if (!dialog) return null;
    return (
      dialog.querySelector("[data-qa='dialog_go']") ??
      [...dialog.querySelectorAll("button")].find((b) => /^(yes, )?remove/i.test(b.textContent.trim()))
    );
  }

  async function removePreview(attachment, title) {
    attachment.dataset.sitemods = "removing";
    try {
      hover(attachment);
      const button = await waitFor(() => removeButton(attachment), { timeout: 3000 });
      button.click();
      const confirm = await waitFor(confirmButton, { timeout: 3000 });
      confirm.click();
      toast(`Removed the preview of ${title} from your message`);
    } catch {
      attachment.dataset.sitemods = "mine";
      toast(`Couldn't remove the preview of ${title}; left it showing`, { error: true, ms: 6000 });
    }
  }

  register({
    name: "slack PR unfurls: hide others', remove mine",
    match: (url) => url.hostname === "app.slack.com",

    run() {
      const me = myUserId();
      for (const link of document.querySelectorAll(PR_LINK)) {
        const attachment = link.closest(".c-message_attachment");
        if (!attachment || attachment.dataset.sitemods) continue;
        const sender = senderOf(attachment);
        if (sender && sender === me) removePreview(attachment, link.textContent.trim() || "the PR");
        else attachment.dataset.sitemods = "hidden";
      }
    },
  });
})();
