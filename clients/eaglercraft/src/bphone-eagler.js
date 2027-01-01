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

function createClientId(cryptoApi) {
  if (typeof cryptoApi.randomUUID === "function") return cryptoApi.randomUUID();
  const bytes = cryptoApi.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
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
  let callTimer;
  let callPollInProgress = false;
  let currentAccountId;
  let activeCall;
  const clientId = `eaglercraft-${createClientId(window.crypto)}`;
  const mediaCallsAvailable = typeof window.RTCPeerConnection === "function"
    && typeof navigator.mediaDevices?.getUserMedia === "function";
  const iceServers = Array.isArray(window.BPHONE_ICE_SERVERS) ? window.BPHONE_ICE_SERVERS : [];

  header.append(title, close);
  panel.append(header, status, content);
  root.append(launcher, panel);
  documentRef.body.append(root);

  const setStatus = (message, kind = "") => {
    status.textContent = message;
    status.dataset.kind = kind;
  };
  const clearCallTimer = () => {
    if (callTimer) {
      window.clearInterval(callTimer);
      callTimer = undefined;
    }
  };
  const stopActiveCall = () => {
    if (!activeCall) return;
    activeCall.peerConnection?.close();
    activeCall.localStream?.getTracks().forEach((track) => track.stop());
    if (activeCall.remoteVideo) activeCall.remoteVideo.srcObject = null;
    if (activeCall.localVideo) activeCall.localVideo.srcObject = null;
    activeCall = undefined;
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
    clearCallTimer();
    const callId = activeCall?.callId;
    if (callId && api.accessToken) {
      api.endCall(callId).catch((error) => console.error("Could not end BPhone call", error));
    }
    stopActiveCall();
    currentAccountId = undefined;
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
      currentAccountId = account.id;
      let capabilitiesRegistered = false;
      if (mediaCallsAvailable) {
        try {
          await api.registerCapabilities({
            clientId,
            clientType: "eaglercraft",
            clientVersion: "0.1.0",
            features: ["calls.signaling.v1", "calls.audio", "calls.video"]
          });
          capabilitiesRegistered = true;
        } catch (error) {
          setStatus(`Signed in; calls unavailable: ${errorMessage(error)}`, "error");
        }
      }
      if (capabilitiesRegistered || !mediaCallsAvailable) setStatus("Signed in", "success");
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
        if (activeCall?.callId) await api.endCall(activeCall.callId).catch(() => {});
        stopActiveCall();
        clearCallTimer();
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
      if (capabilitiesRegistered) startCallPolling();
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
          const audioCall = element("button", { type: "button" }, "Audio");
          audioCall.addEventListener("click", () => startCall({
            accountId: contact.contact_account_id,
            username: contact.username,
            displayName: contact.display_name
          }, "audio"));
          const videoCall = element("button", { type: "button" }, "Video");
          videoCall.addEventListener("click", () => startCall({
            accountId: contact.contact_account_id,
            username: contact.username,
            displayName: contact.display_name
          }, "video"));
          row.append(message, audioCall, videoCall);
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

  const startCallPolling = () => {
    clearCallTimer();
    callTimer = window.setInterval(pollCalls, 2000);
    void pollCalls();
  };

  const showCallScreen = (record, incoming = false) => {
    content.replaceChildren(
      element("p", { className: "bphone-account" },
        record.contact.displayName || record.contact.username),
      element("p", { className: "bphone-call-state" },
        incoming ? `Incoming ${record.callType} call` : `Starting ${record.callType} call…`)
    );
    const media = element("div", { className: "bphone-call-media" });
    const remoteVideo = element("video", {
      className: "bphone-remote-video",
      autoplay: "",
      playsinline: ""
    });
    const localVideo = element("video", {
      className: "bphone-local-video",
      autoplay: "",
      playsinline: "",
      muted: ""
    });
    media.append(remoteVideo, localVideo);
    content.append(media);
    record.remoteVideo = remoteVideo;
    record.localVideo = localVideo;
    if (record.remoteStream) remoteVideo.srcObject = record.remoteStream;
    if (record.localStream) localVideo.srcObject = record.localStream;

    if (incoming) {
      const actions = element("div", { className: "bphone-call-actions" });
      const accept = element("button", { type: "button" }, "Answer");
      accept.addEventListener("click", () => answerCall(record.call));
      const decline = element("button", { className: "bphone-decline", type: "button" }, "Decline");
      decline.addEventListener("click", () => declineCall(record.call));
      actions.append(accept, decline);
      content.append(actions);
    } else {
      const hangup = element("button", { className: "bphone-decline", type: "button" }, "Hang up");
      hangup.addEventListener("click", hangUp);
      content.append(hangup);
    }
  };

  const peerConnectionFor = (record) => {
    const peerConnection = new window.RTCPeerConnection({ iceServers });
    record.peerConnection = peerConnection;
    for (const track of record.localStream.getTracks()) {
      peerConnection.addTrack(track, record.localStream);
    }
    peerConnection.onicecandidate = (event) => {
      if (!event.candidate?.candidate || activeCall !== record) return;
      const candidate = event.candidate.toJSON();
      if (!record.callId || !record.accepted) {
        record.localCandidates.push(candidate);
      } else {
        api.sendIceCandidate(record.callId, candidate).catch((error) => {
          setStatus(errorMessage(error), "error");
        });
      }
    };
    peerConnection.ontrack = (event) => {
      if (activeCall !== record) return;
      record.remoteStream = event.streams[0];
      if (record.remoteVideo) record.remoteVideo.srcObject = record.remoteStream;
    };
    return peerConnection;
  };

  const flushLocalCandidates = async (record) => {
    const candidates = record.localCandidates.splice(0);
    for (const candidate of candidates) {
      await api.sendIceCandidate(record.callId, candidate);
    }
  };

  const applyRemoteCandidates = async (record) => {
    const pending = record.remoteCandidates.splice(0);
    for (const candidate of pending) {
      await record.peerConnection.addIceCandidate(new window.RTCIceCandidate(candidate));
    }
  };

  const startCall = async (contact, callType) => {
    if (!mediaCallsAvailable) {
      setStatus("Voice calls require a secure browser context with media support.", "error");
      return;
    }
    if (activeCall) {
      setStatus("Finish the current call first.", "error");
      return;
    }
    try {
      const negotiation = await api.negotiateCapabilities(contact.accountId, clientId);
      const requiredFeature = callType === "audio" ? "calls.audio" : "calls.video";
      if (!negotiation.features.includes(requiredFeature)
          || !negotiation.features.includes("calls.signaling.v1")) {
        throw new Error("This contact has no compatible client for that call type.");
      }
      const localStream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: callType === "video"
      });
      const record = {
        contact,
        callType,
        localStream,
        localCandidates: [],
        remoteCandidates: [],
        lastCandidateId: 0,
        accepted: false,
        initiator: true
      };
      activeCall = record;
      showCallScreen(record);
      const peerConnection = peerConnectionFor(record);
      const offer = await peerConnection.createOffer();
      await peerConnection.setLocalDescription(offer);
      const result = await api.createCall(
        contact.accountId,
        clientId,
        callType,
        peerConnection.localDescription.sdp
      );
      record.callId = result.call.id;
      setStatus(`Calling ${contact.displayName || contact.username}…`, "success");
    } catch (error) {
      const failedCallId = activeCall?.callId;
      stopActiveCall();
      if (failedCallId) {
        await api.endCall(failedCallId).catch((cleanupError) => {
          console.error("Could not end failed BPhone call", cleanupError);
        });
      }
      setStatus(errorMessage(error), "error");
      await showContacts();
    }
  };

  const answerCall = async (call) => {
    const record = activeCall;
    if (!record || record.callId !== call.id) return;
    try {
      record.localStream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: record.callType === "video"
      });
      showCallScreen(record);
      const peerConnection = peerConnectionFor(record);
      await peerConnection.setRemoteDescription({ type: "offer", sdp: call.offer_sdp });
      await applyRemoteCandidates(record);
      const answer = await peerConnection.createAnswer();
      await peerConnection.setLocalDescription(answer);
      await api.answerCall(call.id, true, clientId, peerConnection.localDescription.sdp);
      record.accepted = true;
      setStatus("Call connected", "success");
      await flushLocalCandidates(record);
    } catch (error) {
      const cleanup = record.accepted
        ? api.endCall(call.id)
        : api.answerCall(call.id, false);
      await cleanup.catch((cleanupError) => {
        console.error("Could not clean up failed BPhone call", cleanupError);
      });
      stopActiveCall();
      setStatus(errorMessage(error), "error");
      await showContacts();
    }
  };

  const declineCall = async (call) => {
    try {
      await api.answerCall(call.id, false);
      setStatus("Call declined");
    } catch (error) {
      setStatus(errorMessage(error), "error");
    }
    stopActiveCall();
    await showContacts();
  };

  const pollCallCandidates = async (record) => {
    if (!record.accepted || !record.callId) return;
    const { candidates } = await api.iceCandidates(record.callId, record.lastCandidateId);
    for (const signal of candidates) {
      record.lastCandidateId = Math.max(record.lastCandidateId, signal.id);
      if (record.peerConnection.remoteDescription) {
        await record.peerConnection.addIceCandidate(
          new window.RTCIceCandidate(signal.candidate)
        );
      } else {
        record.remoteCandidates.push(signal.candidate);
      }
    }
  };

  const pollCalls = async () => {
    if (callPollInProgress || !api.accessToken || !currentAccountId) return;
    callPollInProgress = true;
    try {
      const { calls } = await api.calls();
      if (activeCall?.callId) {
        const current = calls.find((call) => call.id === activeCall.callId);
        if (!current) {
          stopActiveCall();
          setStatus("Call ended");
          await showContacts();
          return;
        }
        if (current.status === "accepted" && activeCall.initiator
            && current.answer_sdp && !activeCall.peerConnection.remoteDescription) {
          await activeCall.peerConnection.setRemoteDescription({
            type: "answer",
            sdp: current.answer_sdp
          });
          activeCall.accepted = true;
          await applyRemoteCandidates(activeCall);
          await flushLocalCandidates(activeCall);
          setStatus("Call connected", "success");
        } else if (current.status === "accepted" && !activeCall.initiator) {
          activeCall.accepted = true;
        }
        await pollCallCandidates(activeCall);
        return;
      }
      if (activeCall) return;
      const incoming = calls.find((call) =>
        call.status === "ringing" && call.recipient_account_id === currentAccountId);
      if (incoming) {
        const contact = {
          accountId: incoming.caller_account_id,
          username: incoming.caller_username,
          displayName: incoming.caller_username
        };
        activeCall = {
          callId: incoming.id,
          call: incoming,
          contact,
          callType: incoming.call_type,
          localCandidates: [],
          remoteCandidates: [],
          lastCandidateId: 0,
          accepted: false,
          initiator: false
        };
        showCallScreen(activeCall, true);
        setStatus(`Incoming ${incoming.call_type} call`, "success");
      }
    } catch (error) {
      setStatus(errorMessage(error), "error");
    } finally {
      callPollInProgress = false;
    }
  };

  const hangUp = async () => {
    const callId = activeCall?.callId;
    stopActiveCall();
    if (callId) {
      try {
        await api.endCall(callId);
      } catch (error) {
        setStatus(errorMessage(error), "error");
      }
    }
    setStatus("Call ended");
    await showContacts();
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
    destroy: () => {
      clearConversationTimer();
      clearCallTimer();
      const callId = activeCall?.callId;
      if (callId && api.accessToken) {
        api.endCall(callId).catch((error) => console.error("Could not end BPhone call", error));
      }
      stopActiveCall();
      root.remove();
    }
  };
}

function errorMessage(error) {
  if (error instanceof BPhoneApiError) return error.message;
  return error instanceof Error ? error.message : "Unexpected BPhone client error";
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
