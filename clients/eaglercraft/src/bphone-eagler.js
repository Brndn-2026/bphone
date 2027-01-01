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

  header.append(title, close);
  panel.append(header, status, content);
  root.append(launcher, panel);
  documentRef.body.append(root);

  const setStatus = (message, kind = "") => {
    status.textContent = message;
    status.dataset.kind = kind;
  };
  const showLogin = () => {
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
    setStatus("Loading account…");
    try {
      const { account } = await api.profile();
      setStatus("Signed in", "success");
      content.replaceChildren();
      content.append(
        element("p", { className: "bphone-account" }, account.display_name || account.username),
        element("p", { className: "bphone-muted" }, `@${account.username}`),
        element("p", { className: "bphone-muted" }, "Messaging will appear here when enabled on this BPhone backend.")
      );
      const logout = element("button", { type: "button" }, "Sign out");
      logout.addEventListener("click", async () => {
        logout.disabled = true;
        try {
          await api.logout();
        } catch (error) {
          setStatus(errorMessage(error), "error");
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
  const setOpen = (open) => {
    panel.hidden = !open;
    launcher.setAttribute("aria-expanded", String(open));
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
