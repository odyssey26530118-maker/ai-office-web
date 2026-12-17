/* AI 비서실 — 웹 데스크
 *
 * 비밀값은 이 파일에도 config.js에도 없습니다.
 * 세션 토큰은 sessionStorage에만 두고, 401이 오면 로그아웃 화면으로 돌아갑니다.
 */

(function () {
  "use strict";

  const config = window.AI_OFFICE_CONFIG || {};
  const BASE_URL = String(config.RELAY_BASE_URL || "").replace(/\/+$/, "");
  const CLIENT_ID = String(config.GOOGLE_CLIENT_ID || "");

  const SESSION_KEY = "ai-office.session";
  const TAB_KEY = "ai-office.tab";
  const MODE_KEY = "ai-office.meetingMode";
  const TURNS_KEY = "ai-office.meetingTurns";

  const DESK_POLL_MS = 25000; // 지시 탭: 25초 폴링
  const ROOM_POLL_MS = 28000; // 채팅방: 28초 피드 동기화
  const USAGE_POLL_MS = 60000; // 사용량: 60초마다 새로 읽기
  const TURN_CHOICES = [4, 6, 8];

  const state = {
    session: null,
    email: "",
    tab: "desk",
    desk: [],
    feed: [],
    usage: null,
    usageError: "",
    tidy: false,
    mode: "single",
    turns: 4,
    timers: { desk: null, room: null, usage: null },
  };

  let deskInFlight = false;
  let roomInFlight = false;
  let usageInFlight = false;

  // ───────────────────────────── 작은 도우미 ─────────────────────────────
  const $ = (id) => document.getElementById(id);

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  class ApiError extends Error {
    constructor(message, status) {
      super(message);
      this.name = "ApiError";
      this.status = status || 0;
    }
  }

  function timeOf(iso) {
    if (!iso) return "";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    const hh = String(date.getHours()).padStart(2, "0");
    const mm = String(date.getMinutes()).padStart(2, "0");
    return `${hh}:${mm}`;
  }

  /** 말하는 쪽 표: 서버 source → 색(키)·이름·아바타 */
  const SPEAKERS = {
    web: { key: "muse", name: "메타 뮤즈", avatar: "🎭" },
    "agent-room": { key: "muse", name: "메타 뮤즈", avatar: "🎭" },
    muse: { key: "muse", name: "메타 뮤즈", avatar: "🎭" },
    pickle: { key: "pickle", name: "피클AI", avatar: "🥒" },
    gpt: { key: "gpt", name: "지피티", avatar: "🤖" },
    gemini: { key: "gemini", name: "제미나이", avatar: "✨" },
    "claude-app": { key: "claude-app", name: "클로드 앱", avatar: "🧠" },
    antigravity: { key: "antigravity", name: "안티그래비티", avatar: "🛰️" },
    "claude-code": { key: "claude-code", name: "클로드 코드", avatar: "🧡" },
    codex: { key: "codex", name: "코덱스", avatar: "⌨️" },
    ollama: { key: "ollama", name: "올라마", avatar: "🦙" },
  };

  /** 지시 대상 select의 짧은 이름 */
  const TARGET_LABEL = {
    muse: "뮤즈",
    pickle: "피클",
    gemini: "제미나이",
    "claude-app": "클로드 앱",
    gpt: "지피티",
    antigravity: "안티그래비티",
    "claude-code": "클로드 코드",
    codex: "코덱스",
    ollama: "올라마",
  };

  function speaker(source) {
    return SPEAKERS[source] || SPEAKERS.web;
  }

  /** 사용량 카드 한 장의 이름·아이콘(서버의 agent 값 기준) */
  const AI_CARDS = {
    claude: { name: "클로드", avatar: "🧡" },
    codex: { name: "지피티 · 코덱스", avatar: "⌨️" },
    gemini: { name: "제미나이 · 안티그래비티", avatar: "🛰️" },
    ollama: { name: "올라마", avatar: "🦙" },
    pickle: { name: "피클", avatar: "🥒" },
  };

  const USAGE_STATUS = {
    ok: "정상",
    local_unlimited: "로컬 무제한",
    needs_login: "로그인 필요",
    not_installed: "설치 안 됨",
    offline: "꺼져 있음",
    error: "오류",
    unknown: "확인 중",
    no_data: "PC 동기화 전",
  };

  /** 보고가 아직 없을 때, 그 카드를 어떻게 채우는지 한 줄로 알려 줍니다. */
  const USAGE_EMPTY_HINT = {
    claude: "PC에서 claude로 한 번 로그인하면 사용량이 채워집니다.",
    codex: "PC에서 codex로 한 번 로그인하면 사용량이 채워집니다.",
    gemini: "PC에서 gemini(또는 안티그래비티)로 로그인하면 상태가 채워집니다.",
    ollama: "PC에서 올라마를 켜 두면 설치한 모델이 나옵니다.",
    pickle: "PC 워커가 한 번 보고하면 플랜까지 표시됩니다.",
  };

  function pct(value) {
    if (typeof value !== "number" || !Number.isFinite(value)) return "–";
    return `${Math.round(value)}%`;
  }

  function levelOf(value) {
    if (typeof value !== "number" || !Number.isFinite(value)) return "";
    if (value >= 90) return "bad";
    if (value >= 70) return "warn";
    return "";
  }

  function ageText(seconds) {
    if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) return "–";
    if (seconds < 60) return "방금";
    if (seconds < 3600) return `${Math.floor(seconds / 60)}분 전`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}시간 전`;
    return `${Math.floor(seconds / 86400)}일 전`;
  }

  function clockOf(iso) {
    if (!iso) return "";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    const mm = String(date.getMonth() + 1).padStart(2, "0");
    const dd = String(date.getDate()).padStart(2, "0");
    return `${mm}/${dd} ${timeOf(iso)}`;
  }

  function speakerName(source) {
    return speaker(source).name;
  }

  function isPlaceholder(value, marker) {
    return !value || value.indexOf(marker) !== -1;
  }

  const HEADER_RE = /^\[자동 회의 (\d+)\/(\d+)\]\s*주제:\s*([\s\S]*)$/;

  /** 1턴 머리말([자동 회의 n/m] 주제:)을 떼고 주제 원문만 남깁니다. */
  function stripMeetingHeader(text) {
    const raw = String(text || "");
    const match = HEADER_RE.exec(raw);
    if (!match) return raw;
    // 머리말 뒤 첫 문단(주제)만 보여 줍니다. 역할 안내는 말풍선에 넣지 않습니다.
    const topic = match[3].split(/\n\s*\n/)[0].trim();
    return topic || raw;
  }

  function toast(message, ms) {
    const node = $("toast");
    node.textContent = message;
    node.hidden = false;
    window.clearTimeout(toast._timer);
    toast._timer = window.setTimeout(() => {
      node.hidden = true;
    }, ms || 3600);
  }

  function setText(node, text) {
    if (node) node.textContent = text || "";
  }

  // ───────────────────────────── 저장소 ─────────────────────────────
  function readSession() {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (!data || !data.token) return null;
      if (data.expires_at && Date.parse(data.expires_at) <= Date.now()) {
        sessionStorage.removeItem(SESSION_KEY);
        return null;
      }
      return data;
    } catch (err) {
      return null;
    }
  }

  function saveSession(session) {
    state.session = session;
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch (err) {
      /* 저장할 수 없어도 이번 탭에서는 동작합니다. */
    }
  }

  function clearSession() {
    state.session = null;
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch (err) {
      /* 무시 */
    }
  }

  // ───────────────────────────── API ─────────────────────────────
  async function api(path, options) {
    const opts = options || {};
    if (!BASE_URL || isPlaceholder(BASE_URL, "YOUR-RELAY")) {
      throw new ApiError("config.js의 RELAY_BASE_URL을 채워 주세요.", 0);
    }
    const headers = { Accept: "application/json" };
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";
    if (opts.auth !== false && state.session) {
      headers.Authorization = `Bearer ${state.session.token}`;
    }

    let response;
    try {
      response = await fetch(`${BASE_URL}${path}`, {
        method: opts.method || "GET",
        headers,
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        cache: "no-store",
      });
    } catch (err) {
      throw new ApiError("릴레이에 연결하지 못했어요. 네트워크를 확인해 주세요.", 0);
    }

    if (response.status === 401 && opts.auth !== false) {
      handleUnauthorized();
      throw new ApiError("세션이 만료됐어요. 다시 로그인해 주세요.", 401);
    }

    let data = null;
    try {
      data = await response.json();
    } catch (err) {
      data = null;
    }

    if (!response.ok) {
      let message = "";
      if (data && data.detail && typeof data.detail === "object") {
        message = data.detail.message || data.detail.code || "";
      } else if (data && typeof data.detail === "string") {
        message = data.detail;
      } else if (data && data.message) {
        message = data.message;
      }
      throw new ApiError(message || `요청이 실패했어요 (${response.status})`, response.status);
    }
    return data || {};
  }

  // ───────────────────────────── 화면 전환 ─────────────────────────────
  function showLoginError(message) {
    const node = $("login-error");
    if (message) {
      node.textContent = message;
      node.hidden = false;
    } else {
      node.hidden = true;
      node.textContent = "";
    }
  }

  function showLogin(message) {
    stopTimers();
    $("app-screen").hidden = true;
    $("login-screen").hidden = false;
    $("google-button").innerHTML = "";
    showLoginError(message || "");
    renderLoginButton();
  }

  function enterApp() {
    $("login-screen").hidden = true;
    $("app-screen").hidden = false;
    setText($("whoami-email"), state.email || (state.session && state.session.email) || "");
    showLoginError("");

    const savedTab = sessionStorage.getItem(TAB_KEY);
    setTab(savedTab === "room" || savedTab === "usage" ? savedTab : "desk");

    const savedMode = sessionStorage.getItem(MODE_KEY);
    setMode(savedMode === "meeting" ? "meeting" : "single");

    const savedTurns = Number(sessionStorage.getItem(TURNS_KEY));
    setTurns(TURN_CHOICES.indexOf(savedTurns) !== -1 ? savedTurns : 4);

    startTimers();
    pollDesk();
    syncRoom();
  }

  function handleUnauthorized() {
    clearSession();
    state.desk = [];
    state.feed = [];
    state.usage = null;
    showLogin("세션이 만료됐어요. 다시 로그인해 주세요.");
  }

  function stopTimers() {
    if (state.timers.desk) window.clearInterval(state.timers.desk);
    if (state.timers.room) window.clearInterval(state.timers.room);
    if (state.timers.usage) window.clearInterval(state.timers.usage);
    state.timers.desk = null;
    state.timers.room = null;
    state.timers.usage = null;
  }

  function startTimers() {
    stopTimers();
    state.timers.desk = window.setInterval(pollDesk, DESK_POLL_MS);
    state.timers.room = window.setInterval(syncRoom, ROOM_POLL_MS);
    state.timers.usage = window.setInterval(() => {
      if (state.tab === "usage") loadUsage();
    }, USAGE_POLL_MS);
  }

  function setTab(tab) {
    state.tab = tab;
    try {
      sessionStorage.setItem(TAB_KEY, tab);
    } catch (err) {
      /* 무시 */
    }
    ["desk", "room", "usage"].forEach((name) => {
      const on = name === tab;
      const button = $(`tab-${name}`);
      const panel = $(`panel-${name}`);
      if (button) {
        button.classList.toggle("is-active", on);
        button.setAttribute("aria-selected", String(on));
      }
      if (panel) panel.hidden = !on;
    });
    if (tab === "room") syncRoom();
    if (tab === "usage") loadUsage();
  }

  // ───────────────────────────── 구글 로그인 ─────────────────────────────
  function loadGsiScript() {
    if (window.google && window.google.accounts && window.google.accounts.id) {
      return Promise.resolve();
    }
    if (window.__gsiPromise) return window.__gsiPromise;
    window.__gsiPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.defer = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error("gsi_load_failed"));
      document.head.appendChild(script);
    });
    return window.__gsiPromise;
  }

  async function renderLoginButton() {
    const slot = $("google-button");
    if (!slot) return;
    slot.innerHTML = "";
    if (isPlaceholder(CLIENT_ID, "YOUR_GOOGLE_CLIENT_ID")) {
      showLoginError("config.js에 GOOGLE_CLIENT_ID를 넣어 주세요.");
      return;
    }
    if (isPlaceholder(BASE_URL, "YOUR-RELAY")) {
      showLoginError("config.js에 RELAY_BASE_URL(릴레이 주소)을 넣어 주세요.");
      return;
    }
    try {
      await loadGsiScript();
    } catch (err) {
      showLoginError("구글 로그인 스크립트를 불러오지 못했어요. 네트워크를 확인해 주세요.");
      return;
    }
    try {
      window.google.accounts.id.initialize({
        client_id: CLIENT_ID,
        callback: onGoogleCredential,
        auto_select: false,
        cancel_on_tap_outside: true,
        ux_mode: "popup",
      });
      window.google.accounts.id.renderButton(slot, {
        type: "standard",
        theme: "filled_black",
        size: "large",
        text: "signin_with",
        shape: "pill",
        logo_alignment: "left",
        locale: "ko",
        width: 280,
      });
    } catch (err) {
      showLoginError("구글 로그인 버튼을 만들지 못했어요. 잠시 뒤 다시 열어 주세요.");
    }
  }

  async function onGoogleCredential(response) {
    const credential = response && response.credential;
    if (!credential) {
      showLoginError("구글 로그인 응답이 비어 있어요. 다시 시도해 주세요.");
      return;
    }
    showLoginError("");
    try {
      const data = await api("/api/auth/google", {
        method: "POST",
        body: { credential },
        auth: false,
      });
      saveSession({
        token: data.session_token,
        email: data.email,
        name: data.name || "",
        expires_at: data.expires_at,
      });
      state.email = data.email || "";
      enterApp();
    } catch (err) {
      showLoginError(err.message);
    }
  }

  // ───────────────────────────── 탭 1: 비서실 지시 ─────────────────────────────
  async function sendDesk() {
    const input = $("desk-input");
    const message = input.value.trim();
    if (!message) {
      toast("질문이나 지시를 적어 주세요.");
      input.focus();
      return;
    }
    const target = $("desk-target").value;
    const button = $("desk-send");
    button.disabled = true;
    setText($("desk-status"), "보내는 중…");
    try {
      const data = await api("/api/muse-chat/send", {
        method: "POST",
        body: { message, target, source: "web", meeting_turns: 1 },
      });
      const item = data.item || {};
      state.desk.unshift({
        id: item.id,
        message: message,
        target: target,
        source: item.source || (target === "pickle" ? "pickle" : "web"),
        status: item.status || "pending",
        reply: item.reply || null,
        created_at: item.created_at,
      });
      input.value = "";
      resize(input);
      renderDesk();
      setText($("desk-status"), "답변을 기다리는 중이에요.");
    } catch (err) {
      setText($("desk-status"), err.message);
      toast(err.message);
    } finally {
      button.disabled = false;
    }
  }

  function renderDesk() {
    const list = $("desk-list");
    list.innerHTML = "";
    $("desk-empty").hidden = state.desk.length > 0;

    state.desk.forEach((item) => {
      const li = el("li", "desk-item");
      li.dataset.source = item.source;

      const head = el("div", "q");
      head.append(el("p", null, item.message));
      const waiting = item.status !== "done";
      head.append(el("span", `chip ${waiting ? "waiting" : "done"}`, waiting ? "답변 대기" : "답변 도착"));
      li.append(head);

      if (item.reply) {
        li.append(el("div", "a", item.reply));
        const meta = el("div", "meta");
        meta.append(el("span", null, `${speakerName(item.source)} · ${timeOf(item.replied_at) || timeOf(item.created_at)}`));
        li.append(meta);
      } else {
        li.append(el("div", "a", "답변을 준비하고 있어요…"));
      }
      list.append(li);
    });
  }

  async function pollDesk() {
    if (deskInFlight) return;
    const pending = state.desk.filter((item) => item.status !== "done");
    if (!pending.length) return;
    if (!state.session) return;

    deskInFlight = true;
    try {
      const data = await api("/api/muse-chat/replies", {
        method: "POST",
        body: { ids: pending.map((item) => item.id), only_unacked: true },
      });
      const rows = data.items || [];
      let changed = false;
      rows.forEach((row) => {
        const local = state.desk.find((item) => item.id === row.id);
        if (!local) return;
        local.status = row.status;
        local.reply = row.reply;
        local.replied_at = row.replied_at;
        changed = true;
      });
      if (changed) {
        renderDesk();
        // 화면에 띄우는 즉시 확인(ack) 처리합니다.
        api("/api/muse-chat/ack", {
          method: "POST",
          body: { ids: rows.map((row) => row.id) },
        }).catch(() => {});
        setText($("desk-status"), "답변이 도착했어요.");
      }
    } catch (err) {
      if (err.status !== 401) {
        setText($("desk-status"), "다음 확인 때 다시 시도할게요.");
      }
    } finally {
      deskInFlight = false;
    }
  }

  // ───────────────────────────── 탭 2: 에이전트 채팅방 ─────────────────────────────
  async function syncRoom() {
    if (roomInFlight || !state.session) return;
    roomInFlight = true;
    try {
      const data = await api("/api/agent-chat/feed?limit=100");
      state.feed = data.items || [];
      renderRoom();

      const toAck = state.feed
        .filter((item) => item.status === "done" && !item.acked)
        .map((item) => item.id);
      if (toAck.length) {
        api("/api/muse-chat/ack", { method: "POST", body: { ids: toAck } }).catch(() => {});
      }

      const waiting = state.feed.filter((item) => item.status !== "done").length;
      setText(
        $("room-status"),
        waiting ? "다음 답변을 기다려요" : data.server_time ? `동기화됨 · ${timeOf(data.server_time)}` : "동기화됨"
      );
    } catch (err) {
      if (err.status !== 401) {
        setText($("room-status"), "동기화하지 못했어요. 다음 차례에 다시 시도합니다.");
      }
    } finally {
      roomInFlight = false;
    }
  }

  function turnChip(item) {
    if (!item.meeting_id) return null;
    const index = Number(item.turn_index || 1);
    const max = Number(item.max_turns || 1);
    return el("span", "turn-chip", `회의 ${index}/${max}`);
  }

  function aiRow(item, text, timeIso) {
    const who = speaker(item.source);
    const row = el("div", `bubble-row ${who.key}`);
    row.append(el("div", "avatar", who.avatar));

    const wrap = el("div", "bubble-wrap");
    wrap.append(el("div", "name", speakerName(item.source)));
    wrap.append(el("div", "bubble", text));

    const meta = el("div", "meta");
    const chip = turnChip(item);
    if (chip) meta.append(chip);
    meta.append(el("span", null, timeOf(timeIso || item.replied_at)));
    wrap.append(meta);

    row.append(wrap);
    return row;
  }

  function myRow(item) {
    const row = el("div", "bubble-row me");
    const wrap = el("div", "bubble-wrap");
    wrap.append(el("div", "name", "나"));
    wrap.append(el("div", "bubble", stripMeetingHeader(item.message)));

    const meta = el("div", "meta");
    const chip = turnChip(item);
    if (chip) meta.append(chip);
    meta.append(el("span", null, timeOf(item.created_at)));
    wrap.append(meta);

    row.append(wrap);
    return row;
  }

  function typingRow(item) {
    const who = speaker(item.source);
    const row = el("div", `bubble-row ${who.key}`);
    row.append(el("div", "avatar", who.avatar));
    const wrap = el("div", "bubble-wrap");
    wrap.append(el("div", "name", speakerName(item.source)));
    const bubble = el("div", "bubble typing");
    bubble.append(el("i"), el("i"), el("i"));
    wrap.append(bubble);
    row.append(wrap);
    return row;
  }

  /** 2턴 이후 중계문은 노란 말풍선 대신 가운데 한 줄 배지로 접습니다. */
  function relayBadge(item) {
    const index = Number(item.turn_index || 2);
    const max = Number(item.max_turns || index);
    const done = item.status === "done";
    const label = done
      ? `🤝 회의 ${index}/${max} · ${speakerName(item.source)} 답변`
      : `🤝 회의 ${index}/${max} · ${speakerName(item.source)}에게 전달 중`;
    return el("div", `relay-badge${done ? " done" : ""}`, label);
  }

  function tidyItems(items) {
    const lastReply = new Map();
    items.forEach((item) => {
      if (item.meeting_id && item.reply) lastReply.set(item.meeting_id, item.id);
    });
    return items.filter((item) => {
      if (!item.meeting_id) return true;
      if (Number(item.turn_index) === 1) return true;
      return lastReply.get(item.meeting_id) === item.id;
    });
  }

  function renderRoom() {
    const feed = $("feed");
    feed.innerHTML = "";
    $("room-empty").hidden = state.feed.length > 0;

    if (state.tidy && state.feed.length) {
      feed.append(
        el(
          "div",
          "tidied-note",
          "정리 화면이에요 — 회의는 마지막 답변만 보여 줍니다. 되돌리기로 원래대로 볼 수 있어요."
        )
      );
    }

    const items = state.tidy ? tidyItems(state.feed) : state.feed;
    items.forEach((item) => {
      const isRelayTurn = Boolean(item.meeting_id) && Number(item.turn_index) >= 2;
      if (isRelayTurn) {
        feed.append(relayBadge(item));
        if (item.reply) feed.append(aiRow(item, item.reply));
        return;
      }
      feed.append(myRow(item));
      if (item.reply) {
        feed.append(aiRow(item, item.reply));
      } else {
        feed.append(typingRow(item));
      }
    });

    const last = state.feed[state.feed.length - 1];
    const meetingJustEnded =
      last && last.meeting_id && Number(last.turns_left) === 0 && last.status === "done";
    if (!state.tidy && meetingJustEnded) {
      feed.append(el("div", "meeting-open", "회의가 마지막 턴에서 끝났어요."));
    }
  }

  function updateRoomPlaceholder() {
    const input = $("room-input");
    if (state.mode === "meeting") {
      input.placeholder = "회의 주제나 첫 지시를 적어 주세요…";
    } else {
      const target = $("room-target").value;
      input.placeholder = `${TARGET_LABEL[target] || "뮤즈"}에게 한 마디…`;
    }
  }

  function setMode(mode) {
    state.mode = mode === "meeting" ? "meeting" : "single";
    try {
      sessionStorage.setItem(MODE_KEY, state.mode);
    } catch (err) {
      /* 무시 */
    }
    document.querySelectorAll(".mode").forEach((button) => {
      const on = button.dataset.mode === state.mode;
      button.classList.toggle("is-active", on);
      button.setAttribute("aria-pressed", String(on));
    });
    $("turns-pills").hidden = state.mode !== "meeting";
    $("room-target").hidden = state.mode === "meeting";
    setText(
      $("room-hint"),
      state.mode === "meeting"
        ? "회의를 켜면 피클(루리)이 먼저 말하고 뮤즈가 이어받아요. 정한 턴 수만큼 주고받은 뒤 마지막 턴에서 끝납니다."
        : "한 번 묻고 한 번 답해요. 회의로 바꾸면 뮤즈와 피클이 번갈아 답합니다."
    );
    updateRoomPlaceholder();
  }

  function setTurns(turns) {
    state.turns = TURN_CHOICES.indexOf(turns) !== -1 ? turns : 4;
    try {
      sessionStorage.setItem(TURNS_KEY, String(state.turns));
    } catch (err) {
      /* 무시 */
    }
    document.querySelectorAll(".pill").forEach((button) => {
      button.classList.toggle("is-active", Number(button.dataset.turns) === state.turns);
    });
  }

  async function sendRoom() {
    const input = $("room-input");
    const message = input.value.trim();
    if (!message) {
      toast("메시지를 적어 주세요.");
      input.focus();
      return;
    }
    const button = $("room-send");
    const body = {
      message,
      source: "agent-room",
      meeting_turns: state.mode === "meeting" ? state.turns : 1,
    };
    if (state.mode === "single") body.target = $("room-target").value;

    button.disabled = true;
    setText($("room-status"), "보내는 중…");
    try {
      await api("/api/muse-chat/send", { method: "POST", body });
      input.value = "";
      resize(input);
      setText($("room-status"), "다음 답변을 기다려요");
      await syncRoom();
    } catch (err) {
      setText($("room-status"), err.message);
      toast(err.message);
    } finally {
      button.disabled = false;
    }
  }

  // ───────────────────────────── 탭 3: 사용량 ─────────────────────────────
  async function loadUsage(options) {
    const opts = options || {};
    if (!state.session || (usageInFlight && !opts.force)) return;
    usageInFlight = true;
    const button = $("usage-refresh");
    if (button) button.disabled = true;
    if (opts.force) setText($("usage-status"), "새로 읽는 중…");
    else if (!state.usage) setText($("usage-status"), "사용량을 불러오는 중…");
    try {
      const data = await api("/api/usage");
      state.usage = data;
      state.usageError = "";
      renderUsage();
      setText($("usage-status"), data.server_time ? `불러옴 · ${timeOf(data.server_time)}` : "");
    } catch (err) {
      if (err.status !== 401) {
        state.usageError = err.message;
        setText($("usage-status"), `불러오지 못했어요: ${err.message}`);
        if (!state.usage) renderUsageEmpty(err.message);
      }
    } finally {
      usageInFlight = false;
      if (button) button.disabled = false;
    }
  }

  function renderUsageEmpty(message) {
    const grid = $("usage-grid");
    grid.innerHTML = "";
    const card = el("article", "ai-card is-empty");
    card.append(el("h3", null, "사용량을 불러오지 못했어요"));
    card.append(el("p", "ai-note", message || "잠시 뒤 새로고침을 눌러 주세요."));
    grid.append(card);
  }

  /** 수집기가 보낸 안내문의 백틱(`)은 화면에서 글자로 보이지 않게 지웁니다. */
  function plainNote(text) {
    return String(text || "").replace(/`/g, "");
  }

  function limitRow(limit) {
    const used = Math.max(0, Math.min(100, Number(limit.used_percent)));
    const level = levelOf(used);
    const row = el("div", "limit");

    const top = el("div", "limit-top");
    top.append(el("span", "limit-label", limit.label || "한도"));
    top.append(el("span", `limit-value ${level}`.trim(), pct(used)));
    row.append(top);

    const bar = el("div", "bar");
    const fill = el("i", level || null);
    fill.style.width = `${used}%`;
    bar.append(fill);
    row.append(bar);

    const bits = [];
    if (typeof limit.remaining_percent === "number") {
      bits.push(`남은 ${Math.round(limit.remaining_percent)}%`);
    }
    if (limit.reset_at) bits.push(`${clockOf(limit.reset_at)} 초기화`);
    else if (limit.detail) bits.push(limit.detail);
    if (bits.length) row.append(el("p", "limit-reset", bits.join(" · ")));
    return row;
  }

  function usageCard(card) {
    const meta = AI_CARDS[card.agent] || { name: card.label || card.agent, avatar: "•" };
    const status = card.status || "unknown";
    const node = el("article", "ai-card");
    node.dataset.agent = card.agent;
    node.dataset.status = status;
    if (status === "no_data") node.classList.add("is-empty");

    const head = el("div", "ai-card-head");
    head.append(el("span", "ai-mark", meta.avatar));
    const title = el("div", "ai-title");
    title.append(el("h3", null, meta.name));
    const sub = [card.plan, card.model].filter(Boolean).join(" · ");
    title.append(
      el("p", "ai-sub", sub || (status === "no_data" ? "아직 보고 없음" : "요금제 미확인"))
    );
    head.append(title);
    head.append(el("span", `badge ${status}`, USAGE_STATUS[status] || status));
    node.append(head);

    const limits = (card.limits || []).filter(
      (limit) => typeof limit.used_percent === "number" && Number.isFinite(limit.used_percent)
    );
    if (limits.length) {
      const wrap = el("div", "ai-limits");
      limits.forEach((limit) => wrap.append(limitRow(limit)));
      node.append(wrap);
    }

    if (card.note) node.append(el("p", "ai-note", plainNote(card.note)));
    if (status === "no_data") {
      node.append(
        el("p", "ai-note", USAGE_EMPTY_HINT[card.agent] || "PC 수집기가 아직 이 AI를 보고하지 않았습니다.")
      );
    }

    const jobs = card.jobs || {};
    const foot = el("div", "ai-foot");
    const jobBox = el("span", null);
    jobBox.append(document.createTextNode("릴레이 오늘 "));
    jobBox.append(el("b", null, String(jobs.today == null ? 0 : jobs.today)));
    jobBox.append(document.createTextNode("건 · 7일 "));
    jobBox.append(el("b", null, String(jobs.week == null ? 0 : jobs.week)));
    jobBox.append(document.createTextNode("건"));
    foot.append(jobBox);
    foot.append(
      el("span", null, card.reported_at ? `동기화 ${ageText(card.age_seconds)}` : "동기화 전")
    );
    node.append(foot);
    return node;
  }

  function renderUsage() {
    const data = state.usage;
    if (!data) return;
    const summary = data.summary || {};
    const total = summary.total_ais == null ? 5 : summary.total_ais;
    setText($("stat-active"), `${summary.active_ais == null ? 0 : summary.active_ais} / ${total}`);
    setText($("stat-jobs"), String(summary.jobs_today == null ? 0 : summary.jobs_today));
    setText(
      $("stat-sync"),
      summary.last_sync ? ageText(summary.last_sync_age_seconds) : "–"
    );

    const grid = $("usage-grid");
    grid.innerHTML = "";
    (data.agents || []).forEach((card) => grid.append(usageCard(card)));

    const parts = [];
    const missing = summary.missing_tools || [];
    if (missing.length) {
      parts.push(
        `아직 PC에서 값이 안 온 곳: ${missing
          .map((agent) => (AI_CARDS[agent] || { name: agent }).name)
          .join(", ")}`
      );
    }
    const login = summary.needs_login || [];
    if (login.length) {
      parts.push(
        `로그인이 필요한 곳: ${login
          .map((agent) => (AI_CARDS[agent] || { name: agent }).name)
          .join(", ")}`
      );
    }
    const storeLimit = summary.store_limit || 0;
    if (storeLimit) parts.push(`작업 수는 비서실에 남아 있는 최근 ${storeLimit}건 안에서 셉니다.`);
    setText(
      $("usage-note"),
      parts.join(" · ") ||
        "값은 PC 수집기가 실제로 읽은 것만 나옵니다. 숫자가 없는 카드는 그 도구가 알려주지 않았거나 아직 보고 전입니다."
    );
  }

  // ───────────────────────────── 입력창 ─────────────────────────────
  function resize(textarea) {
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 132)}px`;
  }

  // ───────────────────────────── 이벤트 ─────────────────────────────
  function wireEvents() {
    document.querySelectorAll(".tab").forEach((button) => {
      button.addEventListener("click", () => setTab(button.dataset.tab));
    });

    $("logout").addEventListener("click", () => {
      clearSession();
      state.desk = [];
      state.feed = [];
      state.usage = null;
      showLogin("");
    });

    $("usage-refresh").addEventListener("click", () => loadUsage({ force: true }));

    $("desk-send").addEventListener("click", sendDesk);
    $("desk-input").addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        sendDesk();
      }
    });

    $("room-send").addEventListener("click", sendRoom);
    $("room-input").addEventListener("input", (event) => resize(event.target));
    $("room-input").addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        sendRoom();
      }
    });
    $("room-target").addEventListener("change", updateRoomPlaceholder);

    document.querySelectorAll(".mode").forEach((button) => {
      button.addEventListener("click", () => setMode(button.dataset.mode));
    });
    document.querySelectorAll(".pill").forEach((button) => {
      button.addEventListener("click", () => setTurns(Number(button.dataset.turns)));
    });

    // '정리 · 되돌리기'는 화면에서만 동작합니다(서버 요청 없음).
    $("room-tidy").addEventListener("click", () => {
      state.tidy = true;
      $("room-tidy").hidden = true;
      $("room-undo").hidden = false;
      renderRoom();
    });
    $("room-undo").addEventListener("click", () => {
      state.tidy = false;
      $("room-undo").hidden = true;
      $("room-tidy").hidden = false;
      renderRoom();
    });

    document.addEventListener("visibilitychange", () => {
      if (document.hidden || !state.session) return;
      if (state.tab === "room") syncRoom();
      else if (state.tab === "usage") loadUsage();
      else pollDesk();
    });
  }

  // ───────────────────────────── 시작 ─────────────────────────────
  async function boot() {
    wireEvents();
    setMode(state.mode);
    setTurns(state.turns);

    const session = readSession();
    if (!session) {
      showLogin("");
      return;
    }
    state.session = session;
    state.email = session.email || "";

    try {
      const me = await api("/api/auth/me");
      state.email = me.email || session.email || "";
      enterApp();
    } catch (err) {
      if (err.status === 401) return; // handleUnauthorized가 로그인 화면을 띄웁니다.
      // 네트워크 문제라면 화면은 열어 두고 다음 폴링에서 다시 시도합니다.
      enterApp();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
