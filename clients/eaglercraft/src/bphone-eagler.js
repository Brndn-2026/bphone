import { BPhoneApi, BPhoneApiError } from "./api.js";

const GLOBAL_NAME = "BPhoneEaglercraft";
const WIDGET_ID = "bphone-eaglercraft-widget";

function element(tag, attributes = {}, text = "") {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (name === "className") {
      node.className = value;
    } else {
      node.setAttribute(name, value);
    }
  }
  if (text) node.textContent = text;
  return node;
}

function mount(api, documentRef = document) {
  if (documentRef.getElementById(WIDGET_ID)) return;

  const root = element("section", {
    id: WIDGET_ID,
    className: "bphone-widget",
    "aria-label": "BPhone client"
  });
  const launcher = element("button", {
    className: "bphone-launcher",
    type: "button",
    "aria-expanded": "false",
    "aria-controls": "bphone-panel"
  }, "B");
  const panel = element("div", {
    id: "bphone-panel",
    className: "bphone-panel",
    hidden: ""
  });
  const header = element("header", { className: "bphone-header" });
  const title = element("strong", {}, "BPhone");
  const close = element("button", {
    className: "bphone-close",
    type: "button",
    "aria-label": "Close BPhone"
  }, "×");
  const status = element("p", {
    className: "bphone-status",
    role: "status",
    "aria-live": "polite"
  }, "Connecting…");
  const content = element("div", { className: "bphone-content" });
  let conversationTimer;

  header.append(title, close);
  panel.append(header, status, content);
  root.append(launcher, panel);
  documentRef.body.append(root);

  const setStatus = (message, kind = "") => {
    status.textContent = message;
    status.dataset.kind = kind;
  };
  const clearConversationTimer = () => {
    if (conversationTimer) {
      window.clearInterval(conversationTimer);
      conversationTimer = undefined;
    }
  };
  const addBackButton = (label, action) => {
    const back = element("button", { className: "bphone-back", type: "button" }, label);
    back.addEventListener("click", action);
    return back;
  };
  const showLogin = () => {
    clearConversationTimer();
    content.replaceChildren();
    const form = element("form", { className: "bphone-login" });
    const identity = element("input", {
      name: "identity",
      autocomplete: "username",
      required: "",
      maxlength: "254",
      placeholder: "Username or email",
      "aria-label": "Username or email"
    });
    const password = element("input", {
      name: "password",
      type: "password",
      autocomplete: "current-password",
      required: "",
      maxlength: "128",
      placeholder: "Password",
      "aria-label": "Password"
    });
    const submit = element("button", { type: "submit" }, "Sign in");
    form.append(identity, password, submit);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      submit.disabled = true;
      setStatus("Signing in…");
      try {
        await api.login(identity.value, password.value);
        password.value = "";
        await showProfile();
      } catch (error) {
        setStatus(errorMessage(error), "error");
      } finally {
        submit.disabled = false;
      }
    });
    content.append(form);
  };
  const showProfile = async () => {
    clearConversationTimer();
    setStatus("Loading account…");
    try {
      const { account } = await api.profile();
      setStatus("Signed in", "success");
      content.replaceChildren();
      content.append(
        element("p", { className: "bphone-account" }, account.display_name || account.username),
        element("p", { className: "bphone-muted" }, `@${account.username}`)
      );
      const apps = element("div", { className: "bphone-apps" });
      const messagesButton = element("button", { type: "button" }, "BMessages");
      messagesButton.addEventListener("click", () => showMessages());
      const contactsButton = element("button", { type: "button" }, "Contacts");
      contactsButton.addEventListener("click", () => showContacts());
      apps.append(messagesButton, contactsButton);
      content.append(apps);
      const logout = element("button", { type: "button" }, "Sign out");
      logout.addEventListener("click", async () => {
        logout.disabled = true;
        try {
          await api.logout();
        } catch (error) {
          setStatus(errorMessage(error), "error");
          showLogin();
          return;
        }
        setStatus("Signed out");
        showLogin();
      });
      content.append(logout);
    } catch (error) {
      api.accessToken = null;
      setStatus(errorMessage(error), "error");
      showLogin();
    }
  };
  const showContacts = async () => {
    clearConversationTimer();
    setStatus("Loading contacts…");
    content.replaceChildren(addBackButton("‹ Home", showProfile));
    try {
      const { contacts } = await api.contacts();
      const addForm = element("form", { className: "bphone-add-contact" });
      const username = element("input", {
        name: "username",
        autocomplete: "off",
        required: "",
        minlength: "3",
        maxlength: "32",
        placeholder: "Username",
        "aria-label": "Username to add"
      });
      const addButton = element("button", { type: "submit" }, "Add");
      addForm.append(username, addButton);
      addForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        addButton.disabled = true;
        try {
          const result = await api.addContact(username.value);
          setStatus(result.status === "accepted" ? "Contact added" : "Contact request sent", "success");
          await showContacts();
        } catch (error) {
          setStatus(errorMessage(error), "error");
        } finally {
          addButton.disabled = false;
        }
      });
      content.append(addForm);

      if (contacts.length === 0) {
        content.append(element("p", { className: "bphone-muted" }, "No contacts yet. Add a username to send a request."));
      }
      for (const contact of contacts) {
        const row = element("div", { className: "bphone-contact" });
        const name = element("span", {}, contact.display_name || contact.username);
        const contactStatus = element(
          "span",
          { className: "bphone-contact-status" },
          contact.status === "accepted" ? "Available" : contact.direction === "incoming" ? "Request" : "Pending"
        );
        row.append(name, contactStatus);
        if (contact.status === "accepted") {
          const message = element("button", { type: "button" }, "Message");
          message.addEventListener("click", () => showConversation({
            accountId: contact.contact_account_id,
            username: contact.username,
            displayName: contact.display_name
          }));
          row.append(message);
        } else if (contact.direction === "incoming") {
          const accept = element("button", { type: "button" }, "Accept");
          accept.addEventListener("click", async () => {
            accept.disabled = true;
            try {
              await api.acceptContact(contact.id);
              await showContacts();
            } catch (error) {
              setStatus(errorMessage(error), "error");
              accept.disabled = false;
            }
          });
          row.append(accept);
        }
        const remove = element("button", {
          className: "bphone-remove",
          type: "button",
          "aria-label": `Remove ${contact.username}`
        }, "×");
        remove.addEventListener("click", async () => {
          remove.disabled = true;
          try {
            await api.removeContact(contact.id);
            await showContacts();
          } catch (error) {
            setStatus(errorMessage(error), "error");
            remove.disabled = false;
          }
        });
        row.append(remove);
        content.append(row);
      }
      setStatus("Contacts", "success");
    } catch (error) {
      setStatus(errorMessage(error), "error");
    }
  };
  const showMessages = async () => {
    clearConversationTimer();
    setStatus("Loading messages…");
    content.replaceChildren(addBackButton("‹ Home", showProfile));
    const newMessage = element("button", { type: "button" }, "New conversation");
    newMessage.addEventListener("click", () => showContacts());
    content.append(newMessage);
    try {
      const { conversations } = await api.conversations();
      if (conversations.length === 0) {
        content.append(element("p", { className: "bphone-muted" }, "No conversations yet. Add a contact to get started."));
      }
      for (const conversation of conversations) {
        const button = element("button", { className: "bphone-conversation", type: "button" });
        const name = element("strong", {}, conversation.display_name || conversation.username);
        const lastMessage = element("span", {}, conversation.last_message || "Start a conversation");
        button.append(name, lastMessage);
        button.addEventListener("click", () => showConversation({
          accountId: conversation.contact_account_id,
          username: conversation.username,
          displayName: conversation.display_name
        }));
        content.append(button);
      }
      setStatus("BMessages", "success");
    } catch (error) {
      setStatus(errorMessage(error), "error");
    }
  };
  const showConversation = async (contact) => {
    clearConversationTimer();
    content.replaceChildren(
      addBackButton("‹ Messages", showMessages),
      element("p", { className: "bphone-account" }, contact.displayName || contact.username)
    );
    const list = element("div", { className: "bphone-message-list", "aria-live": "polite" });
    const form = element("form", { className: "bphone-compose" });
    const input = element("input", {
      name: "content",
      autocomplete: "off",
      required: "",
      maxlength: "2000",
      placeholder: "Write a message",
      "aria-label": "Message"
    });
    const send = element("button", { type: "submit" }, "Send");
    form.append(input, send);
    content.append(list, form);

    const loadMessages = async () => {
      try {
        const { messages } = await api.messages(contact.accountId);
        list.replaceChildren();
        for (const message of messages) {
          const own = message.sender_account_id !== contact.accountId;
          const bubble = element("div", {
            className: own ? "bphone-message bphone-message-own" : "bphone-message"
          });
          bubble.append(element("span", {}, message.content));
          if (own) {
            bubble.append(element("small", {}, message.delivery_status === "delivered" ? "Delivered" : "Sent"));
          }
          list.append(bubble);
        }
        list.scrollTop = list.scrollHeight;
        setStatus("Conversation updated", "success");
      } catch (error) {
        setStatus(errorMessage(error), "error");
      }
    };

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      send.disabled = true;
      try {
        await api.sendMessage(contact.accountId, input.value);
        input.value = "";
        await loadMessages();
      } catch (error) {
        setStatus(errorMessage(error), "error");
      } finally {
        send.disabled = false;
      }
    });
    await loadMessages();
    conversationTimer = window.setInterval(loadMessages, 5000);
  };
  const setOpen = (open) => {
    panel.hidden = !open;
    launcher.setAttribute("aria-expanded", String(open));
    if (!open) clearConversationTimer();
  };

  launcher.addEventListener("click", () => setOpen(panel.hidden));
  close.addEventListener("click", () => setOpen(false));
  showLogin();
  api.health().then((result) => {
    if (!api.accessToken) setStatus(`Connected: ${result.service}`, "success");
  }).catch((error) => {
    setStatus(errorMessage(error), "error");
  });

  return {
    open: () => setOpen(true),
    close: () => setOpen(false),
    destroy: () => root.remove()
  };
}

function errorMessage(error) {
  if (error instanceof BPhoneApiError) return error.message;
  return "Unexpected BPhone client error";
}

export function installBPhone(options = {}) {
  if (window[GLOBAL_NAME]) return window[GLOBAL_NAME];

  const script = Array.from(document.scripts).find((candidate) => {
    try {
      return new URL(candidate.src, document.baseURI).href === import.meta.url;
    } catch {
      return false;
    }
  });
  const backendUrl = options.backendUrl
    ?? script?.dataset.backendUrl
    ?? window.BPHONE_BACKEND_URL;
  if (!backendUrl) {
    throw new Error("Set data-backend-url on the BPhone script tag or pass backendUrl.");
  }

  const api = new BPhoneApi(backendUrl);
  const install = () => {
    const widget = mount(api);
    const instance = {
      open: widget.open,
      close: widget.close,
      destroy: () => {
        clearConversationTimer();
        widget.destroy();
        delete window[GLOBAL_NAME];
      }
    };
    window[GLOBAL_NAME] = instance;
    return instance;
  };

  if (document.body) return install();
  document.addEventListener("DOMContentLoaded", install, { once: true });
  return { pending: true };
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  installBPhone();
}
