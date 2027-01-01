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
const appIdea = document.querySelector("#app-idea");
const copilotStatus = document.querySelector("#copilot-status");
const connectCopilotButton = document.querySelector("#connect-copilot");
const disconnectCopilotButton = document.querySelector("#disconnect-copilot");
const generateAppButton = document.querySelector("#generate-app");
const workspaceNav = document.querySelector("#workspace-nav");
const appCards = document.querySelector("#apps");
const serverCards = document.querySelector("#servers");
const serverCredential = document.querySelector("#server-credential");
const publishServer = document.querySelector("#publish-server");
const signOutButton = document.querySelector("#sign-out");
const cancelEditButton = document.querySelector("#cancel-edit");
const editorTitle = document.querySelector("#editor-title");
const appBlocksElement = document.querySelector("#app-blocks");
const previewTitle = document.querySelector("#preview-title");
const appPreview = document.querySelector("#app-preview");
const manifestPreview = document.querySelector("#manifest-preview");
const pageTitleInput = document.querySelector("#page-title");
const pageSelect = document.querySelector("#app-page-select");
const copilotTokenKey = "bphone-copilot-token";
let editorPages = [{ id: "home", title: "Home", blocks: [{ type: "text", text: "" }] }];
let activePageIndex = 0;
let editorBlocks = [{ type: "text", text: "" }];
let accessToken = null;
let editingAppId = null;
let servers = [];
let supabase;
const apiBase = String(window.BPHONE_API_BASE ?? "").replace(/\/+$/, "");

function showMessage(text, isError = false) {
  message.textContent = text;
  message.classList.toggle("error", isError);
}

function updateCopilotConnection() {
  const connected = Boolean(sessionStorage.getItem(copilotTokenKey));
  connectCopilotButton.classList.toggle("hidden", connected);
  disconnectCopilotButton.classList.toggle("hidden", !connected);
  generateAppButton.disabled = !connected;
  copilotStatus.textContent = connected
    ? "GitHub connected. Generation uses your account's Copilot access."
    : "Connect GitHub to generate. Email users may need identity linking enabled in Supabase; if GitHub is already linked, sign out and choose Continue with GitHub to reconnect.";
}

function captureCopilotToken(session) {
  if (session?.provider_token) {
    sessionStorage.setItem(copilotTokenKey, session.provider_token);
  } else if (!session) {
    sessionStorage.removeItem(copilotTokenKey);
  }
  updateCopilotConnection();
}

function formValue(form, name) {
  return String(new FormData(form).get(name) ?? "").trim();
}

async function parseApiResponse(response) {
  if (response.status === 204) return {};
  const body = await response.text();
  if (!body.trim()) return {};
  try {
    return JSON.parse(body);
  } catch {
    const detail = body.trim().replace(/\s+/g, " ").slice(0, 160);
    throw new Error(
      `BPhone API returned HTTP ${response.status} with a non-JSON response: ${detail}. Check the API URL and access rules.`
    );
  }
}

function addEditorBlock(block) {
  editorBlocks.push(block);
  renderEditorBlocks();
}

function saveCurrentPage() {
  const page = editorPages[activePageIndex];
  if (!page) return;
  page.title = pageTitleInput.value.trim();
  page.blocks = editorBlocks;
}

function renderPageOptions() {
  pageSelect.replaceChildren();
  editorPages.forEach((page, index) => {
    const option = document.createElement("option");
    option.value = String(index);
    option.textContent = page.title || `Page ${index + 1}`;
    pageSelect.append(option);
  });
  pageSelect.value = String(activePageIndex);
}

function renderEditorBlocks() {
  saveCurrentPage();
  renderPageOptions();
  appBlocksElement.replaceChildren();
  editorBlocks.forEach((block, index) => {
    const card = document.createElement("section");
    card.className = `app-block ${block.type === "text" ? "text-block" : "action-block"}`;
    const header = document.createElement("div");
    header.className = "app-block-header";
    const title = document.createElement("strong");
    title.textContent = block.type === "text" ? `Text block ${index + 1}` : `BPhone action ${index + 1}`;
    const remove = button("Remove", () => {
      editorBlocks.splice(index, 1);
      renderEditorBlocks();
    });
    remove.setAttribute("aria-label", `Remove block ${index + 1}`);
    header.append(title, remove);
    card.append(header);

    if (block.type === "text") {
      const input = document.createElement("textarea");
      input.maxLength = 4000;
      input.rows = 4;
      input.value = block.text;
      input.setAttribute("aria-label", `Text for block ${index + 1}`);
      input.addEventListener("input", () => {
        block.text = input.value;
        updateAppPreview();
      });
      card.append(input);
    } else {
      const label = document.createElement("label");
      label.textContent = "Button label";
      const input = document.createElement("input");
      input.maxLength = 64;
      input.value = block.label;
      input.setAttribute("aria-label", `Button label for action ${index + 1}`);
      input.addEventListener("input", () => {
        block.label = input.value;
        updateAppPreview();
      });
      const actionLabel = document.createElement("label");
      actionLabel.textContent = "BPhone action";
      const action = document.createElement("select");
      action.setAttribute("aria-label", `BPhone action for button ${index + 1}`);
      for (const [value, text] of [
        ["profile", "Show BPhone profile"],
        ["server-info", "Show server information"],
        ["contacts", "Show accepted contacts"],
        ["messages", "Open BPhone messages"],
        ["navigate", "Navigate to a page"]
      ]) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = text;
        action.append(option);
      }
      action.value = block.action.type;
      action.addEventListener("change", () => {
        block.action = action.value === "navigate"
          ? { type: "navigate", pageId: editorPages[0].id }
          : { type: action.value };
        renderEditorBlocks();
      });
      card.append(label, input, actionLabel, action);
      if (block.action.type === "navigate") {
        const targetLabel = document.createElement("label");
        targetLabel.textContent = "Destination page";
        const target = document.createElement("select");
        target.setAttribute("aria-label", `Destination for button ${index + 1}`);
        for (const page of editorPages) {
          const option = document.createElement("option");
          option.value = page.id;
          option.textContent = page.title || page.id;
          target.append(option);
        }
        target.value = block.action.pageId;
        target.addEventListener("change", () => {
          block.action.pageId = target.value;
          updateAppPreview();
        });
        card.append(targetLabel, target);
      }
    }
    appBlocksElement.append(card);
  });
  updateAppPreview();
}

function updateAppPreview() {
  previewTitle.textContent = pageTitleInput.value.trim() || "Untitled page";
  appPreview.replaceChildren();
  for (const block of editorBlocks) {
    const previewBlock = block.type === "text"
      ? document.createElement("p")
      : document.createElement("button");
    previewBlock.textContent = block.type === "text" ? block.text : block.label;
    if (block.type === "button") previewBlock.type = "button";
    appPreview.append(previewBlock);
  }
  manifestPreview.textContent = JSON.stringify({
    schemaVersion: 2,
    permissions: requestedPermissions(editorPages.flatMap(page => page.blocks)),
    pages: editorPages.map(page => ({
      id: page.id,
      title: page.title,
      blocks: page.blocks.map(block => block.type === "text"
        ? { type: "text", text: block.text }
        : { type: "button", label: block.label, action: { ...block.action } })
    }))
  }, null, 2);
}

function requestedPermissions(blocks) {
  const permissions = new Set();
  for (const block of blocks) {
    if (block.type !== "button") continue;
    if (block.action.type === "profile") permissions.add("profile.read");
    if (block.action.type === "server-info") permissions.add("server.info.read");
    if (block.action.type === "contacts") permissions.add("contacts.read");
    if (block.action.type === "messages") {
      permissions.add("messages.read");
      permissions.add("messages.send");
    }
  }
  return [...permissions];
}

async function request(path, { method = "GET", body, copilotToken } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (copilotToken) headers["X-GitHub-Copilot-Token"] = copilotToken;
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
  const result = await parseApiResponse(response);
  if (!response.ok) {
    const error = new Error(`${result.error || "Request failed"} (HTTP ${response.status})`);
    error.status = response.status;
    throw error;
  }
  return result;
}

function appPayload(form) {
  saveCurrentPage();
  if (editorPages.some(page => !page.blocks.length)) {
    throw new Error("Every app page must contain at least one block.");
  }
  const allBlocks = editorPages.flatMap(page => page.blocks);
  return {
    name: formValue(form, "name"),
    slug: formValue(form, "slug"),
    description: formValue(form, "description"),
    version: formValue(form, "version"),
    manifest: {
      schemaVersion: 2,
      permissions: requestedPermissions(allBlocks),
      pages: editorPages.map(page => ({
        id: page.id,
        title: page.title,
        blocks: page.blocks.map(block => block.type === "text"
          ? { type: "text", text: block.text }
          : { type: "button", label: block.label, action: { ...block.action } })
      }))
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
  editorPages = [{ id: "home", title: "Home", blocks: [{ type: "text", text: "" }] }];
  activePageIndex = 0;
  editorBlocks = editorPages[0].blocks;
  renderEditorBlocks();
}

function editApp(app) {
  editingAppId = app.id;
  editorTitle.textContent = "Edit app";
  cancelEditButton.classList.remove("hidden");
  document.querySelector("#app-name").value = app.name;
  document.querySelector("#app-slug").value = app.slug;
  document.querySelector("#app-description").value = app.description;
  document.querySelector("#app-version").value = app.version;
  if (app.manifest.schemaVersion === 2) {
    editorPages = app.manifest.pages.map(page => ({
      id: page.id,
      title: page.title,
      blocks: page.blocks.map(block => block.type === "text"
        ? { type: "text", text: block.text }
        : { type: "button", label: block.label, action: { ...block.action } })
    }));
  } else {
    editorPages = [{
      id: "home",
      title: app.manifest.pages[0].title,
      blocks: [{ type: "text", text: app.manifest.pages[0].body }]
    }];
  }
  activePageIndex = 0;
  editorBlocks = editorPages[0].blocks;
  pageTitleInput.value = editorPages[0].title;
  renderEditorBlocks();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function loadGeneratedDraft(app) {
  editingAppId = null;
  editorTitle.textContent = "Review generated draft";
  cancelEditButton.classList.add("hidden");
  document.querySelector("#app-name").value = app.name;
  document.querySelector("#app-slug").value = app.slug;
  document.querySelector("#app-description").value = app.description;
  document.querySelector("#app-version").value = app.version;
  editorPages = app.manifest.pages.map(page => ({
    id: page.id,
    title: page.title,
    blocks: page.blocks.map(block => block.type === "text"
      ? { type: "text", text: block.text }
      : { type: "button", label: block.label, action: { ...block.action } })
  }));
  activePageIndex = 0;
  editorBlocks = editorPages[0].blocks;
  pageTitleInput.value = editorPages[0].title;
  renderEditorBlocks();
  document.querySelector("#studio").scrollIntoView({ behavior: "smooth" });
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
  workspaceNav.classList.remove("hidden");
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
  const config = await parseApiResponse(response);
  if (!response.ok) {
    throw new Error(`${config.error || "BPhone API configuration request failed"} (HTTP ${response.status})`);
  }
  if (!config.enabled || !window.supabase?.createClient) {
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
    captureCopilotToken(session);
  });
  const { data, error } = await supabase.auth.getSession();
  if (error) {
    showMessage(error.message, true);
    return;
  }
  if (data.session) {
    captureCopilotToken(data.session);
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

connectCopilotButton.addEventListener("click", async () => {
  if (!accessToken) {
    showMessage("Sign in to BPhone before connecting GitHub.", true);
    return;
  }
  try {
    const { error } = await supabase.auth.linkIdentity({
      provider: "github",
      options: { redirectTo: `${window.location.origin}${window.location.pathname}` }
    });
    if (error) throw error;
  } catch (error) {
    showMessage(error.message, true);
  }
});

disconnectCopilotButton.addEventListener("click", () => {
  sessionStorage.removeItem(copilotTokenKey);
  updateCopilotConnection();
  showMessage("Copilot disconnected from this browser session.");
});

generateAppButton.addEventListener("click", async () => {
  const copilotToken = sessionStorage.getItem(copilotTokenKey);
  if (!copilotToken) {
    updateCopilotConnection();
    showMessage("Connect GitHub before generating an app.", true);
    return;
  }
  generateAppButton.disabled = true;
  generateAppButton.textContent = "Generating...";
  copilotStatus.textContent = "Asking GitHub Copilot to create a safe, editable draft...";
  try {
    const result = await request("/apps/generate", {
      method: "POST",
      body: { prompt: appIdea.value.trim() },
      copilotToken
    });
    loadGeneratedDraft(result.app);
    showMessage("Draft generated. Review it in the editor, then choose Save draft.");
  } catch (error) {
    showMessage(error.message, true);
  } finally {
    generateAppButton.textContent = "Generate draft";
    updateCopilotConnection();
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

document.querySelector("#add-text-block").addEventListener("click", () => {
  addEditorBlock({ type: "text", text: "" });
});
document.querySelector("#add-action-block").addEventListener("click", () => {
  if (editorBlocks.filter(block => block.type === "button").length >= 4) {
    showMessage("Each page can have up to four action buttons.", true);
    return;
  }
  const actionType = document.querySelector("#new-action-type").value;
  const action = actionType === "navigate"
    ? { type: "navigate", pageId: editorPages[0].id }
    : { type: actionType };
  addEditorBlock({ type: "button", label: "Open", action });
});
document.querySelector("#add-app-page").addEventListener("click", () => {
  saveCurrentPage();
  let nextNumber = editorPages.length + 1;
  while (editorPages.some(page => page.id === `page-${nextNumber}`)) nextNumber++;
  const page = {
    id: `page-${nextNumber}`,
    title: `Page ${nextNumber}`,
    blocks: [{ type: "text", text: "" }]
  };
  editorPages.push(page);
  activePageIndex = editorPages.length - 1;
  editorBlocks = page.blocks;
  pageTitleInput.value = page.title;
  renderEditorBlocks();
});
pageSelect.addEventListener("change", () => {
  saveCurrentPage();
  activePageIndex = Number(pageSelect.value);
  editorBlocks = editorPages[activePageIndex].blocks;
  pageTitleInput.value = editorPages[activePageIndex].title;
  renderEditorBlocks();
});
pageTitleInput.addEventListener("input", () => {
  saveCurrentPage();
  renderPageOptions();
  updateAppPreview();
});

cancelEditButton.addEventListener("click", resetEditor);
publishServer.addEventListener("change", renderAppsFromLastLoad);
signOutButton.addEventListener("click", async () => {
  try {
    sessionStorage.removeItem(copilotTokenKey);
    await supabase.auth.signOut();
    accessToken = null;
    updateCopilotConnection();
    loadedApps = [];
    servers = [];
    appCards.replaceChildren();
    serverCards.replaceChildren();
    workspace.classList.add("hidden");
    workspaceNav.classList.add("hidden");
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

updateCopilotConnection();
renderEditorBlocks();
void configureSupabase().catch(error => showMessage(error.message, true));
