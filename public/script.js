(() => {
  "use strict";

  const STORAGE_SESSIONS_KEY = "pdf_chatbot_sessions_v1";
  const STORAGE_THEME_KEY = "pdf_chatbot_theme_v1";
  const MAX_STORED_SESSIONS = 25;

  // DOM References
  const appShell = document.getElementById("app-shell");
  const sidebarBackdrop = document.getElementById("sidebar-backdrop");
  const sidebarToggleBtn = document.getElementById("sidebar-toggle-btn");
  const sidebarCloseBtn = document.getElementById("sidebar-close-btn");
  const newChatBtn = document.getElementById("new-chat-btn");
  const topbarNewChatBtn = document.getElementById("topbar-new-chat-btn");
  const clearHistoryBtn = document.getElementById("clear-history-btn");
  const sessionListEl = document.getElementById("session-list");
  const sessionIdDisplay = document.getElementById("session-id-display");

  const chatTitleEl = document.getElementById("chat-title");
  const statusPill = document.getElementById("status-pill");
  const statusLabel = document.getElementById("status-label");
  const themeToggleBtn = document.getElementById("theme-toggle-btn");

  const chatViewport = document.getElementById("chat-viewport");
  const welcomeState = document.getElementById("welcome-state");
  const starterGrid = document.getElementById("starter-grid");
  const messagesList = document.getElementById("messages-list");
  const scrollBottomBtn = document.getElementById("scroll-bottom-btn");

  const inlineAlert = document.getElementById("inline-alert");
  const inlineAlertText = document.getElementById("inline-alert-text");
  const inlineAlertClose = document.getElementById("inline-alert-close");

  const chatForm = document.getElementById("chat-form");
  const messageInput = document.getElementById("message-input");
  const sendBtn = document.getElementById("send-btn");

  // Application State
  let sessions = loadSessions();
  let activeSession = createEmptySession();
  let isLoading = false;
  let activeController = null;

  // ------------------------------------------------------------------------
  // Utilities
  // ------------------------------------------------------------------------
  function generateId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    const bytes = new Uint8Array(16);
    if (window.crypto && typeof window.crypto.getRandomValues === "function") {
      window.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i += 1) {
        bytes[i] = Math.floor(Math.random() * 256);
      }
    }
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }

  function createEmptySession() {
    return {
      id: generateId(),
      title: "New Conversation",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messages: []
    };
  }

  function loadSessions() {
    try {
      const raw = localStorage.getItem(STORAGE_SESSIONS_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (item) =>
          item &&
          typeof item.id === "string" &&
          Array.isArray(item.messages) &&
          item.messages.length > 0
      );
    } catch {
      return [];
    }
  }

  function persistSessions() {
    try {
      const toSave = sessions
        .filter((s) => s.messages.length > 0)
        .slice(0, MAX_STORED_SESSIONS);
      localStorage.setItem(STORAGE_SESSIONS_KEY, JSON.stringify(toSave));
    } catch {
      // Ignore storage quota errors cleanly
    }
  }

  function formatTime(ts) {
    try {
      return new Intl.DateTimeFormat(undefined, {
        hour: "numeric",
        minute: "2-digit"
      }).format(new Date(ts));
    } catch {
      return "";
    }
  }

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatInlineMarkdown(escapedText) {
    return escapedText
      .split(/(`[^`]+`)/g)
      .map((part) => {
        if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
          return `<code>${part.slice(1, -1)}</code>`;
        }
        return part
          .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
          .replace(/\*([^\s*](?:[^*\n]*[^\s*])?)\*/g, "<em>$1</em>");
      })
      .join("");
  }

  /**
   * Safely converts lightweight Markdown-style bot output (headings, bullet lists,
   * numbered lists, bold, italic, inline code) into sanitized HTML.
   */
  function renderRichText(rawText) {
    const escaped = escapeHtml(rawText || "");
    const lines = escaped.split(/\r?\n/);
    const htmlParts = [];
    let listType = null;
    let paragraphLines = [];

    function flushParagraph() {
      if (paragraphLines.length === 0) return;
      htmlParts.push(`<p>${paragraphLines.map(formatInlineMarkdown).join("<br>")}</p>`);
      paragraphLines = [];
    }

    function closeList() {
      if (!listType) return;
      htmlParts.push(`</${listType}>`);
      listType = null;
    }

    for (const rawLine of lines) {
      const trimmed = rawLine.trim();

      if (!trimmed) {
        flushParagraph();
        closeList();
        continue;
      }

      const headingMatch = trimmed.match(/^#{1,4}\s+(.+)$/);
      if (headingMatch) {
        flushParagraph();
        closeList();
        htmlParts.push(`<h4 class="msg-heading">${formatInlineMarkdown(headingMatch[1])}</h4>`);
        continue;
      }

      const isSubitem = /^\s{2,}/.test(rawLine);
      const itemClass = isSubitem ? ' class="is-subitem"' : "";

      const bulletMatch = trimmed.match(/^[-*•]\s+(.+)$/);
      if (bulletMatch) {
        flushParagraph();
        if (listType !== "ul") {
          closeList();
          listType = "ul";
          htmlParts.push("<ul>");
        }
        htmlParts.push(`<li${itemClass}>${formatInlineMarkdown(bulletMatch[1])}</li>`);
        continue;
      }

      const orderedMatch = trimmed.match(/^\d+[.)]\s+(.+)$/);
      if (orderedMatch) {
        flushParagraph();
        if (listType !== "ol") {
          closeList();
          listType = "ol";
          htmlParts.push("<ol>");
        }
        htmlParts.push(`<li${itemClass}>${formatInlineMarkdown(orderedMatch[1])}</li>`);
        continue;
      }

      closeList();
      paragraphLines.push(trimmed);
    }

    flushParagraph();
    closeList();

    return htmlParts.join("") || "<p></p>";
  }

  // ------------------------------------------------------------------------
  // Theme & Layout Controls
  // ------------------------------------------------------------------------
  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    const isDark = theme === "dark";
    themeToggleBtn.setAttribute("aria-pressed", String(isDark));
    themeToggleBtn.setAttribute(
      "aria-label",
      isDark ? "Switch to light mode" : "Switch to dark mode"
    );
    try {
      localStorage.setItem(STORAGE_THEME_KEY, theme);
    } catch {
      // Ignore storage failures
    }
  }

  function initTheme() {
    let saved = null;
    try {
      saved = localStorage.getItem(STORAGE_THEME_KEY);
    } catch {
      saved = null;
    }
    if (saved === "light" || saved === "dark") {
      applyTheme(saved);
      return;
    }
    const prefersDark =
      window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    applyTheme(prefersDark ? "dark" : "light");
  }

  function isMobileViewport() {
    return window.matchMedia("(max-width: 860px)").matches;
  }

  function closeMobileSidebar() {
    appShell.classList.remove("sidebar-open");
    if (isMobileViewport()) {
      sidebarToggleBtn.setAttribute("aria-expanded", "false");
    }
  }

  function toggleSidebar() {
    if (isMobileViewport()) {
      const opening = !appShell.classList.contains("sidebar-open");
      appShell.classList.toggle("sidebar-open", opening);
      sidebarToggleBtn.setAttribute("aria-expanded", String(opening));
    } else {
      const collapsing = !appShell.classList.contains("sidebar-collapsed");
      appShell.classList.toggle("sidebar-collapsed", collapsing);
      sidebarToggleBtn.setAttribute("aria-expanded", String(!collapsing));
    }
  }

  // ------------------------------------------------------------------------
  // UI State Helpers
  // ------------------------------------------------------------------------
  function setStatus(state, label) {
    statusPill.dataset.state = state;
    statusLabel.textContent = label;
  }

  function showInlineAlert(message) {
    inlineAlertText.textContent = message;
    inlineAlert.hidden = false;
  }

  function hideInlineAlert() {
    inlineAlert.hidden = true;
    inlineAlertText.textContent = "";
  }

  function updateComposerState() {
    const hasText = messageInput.value.trim().length > 0;
    sendBtn.disabled = isLoading || !hasText;
    sendBtn.classList.toggle("is-loading", isLoading);
  }

  function autoResizeInput() {
    messageInput.style.height = "auto";
    const nextHeight = Math.min(messageInput.scrollHeight, 160);
    messageInput.style.height = `${nextHeight}px`;
  }

  function scrollToBottom(smooth = true) {
    chatViewport.scrollTo({
      top: chatViewport.scrollHeight,
      behavior: smooth ? "smooth" : "auto"
    });
  }

  function updateScrollButtonVisibility() {
    const distanceFromBottom =
      chatViewport.scrollHeight - chatViewport.scrollTop - chatViewport.clientHeight;
    const hasMessages = activeSession.messages.length > 0;
    scrollBottomBtn.hidden = !hasMessages || distanceFromBottom < 120;
  }

  // ------------------------------------------------------------------------
  // Session Management & Rendering
  // ------------------------------------------------------------------------
  function saveCurrentSessionIfNonEmpty() {
    if (activeSession.messages.length === 0) return;
    const existingIdx = sessions.findIndex((s) => s.id === activeSession.id);
    if (existingIdx >= 0) {
      sessions[existingIdx] = activeSession;
    } else {
      sessions.unshift(activeSession);
    }
    sessions.sort((a, b) => b.updatedAt - a.updatedAt);
    persistSessions();
  }

  function renderSidebarSessions() {
    sessionListEl.innerHTML = "";

    const hasSaved = sessions.length > 0;
    clearHistoryBtn.hidden = !hasSaved;

    if (!hasSaved) {
      const empty = document.createElement("div");
      empty.className = "session-empty";
      empty.textContent = "Your past conversations will appear here.";
      sessionListEl.appendChild(empty);
      return;
    }

    for (const session of sessions) {
      const item = document.createElement("div");
      item.className = "session-item";
      if (session.id === activeSession.id) {
        item.classList.add("is-active");
      }

      const selectBtn = document.createElement("button");
      selectBtn.type = "button";
      selectBtn.className = "session-select-btn";
      selectBtn.innerHTML = `
        <svg class="session-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
        </svg>
        <span class="session-info">
          <span class="session-name"></span>
          <span class="session-count"></span>
        </span>
      `;
      selectBtn.querySelector(".session-name").textContent = session.title;
      const msgCount = session.messages.length;
      selectBtn.querySelector(".session-count").textContent =
        `${msgCount} ${msgCount === 1 ? "message" : "messages"}`;
      selectBtn.addEventListener("click", () => switchToSession(session.id));

      const deleteBtn = document.createElement("button");
      deleteBtn.type = "button";
      deleteBtn.className = "session-delete-btn";
      deleteBtn.setAttribute("aria-label", `Delete conversation ${session.title}`);
      deleteBtn.innerHTML = `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <polyline points="3 6 5 6 21 6"/>
          <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
          <path d="M10 11v6"/>
          <path d="M14 11v6"/>
        </svg>
      `;
      deleteBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        deleteSession(session.id);
      });

      item.appendChild(selectBtn);
      item.appendChild(deleteBtn);
      sessionListEl.appendChild(item);
    }
  }

  function createBotAvatar() {
    const avatar = document.createElement("div");
    avatar.className = "message-avatar";
    avatar.setAttribute("aria-hidden", "true");
    avatar.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 3l1.912 5.813a2 2 0 0 0 1.275 1.275L21 12l-5.813 1.912a2 2 0 0 0-1.275 1.275L12 21l-1.912-5.813a2 2 0 0 0-1.275-1.275L3 12l5.813-1.912a2 2 0 0 0 1.275-1.275L12 3z"/>
      </svg>
    `;
    return avatar;
  }

  async function copyMessageText(text, button) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const helper = document.createElement("textarea");
        helper.value = text;
        helper.setAttribute("readonly", "");
        helper.style.position = "fixed";
        helper.style.opacity = "0";
        document.body.appendChild(helper);
        helper.select();
        document.execCommand("copy");
        document.body.removeChild(helper);
      }
      button.classList.add("is-copied");
      const label = button.querySelector(".copy-label");
      if (label) label.textContent = "Copied";
      window.setTimeout(() => {
        button.classList.remove("is-copied");
        if (label) label.textContent = "Copy";
      }, 1600);
    } catch {
      showInlineAlert("Unable to copy text to clipboard.");
    }
  }

  function buildMessageElement(msg) {
    const row = document.createElement("div");
    row.className = `message-row ${msg.role === "user" ? "is-user" : "is-bot"}`;
    if (msg.isError) row.classList.add("is-error");

    if (msg.role !== "user") {
      row.appendChild(createBotAvatar());
    }

    const wrap = document.createElement("div");
    wrap.className = "message-content-wrap";

    const bubble = document.createElement("div");
    bubble.className = "message-bubble";
    if (msg.role === "user") {
      bubble.textContent = msg.content;
    } else {
      bubble.classList.add("rich-body");
      bubble.innerHTML = renderRichText(msg.content);
    }
    wrap.appendChild(bubble);

    const footer = document.createElement("div");
    footer.className = "message-footer";

    const time = document.createElement("span");
    time.className = "message-time";
    time.textContent = formatTime(msg.timestamp);
    footer.appendChild(time);

    if (msg.role !== "user" && !msg.isError && msg.content) {
      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "msg-action-btn";
      copyBtn.innerHTML = `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="9" y="9" width="13" height="13" rx="2" ry="2"/>
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
        </svg>
        <span class="copy-label">Copy</span>
      `;
      copyBtn.addEventListener("click", () => copyMessageText(msg.content, copyBtn));
      footer.appendChild(copyBtn);
    }

    if (msg.isError && msg.failedPrompt) {
      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "msg-action-btn retry-btn";
      retryBtn.textContent = "Retry";
      retryBtn.addEventListener("click", () => retryMessage(msg.id, msg.failedPrompt));
      footer.appendChild(retryBtn);
    }

    wrap.appendChild(footer);
    row.appendChild(wrap);
    return row;
  }

  function buildThinkingElement() {
    const row = document.createElement("div");
    row.className = "message-row is-bot";
    row.appendChild(createBotAvatar());

    const wrap = document.createElement("div");
    wrap.className = "message-content-wrap";

    const bubble = document.createElement("div");
    bubble.className = "message-bubble thinking-bubble";
    bubble.innerHTML = `
      <span class="thinking-dots" aria-hidden="true">
        <span></span><span></span><span></span>
      </span>
      <span>Searching document &amp; generating answer...</span>
    `;

    wrap.appendChild(bubble);
    row.appendChild(wrap);
    return row;
  }

  function renderActiveConversation() {
    chatTitleEl.textContent = activeSession.title;
    sessionIdDisplay.textContent = activeSession.id.slice(0, 8);

    const hasMessages = activeSession.messages.length > 0;
    welcomeState.hidden = hasMessages;
    messagesList.innerHTML = "";

    for (const msg of activeSession.messages) {
      messagesList.appendChild(buildMessageElement(msg));
    }

    renderSidebarSessions();
    updateScrollButtonVisibility();
  }

  function cancelInFlightRequest() {
    if (activeController) {
      activeController.abort();
      activeController = null;
    }
    isLoading = false;
    updateComposerState();
    setStatus("ready", "Ready");
  }

  function startNewChat() {
    cancelInFlightRequest();
    hideInlineAlert();
    activeSession = createEmptySession();
    renderActiveConversation();
    closeMobileSidebar();
    messageInput.focus();
  }

  function switchToSession(sessionId) {
    if (sessionId === activeSession.id) {
      closeMobileSidebar();
      return;
    }
    const target = sessions.find((s) => s.id === sessionId);
    if (!target) return;

    cancelInFlightRequest();
    hideInlineAlert();
    activeSession = target;
    renderActiveConversation();
    scrollToBottom(false);
    closeMobileSidebar();
    messageInput.focus();
  }

  function deleteSession(sessionId) {
    sessions = sessions.filter((s) => s.id !== sessionId);
    persistSessions();

    if (activeSession.id === sessionId) {
      cancelInFlightRequest();
      activeSession = createEmptySession();
      renderActiveConversation();
    } else {
      renderSidebarSessions();
    }
  }

  function clearAllSessions() {
    cancelInFlightRequest();
    sessions = [];
    persistSessions();
    activeSession = createEmptySession();
    renderActiveConversation();
    messageInput.focus();
  }

  // ------------------------------------------------------------------------
  // Messaging & Backend Integration (/chat)
  // ------------------------------------------------------------------------
  async function requestAnswer(promptText, targetSession, thinkingRow) {
    isLoading = true;
    activeController = new AbortController();
    updateComposerState();
    setStatus("loading", "Thinking...");

    try {
      const response = await fetch("/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: promptText,
          session_id: targetSession.id
        }),
        signal: activeController.signal
      });

      if (!response.ok) {
        let detail = "";
        try {
          const errBody = await response.json();
          if (errBody && errBody.detail) {
            detail = typeof errBody.detail === "string"
              ? errBody.detail
              : JSON.stringify(errBody.detail);
          }
        } catch {
          detail = "";
        }
        throw new Error(
          detail ? `Server error (${response.status}): ${detail}` : `Server error (${response.status})`
        );
      }

      const data = await response.json();
      if (!data || typeof data.answer !== "string") {
        throw new Error("Unexpected response format from server.");
      }

      const botMsg = {
        id: generateId(),
        role: "assistant",
        content: data.answer,
        timestamp: Date.now(),
        isError: false
      };

      targetSession.messages.push(botMsg);
      targetSession.updatedAt = Date.now();
      saveCurrentSessionIfNonEmpty();

      if (activeSession.id === targetSession.id) {
        if (thinkingRow.parentNode) {
          thinkingRow.replaceWith(buildMessageElement(botMsg));
        }
        renderSidebarSessions();
        setStatus("ready", "Ready");
        scrollToBottom(true);
      }
    } catch (error) {
      if (error && error.name === "AbortError") {
        if (thinkingRow.parentNode) thinkingRow.remove();
        return;
      }

      const errorText =
        error && error.message
          ? `Unable to reach the assistant: ${error.message}`
          : "Something went wrong while fetching a response.";

      const errMsg = {
        id: generateId(),
        role: "assistant",
        content: errorText,
        timestamp: Date.now(),
        isError: true,
        failedPrompt: promptText
      };

      targetSession.messages.push(errMsg);
      targetSession.updatedAt = Date.now();
      saveCurrentSessionIfNonEmpty();

      if (activeSession.id === targetSession.id) {
        if (thinkingRow.parentNode) {
          thinkingRow.replaceWith(buildMessageElement(errMsg));
        }
        renderSidebarSessions();
        setStatus("error", "Error");
        scrollToBottom(true);
      }
    } finally {
      activeController = null;
      isLoading = false;
      updateComposerState();
      updateScrollButtonVisibility();
      messageInput.focus();
    }
  }

  async function sendMessage(rawText) {
    const promptText = rawText.trim();
    if (!promptText || isLoading) return;

    hideInlineAlert();

    const targetSession = activeSession;
    if (targetSession.messages.length === 0) {
      targetSession.title =
        promptText.length > 46 ? `${promptText.slice(0, 46)}...` : promptText;
      chatTitleEl.textContent = targetSession.title;
    }

    const userMsg = {
      id: generateId(),
      role: "user",
      content: promptText,
      timestamp: Date.now(),
      isError: false
    };

    targetSession.messages.push(userMsg);
    targetSession.updatedAt = Date.now();
    saveCurrentSessionIfNonEmpty();

    welcomeState.hidden = true;
    messagesList.appendChild(buildMessageElement(userMsg));

    const thinkingRow = buildThinkingElement();
    messagesList.appendChild(thinkingRow);

    renderSidebarSessions();
    scrollToBottom(true);

    messageInput.value = "";
    autoResizeInput();
    updateComposerState();

    await requestAnswer(promptText, targetSession, thinkingRow);
  }

  async function retryMessage(errorMsgId, promptText) {
    if (isLoading) return;

    activeSession.messages = activeSession.messages.filter((m) => m.id !== errorMsgId);
    saveCurrentSessionIfNonEmpty();
    renderActiveConversation();

    const thinkingRow = buildThinkingElement();
    messagesList.appendChild(thinkingRow);
    scrollToBottom(true);

    await requestAnswer(promptText, activeSession, thinkingRow);
  }

  // ------------------------------------------------------------------------
  // Event Listeners
  // ------------------------------------------------------------------------
  themeToggleBtn.addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme") || "light";
    applyTheme(current === "dark" ? "light" : "dark");
  });

  sidebarToggleBtn.addEventListener("click", toggleSidebar);
  sidebarCloseBtn.addEventListener("click", closeMobileSidebar);
  sidebarBackdrop.addEventListener("click", closeMobileSidebar);

  newChatBtn.addEventListener("click", startNewChat);
  topbarNewChatBtn.addEventListener("click", startNewChat);
  clearHistoryBtn.addEventListener("click", clearAllSessions);

  inlineAlertClose.addEventListener("click", hideInlineAlert);

  starterGrid.addEventListener("click", (e) => {
    const card = e.target.closest(".starter-card");
    if (!card || isLoading) return;
    const prompt = card.getAttribute("data-prompt");
    if (prompt) {
      sendMessage(prompt);
    }
  });

  chatForm.addEventListener("submit", (e) => {
    e.preventDefault();
    sendMessage(messageInput.value);
  });

  messageInput.addEventListener("input", () => {
    autoResizeInput();
    updateComposerState();
    if (statusPill.dataset.state === "error") {
      setStatus("ready", "Ready");
    }
  });

  messageInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      if (!sendBtn.disabled) {
        sendMessage(messageInput.value);
      }
    }
  });

  chatViewport.addEventListener("scroll", updateScrollButtonVisibility, { passive: true });
  scrollBottomBtn.addEventListener("click", () => scrollToBottom(true));

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && appShell.classList.contains("sidebar-open")) {
      closeMobileSidebar();
    }
  });

  window.addEventListener("resize", () => {
    if (!isMobileViewport()) {
      appShell.classList.remove("sidebar-open");
      const isCollapsed = appShell.classList.contains("sidebar-collapsed");
      sidebarToggleBtn.setAttribute("aria-expanded", String(!isCollapsed));
    } else {
      sidebarToggleBtn.setAttribute(
        "aria-expanded",
        String(appShell.classList.contains("sidebar-open"))
      );
    }
  });

  // Initialize
  initTheme();
  renderActiveConversation();
  updateComposerState();
  messageInput.focus();
})();
