const signIn = document.querySelector("#sign-in");
const profileSetup = document.querySelector("#profile-setup");
const workspace = document.querySelector("#workspace");
const message = document.querySelector("#message");
const loginForm = document.querySelector("#login-form");
const signupForm = document.querySelector("#signup-form");
const profileSetupForm = document.querySelector("#profile-setup-form");
const profileForm = document.querySelector("#profile-form");
const phonePasswordForm = document.querySelector("#phone-password-form");
const serverForm = document.querySelector("#server-form");
const appForm = document.querySelector("#app-form");
const appCards = document.querySelector("#apps");
const serverCards = document.querySelector("#servers");
const serverCredential = document.querySelector("#server-credential");
const publishServer = document.querySelector("#publish-server");
const signOutButton = document.querySelector("#sign-out");
const cancelEditButton = document.querySelector("#cancel-edit");
const editorTitle = document.querySelector("#editor-title");
let accessToken = null;
let editingAppId = null;
let servers = [];
let supabase;
const apiBase = String(window.BPHONE_API_BASE ?? "").replace(/\/+$/, "");

function showMessage(text, isError = false) {
  message.textContent = text;
  message.classList.toggle("error", isError);
}

function formValue(form, name) {
  return String(new FormData(form).get(name) ?? "").trim();
}

async function request(path, { method = "GET", body } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  let response;
  try {
    response = await fetch(`${apiBase}/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "omit"
    });
  } catch {
    throw new Error("Cannot reach the BPhone API. Check the backend URL and CORS settings.");
  }
  const result = response.status === 204 ? {} : await response.json();
  if (!response.ok) {
    const error = new Error(result.error || "Request failed");
    error.status = response.status;
    throw error;
  }
  return result;
}

function appPayload(form) {
  return {
    name: formValue(form, "name"),
    slug: formValue(form, "slug"),
    description: formValue(form, "description"),
    version: formValue(form, "version"),
    manifest: {
      schemaVersion: 1,
      pages: [{
        title: formValue(form, "pageTitle"),
        body: formValue(form, "pageBody")
      }]
    }
  };
}

function resetEditor() {
  editingAppId = null;
  editorTitle.textContent = "Create an app";
  cancelEditButton.classList.add("hidden");
  appForm.reset();
  document.querySelector("#app-version").value = "1.0.0";
  document.querySelector("#page-title").value = "Home";
}

function editApp(app) {
  editingAppId = app.id;
  editorTitle.textContent = "Edit app";
  cancelEditButton.classList.remove("hidden");
  document.querySelector("#app-name").value = app.name;
  document.querySelector("#app-slug").value = app.slug;
  document.querySelector("#app-description").value = app.description;
  document.querySelector("#app-version").value = app.version;
  document.querySelector("#page-title").value = app.manifest.pages[0].title;
  document.querySelector("#page-body").value = app.manifest.pages[0].body;
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function button(label, action, className = "secondary") {
  const element = document.createElement("button");
  element.type = "button";
  element.className = className;
  element.textContent = label;
  element.addEventListener("click", action);
  return element;
}

function renderApps(apps) {
  appCards.replaceChildren();
  if (!apps.length) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "No apps yet. Create your first draft.";
    appCards.append(empty);
    return;
  }

  for (const app of apps) {
    const card = document.createElement("article");
    card.className = "app-card";
    const title = document.createElement("h3");
    title.textContent = app.name;
    const server = servers.find(entry => entry.id === app.server_id);
    const details = document.createElement("p");
    details.textContent = `${app.slug} · v${app.version} · ${app.status} · ${app.install_count} installs${server ? ` · ${server.name}` : ""}`;
    const description = document.createElement("p");
    description.textContent = app.description;
    const actions = document.createElement("div");
    actions.className = "actions";
    actions.append(button("Edit", () => editApp(app)));
    if (app.status === "draft") {
      const publishButton = button("Publish", async () => {
        const serverId = publishServer.value;
        if (!serverId) {
          showMessage("Enable app publishing on one of your servers, then select it here.", true);
          return;
        }
        try {
          await request(`/${encodeURIComponent(app.id)}/publish`, {
            method: "POST",
            body: { serverId }
          });
          showMessage("App published for the selected server.");
          await loadApps();
        } catch (error) {
          showMessage(error.message, true);
        }
      }, "small-primary");
      publishButton.disabled = !publishServer.value;
      actions.append(publishButton);
    }
    card.append(title, details, description, actions);
    appCards.append(card);
  }
}

function renderServers() {
  serverCards.replaceChildren();
  publishServer.replaceChildren();
  const eligible = servers.filter(server => server.allow_custom_app_publishing && server.status === "active");
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = eligible.length ? "Choose a server to publish to" : "No server allows app publishing";
  publishServer.append(placeholder);
  for (const server of eligible) {
    const option = document.createElement("option");
    option.value = server.id;
    option.textContent = server.name;
    publishServer.append(option);
  }

  if (!servers.length) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "No registered servers are linked to this account yet.";
    serverCards.append(empty);
    renderAppsFromLastLoad();
    return;
  }

  for (const server of servers) {
    const card = document.createElement("article");
    card.className = "app-card server-card";
    const title = document.createElement("h3");
    title.textContent = server.name;
    const status = document.createElement("p");
    status.textContent = `${server.status} · ID ${server.id}${server.last_seen_at ? ` · Last seen ${new Date(server.last_seen_at).toLocaleString()}` : ""}`;
    card.append(title, status);
    card.append(
      policyToggle(server, "allowCustomAppInstalls", "allow_custom_app_installs", "Players can install and run apps"),
      policyToggle(server, "allowCustomAppPublishing", "allow_custom_app_publishing", "Developers can publish apps")
    );
    serverCards.append(card);
  }
  renderAppsFromLastLoad();
}

let loadedApps = [];

function renderAppsFromLastLoad() {
  renderApps(loadedApps);
}

function policyToggle(server, bodyProperty, serverProperty, labelText) {
  const label = document.createElement("label");
  label.className = "toggle-row";
  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = Boolean(server[serverProperty]);
  input.disabled = server.status !== "active";
  input.addEventListener("change", async () => {
    const next = {
      allowCustomAppInstalls: bodyProperty === "allowCustomAppInstalls"
        ? input.checked
        : Boolean(server.allow_custom_app_installs),
      allowCustomAppPublishing: bodyProperty === "allowCustomAppPublishing"
        ? input.checked
        : Boolean(server.allow_custom_app_publishing)
    };
    input.disabled = true;
    try {
      const result = await request(`/servers/${encodeURIComponent(server.id)}/app-policy`, {
        method: "PUT",
        body: next
      });
      Object.assign(server, result.server);
      showMessage("Server app policy updated.");
      renderServers();
    } catch (error) {
      input.checked = !input.checked;
      input.disabled = false;
      showMessage(error.message, true);
    }
  });
  label.append(input, document.createTextNode(labelText));
  return label;
}

async function loadApps() {
  const result = await request("/apps/mine");
  loadedApps = result.apps;
  renderApps(loadedApps);
}

async function loadServers() {
  const result = await request("/servers/mine");
  servers = result.servers;
  renderServers();
}

async function showWorkspace(account) {
  signIn.classList.add("hidden");
  profileSetup.classList.add("hidden");
  workspace.classList.remove("hidden");
  signOutButton.classList.remove("hidden");
  document.querySelector("#profile-email").value = account.email;
  document.querySelector("#profile-username").value = account.username;
  document.querySelector("#profile-display-name").value = account.display_name ?? "";
  phonePasswordForm.classList.toggle("hidden", account.phonePasswordSet);
  await Promise.all([loadServers(), loadApps()]);
  showMessage(`Signed in as ${account.username}.`);
}

async function bootstrapAccount(username = "") {
  return request("/auth/web/bootstrap", {
    method: "POST",
    body: { username }
  });
}

async function finishSignIn(session, username = "") {
  accessToken = session.access_token;
  try {
    const result = await bootstrapAccount(username);
    sessionStorage.removeItem("bphone-setup-username");
    await showWorkspace(result.account);
  } catch (error) {
    if (error.status === 400 && error.message.startsWith("Choose a 3-32 character username")) {
      signIn.classList.add("hidden");
      profileSetup.classList.remove("hidden");
      document.querySelector("#profile-setup-username").focus();
      return;
    }
    showMessage(error.message, true);
  }
}

async function configureSupabase() {
  const response = await fetch(`${apiBase}/api/auth/web/config`);
  const config = await response.json();
  if (!response.ok || !config.enabled || !window.supabase?.createClient) {
    showMessage("Website sign-in is not configured. Set SUPABASE_URL and SUPABASE_ANON_KEY.", true);
    document.querySelectorAll("#sign-in button, #sign-in input").forEach(element => {
      element.disabled = true;
    });
    return;
  }
  supabase = window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey, {
    auth: {
      storage: window.sessionStorage,
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true
    }
  });
  supabase.auth.onAuthStateChange((_event, session) => {
    accessToken = session?.access_token ?? null;
  });
  const { data, error } = await supabase.auth.getSession();
  if (error) {
    showMessage(error.message, true);
    return;
  }
  if (data.session) {
    await finishSignIn(data.session, sessionStorage.getItem("bphone-setup-username") ?? "");
  }
}

loginForm.addEventListener("submit", async event => {
  event.preventDefault();
  const email = formValue(loginForm, "email");
  const password = String(new FormData(loginForm).get("password") ?? "");
  try {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
    if (!data.session) throw new Error("Supabase did not return a sign-in session.");
    await finishSignIn(data.session, sessionStorage.getItem("bphone-setup-username") ?? "");
  } catch (error) {
    showMessage(error.message, true);
  }
});

signupForm.addEventListener("submit", async event => {
  event.preventDefault();
  const username = formValue(signupForm, "username");
  const email = formValue(signupForm, "email");
  const password = String(new FormData(signupForm).get("password") ?? "");
  try {
    sessionStorage.setItem("bphone-setup-username", username);
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { username } }
    });
    if (error) throw error;
    if (data.session) {
      await finishSignIn(data.session, username);
    } else {
      showMessage("Check your email to confirm the Supabase account, then sign in here.");
    }
  } catch (error) {
    showMessage(error.message, true);
  }
});

document.querySelector("#github-login").addEventListener("click", async () => {
  try {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "github",
      options: { redirectTo: `${window.location.origin}${window.location.pathname}` }
    });
    if (error) throw error;
  } catch (error) {
    showMessage(error.message, true);
  }
});

profileSetupForm.addEventListener("submit", async event => {
  event.preventDefault();
  const username = formValue(profileSetupForm, "username");
  sessionStorage.setItem("bphone-setup-username", username);
  try {
    const result = await bootstrapAccount(username);
    sessionStorage.removeItem("bphone-setup-username");
    await showWorkspace(result.account);
  } catch (error) {
    showMessage(error.message, true);
  }
});

profileForm.addEventListener("submit", async event => {
  event.preventDefault();
  try {
    const result = await request("/auth/web/profile", {
      method: "PUT",
      body: {
        username: formValue(profileForm, "username"),
        displayName: formValue(profileForm, "displayName")
      }
    });
    document.querySelector("#profile-username").value = result.account.username;
    showMessage("BPhone profile saved.");
  } catch (error) {
    showMessage(error.message, true);
  }
});

phonePasswordForm.addEventListener("submit", async event => {
  event.preventDefault();
  try {
    await request("/auth/web/phone-password", {
      method: "PUT",
      body: { password: String(new FormData(phonePasswordForm).get("password") ?? "") }
    });
    phonePasswordForm.reset();
    phonePasswordForm.classList.add("hidden");
    showMessage("Phone client password set. Use it with your BPhone username or email.");
  } catch (error) {
    showMessage(error.message, true);
  }
});

serverForm.addEventListener("submit", async event => {
  event.preventDefault();
  try {
    const result = await request("/servers/register", {
      method: "POST",
      body: {
        name: formValue(serverForm, "name"),
        publicKey: formValue(serverForm, "publicKey")
      }
    });
    serverCredential.textContent = `Server ID: ${result.id} | Credential (copy once): ${result.credential}`;
    serverForm.reset();
    await loadServers();
    showMessage("Server registered. Store its credential in the Paper plugin configuration.");
  } catch (error) {
    showMessage(error.message, true);
  }
});

appForm.addEventListener("submit", async event => {
  event.preventDefault();
  try {
    const method = editingAppId ? "PUT" : "POST";
    const path = editingAppId ? `/apps/${encodeURIComponent(editingAppId)}` : "/apps";
    await request(path, { method, body: appPayload(appForm) });
    resetEditor();
    showMessage("Draft saved. Publish it to a server that allows app publishing.");
    await loadApps();
  } catch (error) {
    showMessage(error.message, true);
  }
});

cancelEditButton.addEventListener("click", resetEditor);
publishServer.addEventListener("change", renderAppsFromLastLoad);
signOutButton.addEventListener("click", async () => {
  try {
    await supabase.auth.signOut();
    accessToken = null;
    loadedApps = [];
    servers = [];
    appCards.replaceChildren();
    serverCards.replaceChildren();
    workspace.classList.add("hidden");
    signOutButton.classList.add("hidden");
    signIn.classList.remove("hidden");
    loginForm.reset();
    signupForm.reset();
    profileSetupForm.reset();
    resetEditor();
    showMessage("Signed out.");
  } catch (error) {
    showMessage(error.message, true);
  }
});

void configureSupabase().catch(error => showMessage(error.message, true));
