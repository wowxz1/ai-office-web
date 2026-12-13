"use strict";

const config = window.AI_OFFICE_CONFIG || {};
const relayUrl = String(config.RELAY_URL || "").replace(/\/$/, "");
const googleClientId = String(config.GOOGLE_CLIENT_ID || "");

const SESSION_KEY = "aiOfficeSessionToken";
const EMAIL_KEY = "aiOfficeEmail";
const MEETING_ENABLED_KEY = "aiOfficeMeetingEnabled";
const MEETING_TURNS_KEY = "aiOfficeMeetingTurns";

const elements = {
  loginScreen: document.querySelector("#login-screen"),
  officeScreen: document.querySelector("#office-screen"),
  loginStatus: document.querySelector("#login-status"),
  logoutButton: document.querySelector("#logout-button"),
  tabDirective: document.querySelector("#tab-directive"),
  tabChat: document.querySelector("#tab-chat"),
  panelDirective: document.querySelector("#panel-directive"),
  panelChat: document.querySelector("#panel-chat"),
  directiveTarget: document.querySelector("#directive-target"),
  directiveMessage: document.querySelector("#directive-message"),
  directiveSend: document.querySelector("#directive-send"),
  directiveStatus: document.querySelector("#directive-status"),
  directiveReplies: document.querySelector("#directive-replies"),
  chatFeed: document.querySelector("#chat-feed"),
  chatStatus: document.querySelector("#chat-status"),
  chatMessage: document.querySelector("#chat-message"),
  chatSend: document.querySelector("#chat-send"),
  modeSingle: document.querySelector("#mode-single"),
  modeMeeting: document.querySelector("#mode-meeting"),
  turnPills: document.querySelector("#turn-pills"),
};

let directiveTimer = null;
let chatTimer = null;
let meetingEnabled = sessionStorage.getItem(MEETING_ENABLED_KEY) === "true";
let meetingTurns = Number(sessionStorage.getItem(MEETING_TURNS_KEY) || "4");
if (![4, 6, 8].includes(meetingTurns)) meetingTurns = 4;

function isPlaceholder(value) {
  return !value || value.includes("여기에-");
}

function sessionToken() {
  return sessionStorage.getItem(SESSION_KEY) || "";
}

function setStatus(element, message) {
  element.textContent = message || "";
}

async function api(path, options = {}) {
  const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
  const token = sessionToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${relayUrl}${path}`, { ...options, headers });
  if (response.status === 401 && path !== "/api/auth/google") {
    logout("세션이 만료됐어요. 다시 로그인해 주세요.");
    throw new Error("로그인이 필요합니다.");
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.detail || `요청에 실패했어요 (${response.status})`);
  }
  return data;
}

function showOffice() {
  elements.loginScreen.hidden = true;
  elements.officeScreen.hidden = false;
  elements.logoutButton.hidden = false;
  startPolling();
  refreshDirectiveReplies();
  refreshChatFeed();
}

function logout(message = "") {
  sessionStorage.removeItem(SESSION_KEY);
  sessionStorage.removeItem(EMAIL_KEY);
  stopPolling();
  elements.loginScreen.hidden = false;
  elements.officeScreen.hidden = true;
  elements.logoutButton.hidden = true;
  setStatus(elements.loginStatus, message);
}

function startPolling() {
  stopPolling();
  directiveTimer = window.setInterval(refreshDirectiveReplies, 25_000);
  chatTimer = window.setInterval(refreshChatFeed, 28_000);
}

function stopPolling() {
  if (directiveTimer) window.clearInterval(directiveTimer);
  if (chatTimer) window.clearInterval(chatTimer);
  directiveTimer = null;
  chatTimer = null;
}

async function handleGoogleCredential(response) {
  try {
    setStatus(elements.loginStatus, "로그인을 확인하고 있어요…");
    const data = await api("/api/auth/google", {
      method: "POST",
      body: JSON.stringify({ id_token: response.credential }),
    });
    // 세션 토큰은 sessionStorage에만 저장합니다.
    sessionStorage.setItem(SESSION_KEY, data.session_token);
    if (data.email) sessionStorage.setItem(EMAIL_KEY, data.email);
    setStatus(elements.loginStatus, "");
    showOffice();
  } catch (error) {
    setStatus(elements.loginStatus, error.message);
  }
}

function initGoogleLogin() {
  if (isPlaceholder(googleClientId) || isPlaceholder(relayUrl)) {
    setStatus(
      elements.loginStatus,
      "아직 설정이 필요해요. config.js에 Google 클라이언트 ID와 릴레이 주소를 넣어 주세요."
    );
    return;
  }
  const waitForGoogle = () => {
    if (!window.google?.accounts?.id) {
      window.setTimeout(waitForGoogle, 200);
      return;
    }
    window.google.accounts.id.initialize({
      client_id: googleClientId,
      callback: handleGoogleCredential,
    });
    window.google.accounts.id.renderButton(
      document.querySelector("#google-login-button"),
      { theme: "outline", size: "large", text: "signin_with", locale: "ko" }
    );
  };
  waitForGoogle();
}

function switchTab(tab) {
  const directive = tab === "directive";
  elements.tabDirective.classList.toggle("is-active", directive);
  elements.tabChat.classList.toggle("is-active", !directive);
  elements.panelDirective.hidden = !directive;
  elements.panelChat.hidden = directive;
  if (directive) refreshDirectiveReplies();
  else refreshChatFeed();
}

function speakerFor(source) {
  return source === "pickle"
    ? { label: "피클 AI", className: "bubble-pickle" }
    : { label: "메타 뮤즈", className: "bubble-muse" };
}

function makeBubble({ speaker, text, className, isUser = false, badge = "" }) {
  const row = document.createElement("div");
  row.className = `bubble-row${isUser ? " is-user" : ""}`;
  const bubble = document.createElement("div");
  bubble.className = `bubble ${className}`;
  if (speaker) {
    const name = document.createElement("span");
    name.className = "speaker";
    name.textContent = badge ? `${speaker} · ${badge}` : speaker;
    bubble.append(name);
  }
  bubble.append(document.createTextNode(text || ""));
  row.append(bubble);
  return row;
}

function makeCenterBadge(text) {
  const badge = document.createElement("div");
  badge.className = "center-badge";
  badge.textContent = text;
  return badge;
}

function displayMessage(item) {
  const message = String(item.message || "");
  // 첫 턴 머리말은 떼고 주제 원문만 보여줍니다.
  return message.replace(/^\[자동 회의 1\/\d+\] 주제:\s*/, "");
}

async function ackDisplayed(items) {
  const ids = items.filter((item) => !item.acked).map((item) => item.id);
  if (!ids.length) return;
  try {
    await api("/api/muse-chat/ack", {
      method: "POST",
      body: JSON.stringify({ ids }),
    });
  } catch {
    // 화면 표시 자체는 이미 끝났으므로, 확인 실패는 다음 새로고침에서 다시 시도합니다.
  }
}

async function refreshDirectiveReplies() {
  if (!sessionToken()) return;
  try {
    const data = await api("/api/muse-chat/replies");
    const items = data.items || [];
    elements.directiveReplies.replaceChildren();
    if (!items.length) {
      const empty = document.createElement("p");
      empty.className = "empty";
      empty.textContent = "아직 받은 답장이 없어요.";
      elements.directiveReplies.append(empty);
      return;
    }
    for (const item of items) {
      const speaker = speakerFor(item.source);
      const badge =
        item.max_turns > 1 ? `회의 ${item.turn_index}/${item.max_turns}` : "";
      elements.directiveReplies.append(
        makeBubble({
          speaker: speaker.label,
          text: item.reply || "",
          className: speaker.className,
          badge,
        })
      );
    }
    await ackDisplayed(items);
  } catch (error) {
    setStatus(elements.directiveStatus, error.message);
  }
}

async function refreshChatFeed() {
  if (!sessionToken()) return;
  try {
    const data = await api("/api/agent-chat/feed");
    const items = data.items || [];
    elements.chatFeed.replaceChildren();
    if (!items.length) {
      const empty = document.createElement("p");
      empty.className = "empty";
      empty.textContent = "아직 대화가 없어요. 아래에서 첫 메시지를 보내보세요.";
      elements.chatFeed.append(empty);
    }
    let hasPending = false;
    for (const item of items) {
      if (item.status === "pending") hasPending = true;
      if (item.max_turns > 1 && item.turn_index > 1) {
        const target = speakerFor(item.source).label;
        elements.chatFeed.append(
          makeCenterBadge(
            `🤝 회의 ${item.turn_index}/${item.max_turns} · ${target}에게 전달 중`
          )
        );
      } else {
        elements.chatFeed.append(
          makeBubble({
            speaker: "나",
            text: displayMessage(item),
            className: "bubble-user",
            isUser: true,
          })
        );
      }
      if (item.reply) {
        const speaker = speakerFor(item.source);
        const badge =
          item.max_turns > 1 ? `회의 ${item.turn_index}/${item.max_turns}` : "";
        elements.chatFeed.append(
          makeBubble({
            speaker: speaker.label,
            text: item.reply,
            className: speaker.className,
            badge,
          })
        );
      }
    }
    setStatus(elements.chatStatus, hasPending ? "다음 답변을 기다려요" : "");
    elements.chatFeed.scrollTop = elements.chatFeed.scrollHeight;
  } catch (error) {
    setStatus(elements.chatStatus, error.message);
  }
}

async function sendDirective() {
  const message = elements.directiveMessage.value.trim();
  if (!message) {
    setStatus(elements.directiveStatus, "지시 내용을 적어 주세요.");
    return;
  }
  elements.directiveSend.disabled = true;
  try {
    await api("/api/muse-chat/send", {
      method: "POST",
      body: JSON.stringify({
        message,
        source: elements.directiveTarget.value,
        meeting_turns: 1,
      }),
    });
    elements.directiveMessage.value = "";
    setStatus(elements.directiveStatus, "보냈어요. 답장이 오면 여기에 표시할게요.");
    await refreshChatFeed();
  } catch (error) {
    setStatus(elements.directiveStatus, error.message);
  } finally {
    elements.directiveSend.disabled = false;
  }
}

function renderMeetingControls() {
  elements.modeSingle.classList.toggle("is-active", !meetingEnabled);
  elements.modeMeeting.classList.toggle("is-active", meetingEnabled);
  elements.turnPills.hidden = !meetingEnabled;
  for (const pill of elements.turnPills.querySelectorAll(".pill")) {
    pill.classList.toggle("is-active", Number(pill.dataset.turns) === meetingTurns);
  }
  elements.chatMessage.placeholder = meetingEnabled
    ? `회의 주제를 적어 주세요 (${meetingTurns}턴)`
    : "뮤즈에게 물어보세요";
  sessionStorage.setItem(MEETING_ENABLED_KEY, String(meetingEnabled));
  sessionStorage.setItem(MEETING_TURNS_KEY, String(meetingTurns));
}

async function sendChat() {
  const message = elements.chatMessage.value.trim();
  if (!message) {
    setStatus(elements.chatStatus, "메시지를 적어 주세요.");
    return;
  }
  elements.chatSend.disabled = true;
  try {
    await api("/api/muse-chat/send", {
      method: "POST",
      body: JSON.stringify({
        message,
        source: "agent-room",
        meeting_turns: meetingEnabled ? meetingTurns : 1,
        topic: meetingEnabled ? message : null,
      }),
    });
    elements.chatMessage.value = "";
    await refreshChatFeed();
  } catch (error) {
    setStatus(elements.chatStatus, error.message);
  } finally {
    elements.chatSend.disabled = false;
  }
}

elements.logoutButton.addEventListener("click", () => logout());
elements.tabDirective.addEventListener("click", () => switchTab("directive"));
elements.tabChat.addEventListener("click", () => switchTab("chat"));
elements.directiveSend.addEventListener("click", sendDirective);
elements.chatSend.addEventListener("click", sendChat);
elements.modeSingle.addEventListener("click", () => {
  meetingEnabled = false;
  renderMeetingControls();
});
elements.modeMeeting.addEventListener("click", () => {
  meetingEnabled = true;
  renderMeetingControls();
});
for (const pill of elements.turnPills.querySelectorAll(".pill")) {
  pill.addEventListener("click", () => {
    meetingTurns = Number(pill.dataset.turns);
    renderMeetingControls();
  });
}

renderMeetingControls();
initGoogleLogin();
if (sessionToken()) showOffice();
