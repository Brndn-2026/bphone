export class BPhoneApiError extends Error {
  constructor(status, message) {
    super(message);
    this.name = "BPhoneApiError";
    this.status = status;
  }
}

export class BPhoneApi {
  constructor(baseUrl, fetchImpl = globalThis.fetch) {
    if (typeof baseUrl !== "string" || !baseUrl.trim()) {
      throw new TypeError("A BPhone backend URL is required");
    }
    if (typeof fetchImpl !== "function") {
      throw new TypeError("Fetch is not available in this client");
    }
    let parsedUrl;
    try {
      parsedUrl = new URL(baseUrl.trim());
    } catch {
      throw new TypeError("The BPhone backend URL must be an absolute HTTP(S) URL");
    }
    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
      throw new TypeError("The BPhone backend URL must use HTTP or HTTPS");
    }
    this.baseUrl = parsedUrl.href.replace(/\/+$/, "");
    this.fetchImpl = fetchImpl.bind(globalThis);
    this.accessToken = null;
  }

  async health() {
    return this.request("/api/health");
  }

  async login(identity, password) {
    const result = await this.request("/api/auth/login", {
      method: "POST",
      body: { identity, password }
    });
    if (typeof result.accessToken !== "string" || !result.accessToken) {
      throw new BPhoneApiError(502, "Backend returned no access token");
    }
    this.accessToken = result.accessToken;
    return result;
  }

  async profile() {
    return this.request("/api/auth/me", { authenticated: true });
  }

  async contacts() {
    return this.request("/api/contacts", { authenticated: true });
  }

  async addContact(username) {
    return this.request("/api/contacts", {
      method: "POST",
      authenticated: true,
      body: { username }
    });
  }

  async acceptContact(contactId) {
    return this.request(`/api/contacts/${encodeURIComponent(contactId)}/accept`, {
      method: "POST",
      authenticated: true,
      body: {}
    });
  }

  async removeContact(contactId) {
    return this.request(`/api/contacts/${encodeURIComponent(contactId)}`, {
      method: "DELETE",
      authenticated: true
    });
  }

  async conversations() {
    return this.request("/api/messages/conversations", { authenticated: true });
  }

  async messages(contactAccountId) {
    return this.request(`/api/messages/${encodeURIComponent(contactAccountId)}`, {
      authenticated: true
    });
  }

  async sendMessage(contactAccountId, content) {
    return this.request(`/api/messages/${encodeURIComponent(contactAccountId)}`, {
      method: "POST",
      authenticated: true,
      body: { content }
    });
  }

  async registerCapabilities(client) {
    return this.request("/api/capabilities", {
      method: "POST",
      authenticated: true,
      body: client
    });
  }

  async negotiateCapabilities(peerAccountId, clientId) {
    return this.request("/api/capabilities/negotiate", {
      method: "POST",
      authenticated: true,
      body: { peerAccountId, clientId }
    });
  }

  async calls() {
    return this.request("/api/calls", { authenticated: true });
  }

  async listMarketplaceApps(serverId = "") {
    const query = serverId ? `?serverId=${encodeURIComponent(serverId)}` : "";
    return this.request(`/api/apps${query}`);
  }

  async listInstalledApps(serverId) {
    return this.request(`/api/apps/installed?serverId=${encodeURIComponent(serverId)}`, {
      authenticated: true
    });
  }

  async installApp(appId, serverId, permissions = []) {
    return this.request(`/api/apps/${encodeURIComponent(appId)}/install`, {
      method: "POST",
      authenticated: true,
      body: { serverId, permissions }
    });
  }

  async uninstallApp(appId) {
    return this.request(`/api/apps/${encodeURIComponent(appId)}/install`, {
      method: "DELETE",
      authenticated: true
    });
  }

  async runAppAction(appId, action) {
    return this.request(`/api/apps/${encodeURIComponent(appId)}/actions`, {
      method: "POST",
      authenticated: true,
      body: action
    });
  }

  async createCall(recipientAccountId, clientId, callType, offerSdp) {
    return this.request("/api/calls", {
      method: "POST",
      authenticated: true,
      body: { recipientAccountId, clientId, callType, offerSdp }
    });
  }

  async answerCall(callId, accepted, clientId, answerSdp) {
    const body = { accepted };
    if (clientId) body.clientId = clientId;
    if (answerSdp) body.answerSdp = answerSdp;
    return this.request(`/api/calls/${encodeURIComponent(callId)}/answer`, {
      method: "POST",
      authenticated: true,
      body
    });
  }

  async sendIceCandidate(callId, candidate) {
    return this.request(`/api/calls/${encodeURIComponent(callId)}/candidates`, {
      method: "POST",
      authenticated: true,
      body: candidate
    });
  }

  async iceCandidates(callId, afterId = 0) {
    return this.request(`/api/calls/${encodeURIComponent(callId)}/candidates?after=${afterId}`, {
      authenticated: true
    });
  }

  async endCall(callId) {
    return this.request(`/api/calls/${encodeURIComponent(callId)}/end`, {
      method: "POST",
      authenticated: true,
      body: {}
    });
  }

  async logout() {
    try {
      await this.request("/api/auth/logout", {
        method: "POST",
        authenticated: true
      });
    } finally {
      this.accessToken = null;
    }
  }

  async request(path, options = {}) {
    const headers = {};
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    if (options.authenticated) {
      if (!this.accessToken) {
        throw new BPhoneApiError(401, "Please sign in first");
      }
      headers.Authorization = `Bearer ${this.accessToken}`;
    }

    let response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method: options.method ?? "GET",
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        mode: "cors",
        credentials: "omit"
      });
    } catch (error) {
      const backendOrigin = new URL(this.baseUrl).origin;
      throw new BPhoneApiError(0, `Cannot reach the BPhone backend at ${backendOrigin}. Check the URL and connection.`);
    }

    let result;
    if (response.status !== 204) {
      try {
        result = await response.json();
      } catch {
        throw new BPhoneApiError(response.status, "Backend returned an unreadable response");
      }
    }
    if (!response.ok) {
      throw new BPhoneApiError(response.status, result?.error ?? "BPhone request failed");
    }
    return result;
  }
}
