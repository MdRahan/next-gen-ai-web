/* ==========================================
   NEXT GEN AI — NATIVE CYBER HUD CLIENT
   Zero-framework SSE client + localStorage archive
   ========================================== */
(() => {
  "use strict";

  const STORAGE_KEY = "next_gen_ai_chat_v1";
  const PREFS_KEY = "next_gen_ai_prefs_v1";
  const IDB_NAME = "NextGenAI_DB";
  const IDB_META_KEY = "__meta__";
  const MAX_SAVED_CHATS_IDB = 100;
  const MAX_MESSAGES_IDB = 200;
  const MAX_SAVED_CHATS_LS = 20;
  const MAX_MESSAGES_LS = 40;
  const MAX_STORAGE_BYTES = 3_600_000;
  const MAX_TEXT_CHARS = 240_000;
  const MAX_SINGLE_FILE_BYTES = 3 * 1024 * 1024;
  const MAX_TOTAL_BINARY_BYTES = 3.1 * 1024 * 1024; // Leaves room for base64 + JSON overhead under Vercel's 4.5 MB cap

  const THINKING_LEVELS = ["Low", "Medium", "High"];
  const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "webp", "heic", "heif"]);
  const DOC_EXTS = new Set(["pdf", "doc", "docx", "dotx", "ppt", "pptx", "xls", "xlsx", "odt", "odp", "ods"]);
  const TEXT_EXTS = new Set(["txt", "md", "csv", "json", "py", "js", "ts", "html", "css", "xml", "log"]);

  // ==========================================
  // 1. DOM REFERENCES
  // ==========================================
  const $ = (id) => document.getElementById(id);
  const el = {
    sidebar: $("sidebar"),
    backdrop: $("sidebar-backdrop"),
    sidebarClose: $("sidebar-close-btn"),
    mobileMenu: $("mobile-menu-btn"),
    mobileNewChat: $("mobile-newchat-btn"),
    statusPill: $("hud-status-pill"),
    btnFlash: $("btn-tier-flash"),
    btnFlagship: $("btn-tier-flagship"),
    slider: $("thinking-slider"),
    scaleItems: Array.from(document.querySelectorAll(".hud-slider-scale .scale-item")),
    toggleSmartReview: $("toggle-smart-review"),
    toggleWeb: $("toggle-web-access"),
    toggleAgentic: $("toggle-agentic-search"),
    toggleImageGen: $("toggle-image-gen"),
    toggleCodeExec: $("toggle-code-exec"),
    codeWarning: $("code-sandbox-warning"),
    btnNewChat: $("btn-new-chat"),
    archiveCount: $("archive-count"),
    archiveList: $("archive-list"),
    btnExport: $("btn-export-chat"),
    inputImport: $("input-import-chat"),
    inputCustomKey: $("input-custom-key"),
    scrollArea: $("chat-scroll-area"),
    starterGrid: $("starter-grid"),
    starterCards: Array.from(document.querySelectorAll(".starter-card")),
    chatMessages: $("chat-messages"),
    urlForm: $("direct-url-form"),
    urlInput: $("direct-url-input"),
    urlWarning: $("url-warning"),
    attChips: $("attachment-chips"),
    chatForm: $("chat-form"),
    fileInput: $("file-input"),
    btnAttach: $("btn-attach"),
    chatInput: $("chat-input"),
    btnSend: $("btn-send"),
    btnStop: $("btn-stop"),
  };

  // ==========================================
  // 2. APPLICATION STATE
  // ==========================================
  const state = {
    chats: [],
    activeChatId: "",
    messages: [],
    memorySummary: "",
    summarizedUpto: 0,
    tier: "flash",
    thinkingIdx: 0,
    customApiKey: "",
    clientId: "",
    pendingAttachments: [],
    streaming: false,
    abortController: null,
    serverHealth: { online: false, full_stack: false, code_sandbox_available: true, image_gen_available: true },
  };

  function makeId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID().replace(/-/g, "").slice(0, 12);
    return Math.random().toString(36).slice(2, 14);
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function showToast(msg, durationMs = 4200) {
    el.urlWarning.textContent = msg;
    el.urlWarning.classList.remove("hidden");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.urlWarning.classList.add("hidden"), durationMs);
  }

  // ==========================================
  // 3. UNIVERSAL PERSISTENCE (IndexedDB via localForage + localStorage/RAM fallback)
  // ==========================================
  let storageMode = "localStorage"; // "idb" | "localStorage" | "memory"
  let chatStore = null;
  let mediaStore = null;
  let persistQueue = Promise.resolve();
  let switchingChat = false;
  const activeObjectUrls = new Set();

  function trackObjectUrl(url) {
    if (url) activeObjectUrls.add(url);
    return url;
  }

  function revokeActiveObjectUrls() {
    for (const url of activeObjectUrls) {
      try { URL.revokeObjectURL(url); } catch (_) {}
    }
    activeObjectUrls.clear();
  }

  function b64ToBlob(b64, mime = "image/jpeg") {
    const binStr = atob(b64);
    const len = binStr.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = binStr.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  }

  function dataUrlToBlob(dataUrl) {
    const parts = String(dataUrl || "").split(",");
    if (parts.length < 2) return null;
    const mimeMatch = parts[0].match(/data:([^;]+);base64/i);
    const mime = mimeMatch ? mimeMatch[1] : "image/jpeg";
    try {
      return b64ToBlob(parts[1], mime);
    } catch (_) {
      return null;
    }
  }

  function blobToB64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Blob read error"));
      reader.onload = () => resolve(String(reader.result || "").split(",")[1] || "");
      reader.readAsDataURL(blob);
    });
  }

  function loadPrefs() {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (typeof parsed.customApiKey === "string") state.customApiKey = parsed.customApiKey;
        if (typeof parsed.clientId === "string" && parsed.clientId) state.clientId = parsed.clientId;
      }
    } catch (_) {}
    if (!state.clientId) {
      state.clientId = "web_" + makeId() + makeId();
      savePrefs();
    }
    el.inputCustomKey.value = state.customApiKey;
  }

  function savePrefs() {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({
        customApiKey: state.customApiKey,
        clientId: state.clientId,
      }));
    } catch (_) {}
  }

  function serializeMessageForStorage(msg, forIdb = false) {
    const out = {
      role: msg.role,
      content: String(msg.content || "").slice(0, forIdb ? 500000 : 250000),
    };
    for (const k of ["badge", "fallback_note", "qa_note", "thinking_report"]) {
      if (typeof msg[k] === "string" && msg[k]) out[k] = msg[k].slice(0, 1600);
    }
    if (typeof msg.truncated === "boolean") out.truncated = msg.truncated;

    const names = Array.isArray(msg.attachment_names)
      ? msg.attachment_names
      : (Array.isArray(msg.attachments) ? msg.attachments.map((a) => a.name || "file") : null);
    if (names && names.length) out.attachment_names = names.slice(0, 20).map((n) => String(n).slice(0, 200));

    if (Array.isArray(msg.attachments)) {
      let budget = forIdb ? 1_000_000 : 480_000;
      const savedAtts = [];
      for (const a of msg.attachments) {
        if (!a) continue;
        if (a.kind === "text_file" && typeof a.text === "string" && budget > 0) {
          const kept = a.text.slice(0, Math.min(MAX_TEXT_CHARS, budget));
          budget -= kept.length;
          savedAtts.push({ kind: "text_file", name: String(a.name || "file").slice(0, 200), text: kept });
        } else if (forIdb && a.kind === "image" && typeof a.mediaId === "string" && a.mediaId) {
          savedAtts.push({
            kind: "image",
            name: String(a.name || "image").slice(0, 200),
            mime_type: String(a.mime_type || "image/jpeg").slice(0, 80),
            mediaId: a.mediaId,
          });
        } else if (forIdb && a.kind === "document") {
          savedAtts.push({ kind: "document", name: String(a.name || "document").slice(0, 200) });
        }
      }
      if (savedAtts.length) out.attachments = savedAtts;
    }

    if (Array.isArray(msg.sources) && msg.sources.length) {
      out.sources = msg.sources.slice(0, 20).map((s) => ({
        title: String(s.title || "").slice(0, 250),
        url: String(s.url || "").slice(0, 2048),
      }));
    }
    if (Array.isArray(msg.code_runs) && msg.code_runs.length) {
      out.code_runs = msg.code_runs.slice(0, 40).map((c) => ({
        type: c.type === "output" ? "output" : "code",
        text: String(c.text || "").slice(0, 12000),
      }));
    }
    if (forIdb && typeof msg.generated_image_media_id === "string" && msg.generated_image_media_id) {
      out.generated_image_media_id = msg.generated_image_media_id;
    } else if (typeof msg.generated_image_b64 === "string" && msg.generated_image_b64) {
      out.generated_image_b64 = msg.generated_image_b64.slice(0, forIdb ? 4_000_000 : 900_000);
    }
    if (typeof msg.generated_image_prompt === "string" && msg.generated_image_prompt) {
      out.generated_image_prompt = msg.generated_image_prompt.slice(0, 200);
    }
    return out;
  }

  function sanitizeMessages(rawList, forIdb = false) {
    if (!Array.isArray(rawList) || rawList.length > 1000) return null;
    const out = [];
    for (const m of rawList) {
      if (!m || (m.role !== "user" && m.role !== "assistant") || typeof m.content !== "string") return null;
      out.push(serializeMessageForStorage(m, forIdb));
    }
    return out;
  }

  function deriveTitleFromMessages(messages) {
    for (const m of (messages || [])) {
      if (m && m.role === "user" && typeof m.content === "string" && m.content.trim()) {
        return m.content.trim().slice(0, 52);
      }
    }
    return "New chat";
  }

  function chatTitle(chat) {
    if (chat && typeof chat.title === "string" && chat.title.trim()) {
      return chat.title.trim().slice(0, 52);
    }
    return deriveTitleFromMessages(chat ? chat.messages : []);
  }

  function byteLength(str) {
    return new TextEncoder().encode(str).length;
  }

  async function extractMediaToIdb(messages) {
    if (storageMode !== "idb" || !mediaStore) return;
    for (const msg of (messages || [])) {
      if (!msg || msg._streaming || msg._error) continue;

      // Save generated image as binary Blob once
      if (typeof msg.generated_image_b64 === "string" && msg.generated_image_b64 && !msg.generated_image_media_id) {
        try {
          const blob = b64ToBlob(msg.generated_image_b64, "image/jpeg");
          const mid = `media_${makeId()}${makeId().slice(0, 4)}`;
          await mediaStore.setItem(mid, blob);
          msg.generated_image_media_id = mid;
          if (!msg._generated_image_url) {
            msg._generated_image_url = trackObjectUrl(URL.createObjectURL(blob));
          }
        } catch (_) {}
      }

      // Save uploaded image previews as binary Blobs once
      if (Array.isArray(msg.attachments)) {
        for (const a of msg.attachments) {
          if (a && a.kind === "image" && !a.mediaId && typeof a.previewUrl === "string" && a.previewUrl.startsWith("data:")) {
            try {
              const blob = dataUrlToBlob(a.previewUrl);
              if (!blob) continue;
              const mid = `media_${makeId()}${makeId().slice(0, 4)}`;
              await mediaStore.setItem(mid, blob);
              a.mediaId = mid;
              a.mime_type = a.mime_type || blob.type || "image/jpeg";
            } catch (_) {}
          }
        }
      }
    }
  }

  async function hydrateChatMedia(messages) {
    if (storageMode !== "idb" || !mediaStore) return;
    for (const msg of (messages || [])) {
      if (!msg) continue;
      if (msg.generated_image_media_id && !msg._generated_image_url) {
        try {
          const blob = await mediaStore.getItem(msg.generated_image_media_id);
          if (blob instanceof Blob) {
            msg._generated_image_url = trackObjectUrl(URL.createObjectURL(blob));
          }
        } catch (_) {}
      }
      if (Array.isArray(msg.attachments)) {
        for (const a of msg.attachments) {
          if (a && a.kind === "image" && a.mediaId && !a.previewUrl) {
            try {
              const blob = await mediaStore.getItem(a.mediaId);
              if (blob instanceof Blob) {
                a.previewUrl = trackObjectUrl(URL.createObjectURL(blob));
              }
            } catch (_) {}
          }
        }
      }
    }
  }

  async function deleteChatMedia(chatObj) {
    if (storageMode !== "idb" || !mediaStore || !chatObj) return;
    const ids = new Set();
    for (const m of (chatObj.messages || [])) {
      if (!m) continue;
      if (m.generated_image_media_id) ids.add(m.generated_image_media_id);
      if (Array.isArray(m.attachments)) {
        for (const a of m.attachments) {
          if (a && a.mediaId) ids.add(a.mediaId);
        }
      }
    }
    await Promise.all(Array.from(ids).map((id) => mediaStore.removeItem(id).catch(() => {})));
  }

  async function deleteIdbChatRecord(chatId) {
    if (storageMode !== "idb" || !chatStore) return;
    try {
      const rec = await chatStore.getItem(`chat_${chatId}`);
      if (rec) await deleteChatMedia(rec);
      await chatStore.removeItem(`chat_${chatId}`);
    } catch (_) {}
  }

  function persistToLocalStorageFallback() {
    const now = Date.now() / 1000;
    const stableMsgs = state.messages.filter((m) => m && !m._streaming && !m._error);

    if (!state.activeChatId && !stableMsgs.length) {
      if (storageMode === "localStorage") {
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify({
            version: 2,
            active_chat_id: "",
            chats: state.chats,
          }));
        } catch (_) {
          storageMode = "memory";
        }
      }
      renderArchive();
      return;
    }

    if (!state.activeChatId) state.activeChatId = makeId();
    const slimMsgs = stableMsgs.slice(-MAX_MESSAGES_LS).map((m) => serializeMessageForStorage(m, false));
    const firstSavedIdx = Math.max(0, stableMsgs.length - slimMsgs.length);
    const savedCursor = Math.max(0, Math.min(slimMsgs.length, (state.summarizedUpto || 0) - firstSavedIdx));

    const existing = state.chats.find((c) => c.id === state.activeChatId);
    const updatedChat = {
      id: state.activeChatId,
      title: deriveTitleFromMessages(slimMsgs),
      messages: slimMsgs,
      memory_summary: String(state.memorySummary || "").slice(0, 12000),
      summarized_upto: savedCursor,
      created_at: existing ? (existing.created_at || now) : now,
      updated_at: now,
    };

    const nextChats = state.chats.filter((c) => c.id !== state.activeChatId);
    nextChats.push(updatedChat);
    nextChats.sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0));
    state.chats = nextChats.slice(0, MAX_SAVED_CHATS_LS);

    if (storageMode !== "localStorage") {
      renderArchive();
      return;
    }

    const payload = { version: 2, active_chat_id: state.activeChatId, chats: state.chats };
    let serialized = JSON.stringify(payload);

    if (byteLength(serialized) > MAX_STORAGE_BYTES) {
      const inactiveOldest = state.chats
        .filter((c) => c.id !== state.activeChatId)
        .sort((a, b) => (a.updated_at || 0) - (b.updated_at || 0));
      for (const c of inactiveOldest) {
        if (byteLength(serialized) <= MAX_STORAGE_BYTES) break;
        let changed = false;
        for (const m of c.messages || []) {
          if (m.generated_image_b64) {
            delete m.generated_image_b64;
            changed = true;
          }
        }
        if (changed) serialized = JSON.stringify(payload);
      }
      while (byteLength(serialized) > MAX_STORAGE_BYTES && state.chats.length > 1) {
        const oldest = state.chats
          .filter((c) => c.id !== state.activeChatId)
          .sort((a, b) => (a.updated_at || 0) - (b.updated_at || 0))[0];
        if (!oldest) break;
        state.chats = state.chats.filter((c) => c.id !== oldest.id);
        payload.chats = state.chats;
        serialized = JSON.stringify(payload);
      }
      if (byteLength(serialized) > MAX_STORAGE_BYTES) {
        const activeEntry = state.chats.find((c) => c.id === state.activeChatId);
        if (activeEntry) {
          for (const m of activeEntry.messages || []) {
            if (byteLength(serialized) <= MAX_STORAGE_BYTES) break;
            if (m.generated_image_b64) {
              delete m.generated_image_b64;
              serialized = JSON.stringify(payload);
            }
          }
        }
      }
    }

    try {
      localStorage.setItem(STORAGE_KEY, serialized);
    } catch (_) {
      storageMode = "memory";
    }
    renderArchive();
  }

  async function persistChatsInternal() {
    if (storageMode !== "idb" || !chatStore) {
      persistToLocalStorageFallback();
      return;
    }

    const now = Date.now() / 1000;
    const stableMsgs = state.messages.filter((m) => m && !m._streaming && !m._error);

    if (!state.activeChatId && !stableMsgs.length) {
      try {
        await chatStore.setItem(IDB_META_KEY, {
          version: 3,
          active_chat_id: "",
          index: state.chats.map((c) => ({
            id: c.id,
            title: chatTitle(c),
            created_at: c.created_at || now,
            updated_at: c.updated_at || now,
          })),
        });
      } catch (_) {}
      renderArchive();
      return;
    }

    if (!state.activeChatId) state.activeChatId = makeId();
    const activeId = state.activeChatId;

    await extractMediaToIdb(stableMsgs);
    const keptMsgs = stableMsgs.slice(-MAX_MESSAGES_IDB);
    const slimMsgs = keptMsgs.map((m) => serializeMessageForStorage(m, true));
    const firstSavedIdx = Math.max(0, stableMsgs.length - keptMsgs.length);
    const savedCursor = Math.max(0, Math.min(slimMsgs.length, (state.summarizedUpto || 0) - firstSavedIdx));

    const existing = state.chats.find((c) => c.id === activeId);
    const title = deriveTitleFromMessages(slimMsgs);
    const createdAt = existing ? (existing.created_at || now) : now;

    const chatRecord = {
      id: activeId,
      title,
      messages: slimMsgs,
      memory_summary: String(state.memorySummary || "").slice(0, 12000),
      summarized_upto: savedCursor,
      created_at: createdAt,
      updated_at: now,
    };

    const nextIndex = state.chats
      .filter((c) => c.id !== activeId)
      .map((c) => ({
        id: c.id,
        title: chatTitle(c),
        created_at: c.created_at || now,
        updated_at: c.updated_at || now,
      }));
    nextIndex.push({ id: activeId, title, created_at: createdAt, updated_at: now });
    nextIndex.sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0));

    const overflowChats = nextIndex.slice(MAX_SAVED_CHATS_IDB);
    const finalIndex = nextIndex.slice(0, MAX_SAVED_CHATS_IDB);
    state.chats = finalIndex;

    try {
      await chatStore.setItem(`chat_${activeId}`, chatRecord);
      await chatStore.setItem(IDB_META_KEY, {
        version: 3,
        active_chat_id: activeId,
        index: finalIndex,
      });
      for (const old of overflowChats) {
        await deleteIdbChatRecord(old.id);
      }
    } catch (_) {
      // Fallback gracefully if IndexedDB quota or private-mode write fails
      storageMode = "localStorage";
      persistToLocalStorageFallback();
      return;
    }

    renderArchive();
  }

  function persistChats() {
    const hasStable = state.messages.some((m) => m && !m._streaming && !m._error);
    if (!state.activeChatId && hasStable) state.activeChatId = makeId();
    persistQueue = persistQueue.then(() => persistChatsInternal()).catch(() => {});
    return persistQueue;
  }

  function parseLegacyLocalStorage() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      let rawChats = null;
      let activeId = "";
      if (parsed && Array.isArray(parsed.chats)) {
        rawChats = parsed.chats;
        activeId = String(parsed.active_chat_id || "");
      } else if (parsed && Array.isArray(parsed.messages)) {
        const migrated = {
          id: makeId(),
          messages: parsed.messages,
          memory_summary: String(parsed.memory_summary || "").slice(0, 12000),
          summarized_upto: Number(parsed.summarized_upto || 0),
          created_at: Date.now() / 1000,
          updated_at: Date.now() / 1000,
        };
        rawChats = [migrated];
        activeId = migrated.id;
      }
      if (!rawChats) return null;
      const clean = [];
      for (const c of rawChats.slice(0, MAX_SAVED_CHATS_IDB)) {
        if (!c || typeof c !== "object") continue;
        const msgs = sanitizeMessages(c.messages, false);
        if (!msgs) continue;
        clean.push({
          id: String(c.id || makeId()),
          title: deriveTitleFromMessages(msgs),
          messages: msgs,
          memory_summary: String(c.memory_summary || "").slice(0, 12000),
          summarized_upto: Math.max(0, Math.min(msgs.length, Number(c.summarized_upto || 0))),
          created_at: Number(c.created_at || Date.now() / 1000),
          updated_at: Number(c.updated_at || Date.now() / 1000),
        });
      }
      return { chats: clean, activeId };
    } catch (_) {
      return null;
    }
  }

  async function initStorageAndLoadChats() {
    // 1. Try initializing IndexedDB via localForage
    if (window.localforage) {
      try {
        const cStore = window.localforage.createInstance({
          name: IDB_NAME,
          storeName: "chats",
          driver: [window.localforage.INDEXEDDB],
        });
        const mStore = window.localforage.createInstance({
          name: IDB_NAME,
          storeName: "media",
          driver: [window.localforage.INDEXEDDB],
        });
        await cStore.ready();
        await mStore.ready();
        if (cStore.driver() === window.localforage.INDEXEDDB) {
          chatStore = cStore;
          mediaStore = mStore;
          storageMode = "idb";
          if (navigator.storage && navigator.storage.persist) {
            navigator.storage.persist().catch(() => {});
          }
        }
      } catch (_) {
        storageMode = "localStorage";
      }
    }

    // 2. If IndexedDB is active, load or auto-migrate from legacy localStorage
    if (storageMode === "idb" && chatStore) {
      try {
        let meta = await chatStore.getItem(IDB_META_KEY);

        if (!meta) {
          const legacy = parseLegacyLocalStorage();
          if (legacy && legacy.chats.length) {
            const index = [];
            for (const c of legacy.chats) {
              await extractMediaToIdb(c.messages);
              const slimMsgs = c.messages.slice(-MAX_MESSAGES_IDB).map((m) => serializeMessageForStorage(m, true));
              await chatStore.setItem(`chat_${c.id}`, {
                id: c.id,
                title: c.title || deriveTitleFromMessages(slimMsgs),
                messages: slimMsgs,
                memory_summary: c.memory_summary || "",
                summarized_upto: Math.max(0, Math.min(slimMsgs.length, c.summarized_upto || 0)),
                created_at: c.created_at,
                updated_at: c.updated_at,
              });
              index.push({
                id: c.id,
                title: c.title || deriveTitleFromMessages(slimMsgs),
                created_at: c.created_at,
                updated_at: c.updated_at,
              });
            }
            index.sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0));
            meta = { version: 3, active_chat_id: legacy.activeId || index[0].id, index };
            await chatStore.setItem(IDB_META_KEY, meta);
            try { localStorage.removeItem(STORAGE_KEY); } catch (_) {}
          }
        }

        if (meta && Array.isArray(meta.index) && meta.index.length) {
          state.chats = meta.index.slice(0, MAX_SAVED_CHATS_IDB);
          const targetId = meta.active_chat_id || "";
          if (targetId) {
            const activeRec = await chatStore.getItem(`chat_${targetId}`);
            if (activeRec && Array.isArray(activeRec.messages)) {
              const msgs = activeRec.messages.map((m) => ({
                ...m,
                attachments: Array.isArray(m.attachments) ? m.attachments.map((a) => ({ ...a })) : undefined,
              }));
              await hydrateChatMedia(msgs);
              state.activeChatId = activeRec.id;
              state.messages = msgs;
              state.memorySummary = activeRec.memory_summary || "";
              state.summarizedUpto = activeRec.summarized_upto || 0;
            }
          }
        }
        return;
      } catch (_) {
        storageMode = "localStorage";
      }
    }

    // 3. Fallback: localStorage (Incognito / restricted browsers) or in-memory RAM
    try {
      const testKey = "__ngai_ls_probe__";
      localStorage.setItem(testKey, "1");
      localStorage.removeItem(testKey);
      storageMode = "localStorage";
    } catch (_) {
      storageMode = "memory";
      return;
    }

    const legacy = parseLegacyLocalStorage();
    if (legacy && legacy.chats.length) {
      state.chats = legacy.chats.slice(0, MAX_SAVED_CHATS_LS);
      const active = state.chats.find((c) => c.id === legacy.activeId) || state.chats[0];
      if (active) {
        state.activeChatId = active.id;
        state.messages = active.messages.map((m) => ({ ...m }));
        state.memorySummary = active.memory_summary || "";
        state.summarizedUpto = active.summarized_upto || 0;
      }
    }
  }

  // ==========================================
  // 4. MARKDOWN, LATEX & CODE RENDERING
  // ==========================================
  function extractMathBeforeMarkdown(text) {
    const tokens = [];
    const currencies = [];
    const stash = (tex, display, raw) => {
      const cleaned = String(tex || "")
        .replace(/^\\begin\{equation\*?\}\s*|\s*\\end\{equation\*?\}$/g, "")
        .trim();
      const idx = tokens.length;
      tokens.push({ tex: cleaned, display: Boolean(display), raw: String(raw || "") });
      return `@@NGAIMATH${idx}@@`;
    };

    const segments = String(text || "").split(/(```[\s\S]*?```|`[^`\n]+`)/g);
    const protectedText = segments.map((seg, i) => {
      if (i % 2 === 1) return seg; // Never touch code blocks or inline code
      let s = seg;

      // 1. Protect display math first (keeps \\ intact for matrices & aligned blocks)
      s = s.replace(/\$\$([\s\S]+?)\$\$/g, (full, m) => stash(m, true, full));
      s = s.replace(/\\{1,2}\[([\s\S]+?)\\{1,2}\]/g, (full, m) => stash(m, true, full));
      s = s.replace(
        /\\begin\{(equation|align|aligned|gather|gathered|multline|cases|pmatrix|bmatrix|vmatrix|matrix|array)\*?\}([\s\S]+?)\\end\{\1\*?\}/g,
        (full, env, body) => stash(env === "equation" ? body : full, true, full)
      );

      // 2. Protect standalone currency values ($50, $100, $19.99, $50-$100) so they never open/close inline math
      s = s.replace(
        /(?<!\\)\$\d[\d,]*(?:\.\d+)?(?:[kKmMbB])?(?=(?:\s+(?![+\-*/=<>^_\\|])|[-–](?=\$)|[,.;:!?)\]]|$))/g,
        (full) => {
          const idx = currencies.length;
          currencies.push(full);
          return `@@NGAICURR${idx}@@`;
        }
      );

      // 3. Protect inline math: \(...\) and $...$
      s = s.replace(/\\{1,2}\(([\s\S]+?)\\{1,2}\)/g, (full, m) => stash(m, false, full));
      s = s.replace(
        /(?<!\\)\$(?!\s)((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/g,
        (full, m) => stash(m, false, full)
      );

      // Restore protected currency strings as plain text
      s = s.replace(/@@NGAICURR(\d+)@@/g, (_, idx) => currencies[Number(idx)] || "");
      return s;
    }).join("");

    return { protectedText, tokens };
  }

  function renderRichMarkdown(container, markdownText) {
    const { protectedText, tokens } = extractMathBeforeMarkdown(markdownText || "");
    let rawHtml = "";
    if (window.marked) {
      rawHtml = window.marked.parse(protectedText, { gfm: true, breaks: false });
    } else {
      rawHtml = `<p>${escapeHtml(protectedText).replace(/\n/g, "<br>")}</p>`;
    }
    const cleanHtml = window.DOMPurify
      ? window.DOMPurify.sanitize(rawHtml, { ADD_ATTR: ["target", "rel"] })
      : rawHtml;

    container.innerHTML = cleanHtml.replace(/@@NGAIMATH(\d+)@@/g, (_, idx) => {
      const tok = tokens[Number(idx)];
      if (!tok) return "";
      const cls = tok.display ? "ngai-math-slot is-display" : "ngai-math-slot is-inline";
      return `<span class="${cls}" data-math-idx="${idx}"></span>`;
    });

    container.querySelectorAll(".ngai-math-slot").forEach((slot) => {
      const tok = tokens[Number(slot.dataset.mathIdx)];
      if (!tok) return;
      if (window.katex) {
        try {
          window.katex.render(tok.tex, slot, {
            displayMode: tok.display,
            throwOnError: false,
            strict: false,
            trust: false,
          });
        } catch (_) {
          slot.textContent = tok.raw;
        }
      } else {
        slot.textContent = tok.raw;
      }
    });

    // Make external links open safely in new tab
    container.querySelectorAll("a[href]").forEach((a) => {
      a.setAttribute("target", "_blank");
      a.setAttribute("rel", "noopener noreferrer");
    });

    // Highlight code blocks + add per-block copy buttons
    container.querySelectorAll("pre").forEach((pre) => {
      const codeEl = pre.querySelector("code");
      if (codeEl && window.hljs) {
        try { window.hljs.highlightElement(codeEl); } catch (_) {}
      }
      if (!pre.querySelector(".code-copy-btn")) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "code-copy-btn";
        btn.textContent = "Copy";
        btn.addEventListener("click", async () => {
          const text = codeEl ? codeEl.innerText : pre.innerText;
          const ok = await copyToClipboard(text);
          btn.textContent = ok ? "Copied" : "Err";
          setTimeout(() => { btn.textContent = "Copy"; }, 1400);
        });
        pre.appendChild(btn);
      }
    });
  }

  async function copyToClipboard(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_) {}
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (_) {}
    document.body.removeChild(ta);
    return ok;
  }

  // ==========================================
  // 5. UI RENDERERS (MESSAGES & ARCHIVE)
  // ==========================================
  function scrollToBottom(force = false) {
    const area = el.scrollArea;
    const nearBottom = area.scrollHeight - area.scrollTop - area.clientHeight < 180;
    if (force || nearBottom) {
      area.scrollTop = area.scrollHeight;
    }
  }

  function updateStarterVisibility() {
    el.starterGrid.classList.toggle("hidden", state.messages.length > 0);
  }

  function createMessageNode(msg, index, isLatestAssistant) {
    const isUser = msg.role === "user";
    const row = document.createElement("div");
    row.className = `chat-row ${isUser ? "user" : "assistant"}`;

    const avatar = document.createElement("div");
    avatar.className = "chat-avatar";
    avatar.textContent = isUser ? "🧑‍💻" : "⚡";

    const bubble = document.createElement("div");
    bubble.className = "chat-bubble";

    const label = document.createElement("div");
    label.className = `ngai-message-label ${isUser ? "ngai-user-marker" : "ngai-assistant-marker"}`;
    label.textContent = isUser ? "YOU" : "NEXT GEN AI";
    bubble.appendChild(label);

    // User attachments (images / pills)
    const atts = Array.isArray(msg.attachments) ? msg.attachments : [];
    const attNames = Array.isArray(msg.attachment_names) ? msg.attachment_names : [];
    if (atts.length || attNames.length) {
      const attWrap = document.createElement("div");
      attWrap.className = "msg-attachments";
      if (atts.length) {
        for (const a of atts) {
          if (a.kind === "image" && a.previewUrl) {
            const img = document.createElement("img");
            img.src = a.previewUrl;
            img.alt = a.name || "attachment";
            img.className = "msg-att-thumb";
            attWrap.appendChild(img);
          } else {
            const pill = document.createElement("span");
            pill.className = "msg-att-pill";
            pill.textContent = `📎 ${a.name || "file"}`;
            attWrap.appendChild(pill);
          }
        }
      } else {
        for (const n of attNames) {
          const pill = document.createElement("span");
          pill.className = "msg-att-pill";
          pill.textContent = `📎 ${n}`;
          attWrap.appendChild(pill);
        }
      }
      bubble.appendChild(attWrap);
    }

    // Generated image card
    const genImgUrl = msg._generated_image_url
      || (msg.generated_image_b64 ? `data:image/jpeg;base64,${msg.generated_image_b64}` : "");
    if (genImgUrl) {
      const card = document.createElement("div");
      card.className = "gen-image-card";
      const img = document.createElement("img");
      img.src = genImgUrl;
      img.alt = msg.generated_image_prompt || "Generated image";
      const dl = document.createElement("a");
      dl.className = "gen-dl-link";
      dl.href = genImgUrl;
      const safeName = (msg.generated_image_prompt || "generated").replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 48) || "generated";
      dl.download = `${safeName}.jpg`;
      dl.textContent = "⬇️ Download image";
      card.appendChild(img);
      card.appendChild(dl);
      bubble.appendChild(card);
    } else if (msg.generated_image_prompt) {
      const note = document.createElement("div");
      note.className = "msg-note";
      note.textContent = `🎨 Previously generated image (bytes trimmed to save storage). Prompt: ${msg.generated_image_prompt}`;
      bubble.appendChild(note);
    }

    // Main message body
    const body = document.createElement("div");
    body.className = "msg-body";
    if (msg._statusText && !msg.content) {
      body.innerHTML = `<div class="status-line"><span class="pulse-dot"></span><span>${escapeHtml(msg._statusText)}</span></div>`;
    } else if (msg._error) {
      body.innerHTML = `<div class="msg-error-banner">${escapeHtml(msg._error)}</div>`;
    } else {
      renderRichMarkdown(body, msg.content || "");
      if (msg._statusText) {
        const stDiv = document.createElement("div");
        stDiv.className = "status-line";
        stDiv.style.marginTop = "0.55rem";
        stDiv.innerHTML = `<span class="pulse-dot"></span><span>${escapeHtml(msg._statusText)}</span>`;
        body.appendChild(stDiv);
      }
    }
    bubble.appendChild(body);

    // Assistant metadata (code runs, sources, notes, diagnostics, actions)
    if (!isUser && !msg._error && !msg._streaming) {
      const metaStack = document.createElement("div");
      metaStack.className = "msg-meta-stack";

      if (Array.isArray(msg.code_runs) && msg.code_runs.length) {
        const hasOutput = msg.code_runs.some((c) => c.type === "output");
        const det = document.createElement("details");
        det.className = "hud-expander";
        const sum = document.createElement("summary");
        sum.textContent = hasOutput
          ? "🧮 Python Sandbox Execution Trace (provider-reported output)"
          : "🧮 Python Code Trace (execution output not returned)";
        det.appendChild(sum);
        const inner = document.createElement("div");
        inner.className = "expander-body msg-body";
        for (const run of msg.code_runs) {
          const pre = document.createElement("pre");
          const code = document.createElement("code");
          code.className = run.type === "code" ? "language-python" : "language-plaintext";
          code.textContent = run.text || "";
          pre.appendChild(code);
          inner.appendChild(pre);
        }
        det.appendChild(inner);
        metaStack.appendChild(det);
      }

      if (Array.isArray(msg.sources) && msg.sources.length) {
        const det = document.createElement("details");
        det.className = "hud-expander";
        const sum = document.createElement("summary");
        sum.textContent = `🌐 Sources (${msg.sources.length})`;
        det.appendChild(sum);
        const inner = document.createElement("div");
        inner.className = "expander-body";
        for (const src of msg.sources.slice(0, 12)) {
          if (!src.url || !/^https?:\/\//i.test(src.url)) continue;
          const a = document.createElement("a");
          a.href = src.url;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          a.style.cssText = "font-size:0.78rem;color:#67E8F9;text-decoration:none;word-break:break-word;";
          a.textContent = `↗ ${src.title || src.url}`;
          inner.appendChild(a);
        }
        det.appendChild(inner);
        metaStack.appendChild(det);
      }

      if (msg.fallback_note) {
        const n = document.createElement("div");
        n.className = "msg-note";
        n.textContent = `ℹ️ ${msg.fallback_note}`;
        metaStack.appendChild(n);
      }
      if (msg.qa_note) {
        const n = document.createElement("div");
        n.className = "msg-note";
        n.textContent = `🧠 ${msg.qa_note}`;
        metaStack.appendChild(n);
      }
      if (msg.thinking_report) {
        const det = document.createElement("details");
        det.className = "hud-expander";
        const sum = document.createElement("summary");
        sum.textContent = "⏱️ Response & reasoning diagnostics";
        det.appendChild(sum);
        const inner = document.createElement("div");
        inner.className = "expander-body msg-body";
        inner.style.fontSize = "0.78rem";
        renderRichMarkdown(inner, msg.thinking_report);
        det.appendChild(inner);
        metaStack.appendChild(det);
      }
      if (metaStack.childElementCount > 0) bubble.appendChild(metaStack);

      // Action bar: badge + Continue + Retry + Copy
      const actions = document.createElement("div");
      actions.className = "msg-actions";

      const tag = document.createElement("span");
      tag.className = "model-tag";
      tag.textContent = msg.badge || "";
      actions.appendChild(tag);

      if (isLatestAssistant && msg.truncated) {
        const contBtn = document.createElement("button");
        contBtn.type = "button";
        contBtn.className = "msg-action-btn";
        contBtn.title = "Continue generating";
        contBtn.textContent = "⏩";
        contBtn.addEventListener("click", () => handleContinue());
        actions.appendChild(contBtn);
      }

      if (isLatestAssistant) {
        const retryBtn = document.createElement("button");
        retryBtn.type = "button";
        retryBtn.className = "msg-action-btn";
        retryBtn.title = "Retry response";
        retryBtn.textContent = "🔄";
        retryBtn.addEventListener("click", () => handleRetry());
        actions.appendChild(retryBtn);
      }

      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "msg-action-btn";
      copyBtn.title = "Copy response";
      copyBtn.textContent = "📋";
      copyBtn.addEventListener("click", async () => {
        const ok = await copyToClipboard(msg.content || "");
        copyBtn.textContent = ok ? "✅" : "⚠️";
        setTimeout(() => { copyBtn.textContent = "📋"; }, 1400);
      });
      actions.appendChild(copyBtn);

      bubble.appendChild(actions);
    }

    row.appendChild(avatar);
    row.appendChild(bubble);
    return { row, body, bubble };
  }

  function renderAllMessages() {
    el.chatMessages.innerHTML = "";
    updateStarterVisibility();
    const lastIdx = state.messages.length - 1;
    state.messages.forEach((msg, idx) => {
      const isLatestAssistant = idx === lastIdx && msg.role === "assistant";
      const { row } = createMessageNode(msg, idx, isLatestAssistant);
      el.chatMessages.appendChild(row);
    });
    scrollToBottom(true);
  }

  function renderArchive() {
    const sorted = [...state.chats].sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0));
    el.archiveCount.textContent = String(sorted.length);
    el.archiveList.innerHTML = "";
    if (!sorted.length) {
      const empty = document.createElement("div");
      empty.className = "archive-empty";
      empty.textContent = "No saved chats yet.";
      el.archiveList.appendChild(empty);
      return;
    }
    for (const chat of sorted) {
      const row = document.createElement("div");
      row.className = "archive-row";
      const isActive = chat.id === state.activeChatId;

      const switchBtn = document.createElement("button");
      switchBtn.type = "button";
      switchBtn.className = `archive-switch-btn${isActive ? " active" : ""}`;
      switchBtn.disabled = isActive || state.streaming;
      switchBtn.textContent = `${isActive ? "▶ " : ""}${chatTitle(chat)}`;
      switchBtn.title = chatTitle(chat);
      switchBtn.addEventListener("click", () => switchToChat(chat.id));

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "archive-del-btn";
      delBtn.title = "Delete this chat";
      delBtn.textContent = "🗑️";
      delBtn.disabled = state.streaming;
      delBtn.addEventListener("click", () => deleteChat(chat.id));

      row.appendChild(switchBtn);
      row.appendChild(delBtn);
      el.archiveList.appendChild(row);
    }
  }

  async function switchToChat(chatId) {
    if (state.streaming || switchingChat) return;
    switchingChat = true;
    try {
      if (state.messages.length && state.activeChatId) await persistChats();
      let target = null;
      if (storageMode === "idb" && chatStore) {
        target = await chatStore.getItem(`chat_${chatId}`);
      } else {
        target = state.chats.find((c) => c.id === chatId);
      }
      if (!target) return;

      revokeActiveObjectUrls();
      const loadedMsgs = (target.messages || []).map((m) => ({
        ...m,
        attachments: Array.isArray(m.attachments) ? m.attachments.map((a) => ({ ...a })) : undefined,
      }));
      await hydrateChatMedia(loadedMsgs);

      state.activeChatId = target.id;
      state.messages = loadedMsgs;
      state.memorySummary = target.memory_summary || "";
      state.summarizedUpto = target.summarized_upto || 0;

      if (storageMode === "idb" && chatStore) {
        await chatStore.setItem(IDB_META_KEY, {
          version: 3,
          active_chat_id: state.activeChatId,
          index: state.chats,
        }).catch(() => {});
      }
      renderAllMessages();
      renderArchive();
      closeMobileSidebar();
    } finally {
      switchingChat = false;
    }
  }

  async function deleteChat(chatId) {
    if (state.streaming || switchingChat) return;
    switchingChat = true;
    try {
      state.chats = state.chats.filter((c) => c.id !== chatId);
      if (chatId === state.activeChatId) {
        revokeActiveObjectUrls();
        state.activeChatId = "";
        state.messages = [];
        state.memorySummary = "";
        state.summarizedUpto = 0;
      }
      if (storageMode === "idb") {
        await deleteIdbChatRecord(chatId);
      }
      await persistChats();
      renderAllMessages();
    } finally {
      switchingChat = false;
    }
  }

  async function startNewChat() {
    if (state.streaming || switchingChat) return;
    switchingChat = true;
    try {
      if (state.messages.length && state.activeChatId) await persistChats();
      revokeActiveObjectUrls();
      state.activeChatId = "";
      state.messages = [];
      state.memorySummary = "";
      state.summarizedUpto = 0;
      state.pendingAttachments = [];
      await persistChats();
      renderAttachmentChips();
      renderAllMessages();
      renderArchive();
      closeMobileSidebar();
      el.chatInput.focus();
    } finally {
      switchingChat = false;
    }
  }

  // ==========================================
  // 6. SIDEBAR CONTROLS & SERVER HEALTH
  // ==========================================
  function syncTierAndSliderUI() {
    el.btnFlash.classList.toggle("active", state.tier === "flash");
    el.btnFlagship.classList.toggle("active", state.tier === "flagship");
    el.slider.value = String(state.thinkingIdx);
    const pct = state.thinkingIdx * 50;
    el.slider.style.background = `linear-gradient(90deg, #22D3EE ${pct}%, rgba(100, 116, 139, 0.35) ${pct}%)`;
    el.scaleItems.forEach((item, idx) => item.classList.toggle("active", idx === state.thinkingIdx));
    el.codeWarning.classList.toggle(
      "hidden",
      !(el.toggleCodeExec.checked && !state.serverHealth.code_sandbox_available)
    );
  }

  function selectTier(tier) {
    state.tier = tier;
    if (tier === "flash") {
      el.toggleCodeExec.checked = false;
      state.thinkingIdx = 0;
    } else {
      state.thinkingIdx = 2;
    }
    syncTierAndSliderUI();
  }

  async function refreshHealth() {
    try {
      const qs = state.customApiKey.trim() ? "?custom_key_present=true" : "";
      const res = await fetch(`/api/health${qs}`);
      if (!res.ok) throw new Error("health check failed");
      const data = await res.json();
      state.serverHealth = data;
      el.statusPill.classList.remove("warn", "err");
      if (data.full_stack) {
        el.statusPill.textContent = "ONLINE // FLASH + FLAGSHIP ENGAGED";
      } else if (data.online) {
        el.statusPill.textContent = "ONLINE // PARTIAL ROUTES ENGAGED";
        el.statusPill.classList.add("warn");
      } else {
        el.statusPill.textContent = "OFFLINE // MISSING API KEYS IN ENV";
        el.statusPill.classList.add("err");
      }
      syncTierAndSliderUI();
    } catch (_) {
      el.statusPill.textContent = "OFFLINE // API SERVER UNREACHABLE";
      el.statusPill.classList.add("err");
    }
  }

  // ==========================================
  // 7. ATTACHMENTS + BROWSER IMAGE COMPRESSION
  // ==========================================
  function renderAttachmentChips() {
    el.attChips.innerHTML = "";
    if (!state.pendingAttachments.length) {
      el.attChips.classList.add("hidden");
      return;
    }
    el.attChips.classList.remove("hidden");
    state.pendingAttachments.forEach((att, idx) => {
      const chip = document.createElement("span");
      chip.className = "att-chip";
      const icon = att.kind === "image" ? "🖼️" : (att.kind === "document" ? "📄" : "📝");
      chip.innerHTML = `<span>${icon} ${escapeHtml(att.name)}</span>`;
      const rm = document.createElement("button");
      rm.type = "button";
      rm.textContent = "✕";
      rm.title = "Remove attachment";
      rm.addEventListener("click", () => {
        state.pendingAttachments.splice(idx, 1);
        renderAttachmentChips();
      });
      chip.appendChild(rm);
      el.attChips.appendChild(chip);
    });
  }

  function compressImageFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Could not read image"));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => {
          // Fallback: send raw base64 (e.g. HEIC on browsers that can't draw it)
          const rawB64 = String(reader.result || "").split(",")[1] || "";
          resolve({ b64: rawB64, mime: file.type || "image/jpeg", previewUrl: String(reader.result || "") });
        };
        img.onload = () => {
          const maxDim = 1600;
          let { width, height } = img;
          const needsResize = width > maxDim || height > maxDim || file.size > 900_000;
          if (!needsResize) {
            const rawB64 = String(reader.result || "").split(",")[1] || "";
            resolve({ b64: rawB64, mime: file.type || "image/png", previewUrl: String(reader.result || "") });
            return;
          }
          if (width > height && width > maxDim) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else if (height > maxDim) {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, width, height);
          const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
          resolve({ b64: dataUrl.split(",")[1] || "", mime: "image/jpeg", previewUrl: dataUrl });
        };
        img.src = String(reader.result || "");
      };
      reader.readAsDataURL(file);
    });
  }

  function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onerror = () => reject(new Error("Read error"));
      r.onload = () => resolve(String(r.result || "").split(",")[1] || "");
      r.readAsDataURL(file);
    });
  }

  async function handleFileSelection(fileList) {
    let currentBinaryBytes = state.pendingAttachments.reduce((acc, a) => acc + (a.byteSize || 0), 0);
    for (const file of Array.from(fileList || [])) {
      const ext = file.name.includes(".") ? file.name.split(".").pop().toLowerCase() : "";
      if (IMAGE_EXTS.has(ext)) {
        try {
          const { b64, mime, previewUrl } = await compressImageFile(file);
          const approxBytes = Math.floor((b64.length * 3) / 4);
          if (approxBytes > MAX_SINGLE_FILE_BYTES || currentBinaryBytes + approxBytes > MAX_TOTAL_BINARY_BYTES) {
            showToast(`'${file.name}' exceeds the 3 MB serverless upload limit even after compression.`);
            continue;
          }
          currentBinaryBytes += approxBytes;
          state.pendingAttachments.push({
            kind: "image",
            name: file.name,
            mime_type: mime,
            b64,
            previewUrl,
            byteSize: approxBytes,
          });
        } catch (_) {
          showToast(`Could not process image '${file.name}'.`);
        }
      } else if (DOC_EXTS.has(ext)) {
        if (file.size > MAX_SINGLE_FILE_BYTES || currentBinaryBytes + file.size > MAX_TOTAL_BINARY_BYTES) {
          showToast(`'${file.name}' is too large (max 3 MB combined upload on Vercel Hobby).`);
          continue;
        }
        try {
          const b64 = await readFileAsBase64(file);
          currentBinaryBytes += file.size;
          state.pendingAttachments.push({
            kind: "document",
            name: file.name,
            mime_type: file.type || "application/octet-stream",
            b64,
            byteSize: file.size,
          });
        } catch (_) {
          showToast(`Could not read '${file.name}'.`);
        }
      } else if (TEXT_EXTS.has(ext) || (file.type && file.type.startsWith("text/"))) {
        if (file.size > MAX_SINGLE_FILE_BYTES) {
          showToast(`'${file.name}' is too large (max 3 MB).`);
          continue;
        }
        try {
          const text = await file.text();
          state.pendingAttachments.push({
            kind: "text_file",
            name: file.name,
            text: text.slice(0, MAX_TEXT_CHARS),
            byteSize: 0,
          });
        } catch (_) {
          showToast(`Could not read text file '${file.name}'.`);
        }
      } else {
        showToast(`Unsupported file type: '${file.name}'.`);
      }
    }
    el.fileInput.value = "";
    renderAttachmentChips();
  }

  // ==========================================
  // 8. STREAMING CHAT EXECUTION (/api/chat SSE)
  // ==========================================
  function setStreamingUI(active) {
    state.streaming = active;
    el.btnSend.classList.toggle("hidden", active);
    el.btnStop.classList.toggle("hidden", !active);
    el.chatInput.disabled = active;
    el.btnAttach.disabled = active;
    renderArchive();
  }

  function buildHistoryForApi(messages) {
    return messages.map((m) => {
      const entry = { role: m.role, content: m.content || "" };
      if (Array.isArray(m.attachment_names) && m.attachment_names.length) {
        entry.attachment_names = m.attachment_names;
      }
      if (Array.isArray(m.attachments)) {
        const textOnly = m.attachments
          .filter((a) => a && a.kind === "text_file" && typeof a.text === "string")
          .map((a) => ({ kind: "text_file", name: a.name, text: a.text }));
        if (textOnly.length) entry.attachments = textOnly;
      }
      if (m.generated_image_prompt) entry.generated_image_prompt = m.generated_image_prompt;
      return entry;
    });
  }

  async function executeTurn({ continueMode = false, retryMode = false, promptOverride = null } = {}) {
    if (state.streaming) return;

    let turnAttachments = [];
    if (!continueMode && !retryMode) {
      const rawText = promptOverride !== null ? promptOverride : el.chatInput.value;
      const cleanText = rawText.trim();
      turnAttachments = [...state.pendingAttachments];
      if (!cleanText && !turnAttachments.length) return;

      const userMsg = {
        role: "user",
        content: cleanText || "Please analyze the attached file(s) and explain what you see.",
        attachments: turnAttachments.map((a) =>
          a.kind === "text_file"
            ? { kind: "text_file", name: a.name, text: a.text }
            : { kind: a.kind, name: a.name, previewUrl: a.previewUrl || "" }
        ),
        attachment_names: turnAttachments.map((a) => a.name),
      };
      state.messages.push(userMsg);
      state.pendingAttachments = [];
      el.chatInput.value = "";
      autoResizeTextarea();
      renderAttachmentChips();
      persistChats();
    }

    // Prepare live assistant slot
    let assistantMsg;
    if (continueMode) {
      assistantMsg = state.messages[state.messages.length - 1];
      assistantMsg._streaming = true;
      assistantMsg._statusText = "⚡ Continuing full response...";
    } else {
      assistantMsg = {
        role: "assistant",
        content: "",
        _streaming: true,
        _statusText: "⚡ Connecting to Next Gen AI...",
      };
      state.messages.push(assistantMsg);
    }

    renderAllMessages();
    const lastRowBody = el.chatMessages.lastElementChild?.querySelector(".msg-body");

    setStreamingUI(true);
    state.abortController = new AbortController();

    // Build payload (exclude live empty assistant placeholder unless continueMode)
    const apiMessages = continueMode
      ? buildHistoryForApi(state.messages)
      : buildHistoryForApi(state.messages.slice(0, -1));

    const apiAttachments = turnAttachments.map((a) =>
      a.kind === "text_file"
        ? { kind: "text_file", name: a.name, text: a.text }
        : { kind: a.kind, name: a.name, mime_type: a.mime_type, b64: a.b64 }
    );

    const payload = {
      messages: apiMessages,
      attachments: apiAttachments,
      tier: state.tier,
      thinking_level: THINKING_LEVELS[state.thinkingIdx] || "Low",
      web_enabled: el.toggleWeb.checked,
      code_exec_enabled: el.toggleCodeExec.checked,
      smart_review_enabled: el.toggleSmartReview.checked,
      image_gen_enabled: el.toggleImageGen.checked,
      agentic_search_enabled: el.toggleAgentic.checked,
      continue_mode: continueMode,
      memory_summary: state.memorySummary,
      summarized_upto: state.summarizedUpto,
      custom_api_key: state.customApiKey.trim(),
      client_id: state.clientId,
    };

    let rafScheduled = false;
    const scheduleLiveRender = () => {
      if (rafScheduled || !lastRowBody) return;
      rafScheduled = true;
      requestAnimationFrame(() => {
        rafScheduled = false;
        if (assistantMsg._statusText && !assistantMsg.content) {
          lastRowBody.innerHTML = `<div class="status-line"><span class="pulse-dot"></span><span>${escapeHtml(assistantMsg._statusText)}</span></div>`;
        } else {
          renderRichMarkdown(lastRowBody, assistantMsg.content + " ▌");
          if (assistantMsg._statusText) {
            const st = document.createElement("div");
            st.className = "status-line";
            st.style.marginTop = "0.5rem";
            st.innerHTML = `<span class="pulse-dot"></span><span>${escapeHtml(assistantMsg._statusText)}</span>`;
            lastRowBody.appendChild(st);
          }
        }
        scrollToBottom(false);
      });
    };

    let gotDone = false;
    let streamError = "";

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: state.abortController.signal,
      });

      if (!response.ok) {
        let errTxt = `Server returned HTTP ${response.status}`;
        if (response.status === 413) {
          errTxt = "Upload payload exceeded Vercel's 4.5 MB limit. Try attaching smaller or fewer files.";
        } else {
          try {
            const j = await response.json();
            if (j.detail) errTxt = String(j.detail);
          } catch (_) {}
        }
        throw new Error(errTxt);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let sepIndex;
        while ((sepIndex = buffer.indexOf("\n\n")) !== -1) {
          const rawEvent = buffer.slice(0, sepIndex).trim();
          buffer = buffer.slice(sepIndex + 2);
          if (!rawEvent) continue;

          const dataLines = rawEvent
            .split("\n")
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trim());
          if (!dataLines.length) continue;

          let evt;
          try {
            evt = JSON.parse(dataLines.join("\n"));
          } catch (_) {
            continue;
          }

          if (evt.type === "status") {
            assistantMsg._statusText = evt.text || "";
            scheduleLiveRender();
          } else if (evt.type === "reset") {
            if (!continueMode) assistantMsg.content = "";
            scheduleLiveRender();
          } else if (evt.type === "chunk") {
            assistantMsg._statusText = "";
            assistantMsg.content += evt.text || "";
            scheduleLiveRender();
          } else if (evt.type === "replace") {
            assistantMsg._statusText = "";
            assistantMsg.content = evt.text || "";
            scheduleLiveRender();
          } else if (evt.type === "image") {
            assistantMsg.generated_image_b64 = evt.b64 || "";
            assistantMsg.generated_image_prompt = evt.prompt || "";
            assistantMsg.badge = evt.badge || "";
          } else if (evt.type === "done") {
            gotDone = true;
            assistantMsg.content = evt.content || assistantMsg.content;
            assistantMsg.sources = evt.sources || [];
            assistantMsg.code_runs = evt.code_runs || [];
            assistantMsg.badge = evt.badge || assistantMsg.badge || "";
            assistantMsg.fallback_note = evt.fallback_note || "";
            assistantMsg.qa_note = evt.qa_note || "";
            assistantMsg.thinking_report = evt.thinking_report || "";
            assistantMsg.truncated = Boolean(evt.truncated);
            if (evt.generated_image_b64) assistantMsg.generated_image_b64 = evt.generated_image_b64;
            if (evt.generated_image_prompt) assistantMsg.generated_image_prompt = evt.generated_image_prompt;
            if (typeof evt.memory_summary === "string") state.memorySummary = evt.memory_summary;
            if (typeof evt.summarized_upto === "number") state.summarizedUpto = evt.summarized_upto;
          } else if (evt.type === "error") {
            streamError = evt.message || "Request failed.";
          }
        }
      }
    } catch (err) {
      if (err && err.name === "AbortError") {
        if (!assistantMsg.content.trim()) {
          state.messages.pop();
        } else {
          assistantMsg.badge = (assistantMsg.badge || "⚡ Next Gen AI") + " • Stopped";
        }
      } else {
        streamError = err?.message || "Connection interrupted. Please try again.";
      }
    } finally {
      delete assistantMsg._streaming;
      delete assistantMsg._statusText;
      state.abortController = null;
      setStreamingUI(false);

      if (streamError && !gotDone) {
        if (!continueMode && !assistantMsg.content.trim()) {
          assistantMsg._error = streamError;
        } else {
          assistantMsg.fallback_note = streamError;
        }
      }

      // Drop empty failed turn from saved history if aborted cleanly
      if (state.messages.length && !state.messages[state.messages.length - 1]._error) {
        persistChats();
      }
      renderAllMessages();
      el.chatInput.focus();
    }
  }

  function handleRetry() {
    if (state.streaming || state.messages.length < 2) return;
    if (state.messages[state.messages.length - 1].role === "assistant") {
      state.messages.pop();
      executeTurn({ retryMode: true });
    }
  }

  function handleContinue() {
    if (state.streaming || state.messages.length < 2) return;
    if (state.messages[state.messages.length - 1].role === "assistant") {
      executeTurn({ continueMode: true });
    }
  }

  // ==========================================
  // 9. DIRECT URL BAR, EXPORT & IMPORT
  // ==========================================
  function normalizeDirectUrl(raw) {
    const trimmed = String(raw || "").trim().replace(/[.,;:!?)\]}"']+$/, "");
    if (!trimmed) return "";
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : "https://" + trimmed;
    try {
      const u = new URL(withScheme);
      if (u.protocol !== "http:" && u.protocol !== "https:") return "";
      const host = u.hostname.toLowerCase();
      if (!host || !host.includes(".") || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
        return "BLOCKED";
      }
      if (/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(host)) {
        return "BLOCKED";
      }
      return u.toString();
    } catch (_) {
      return "";
    }
  }

  async function exportActiveChat() {
    if (!state.messages.length) {
      showToast("Nothing to export in this chat yet.");
      return;
    }
    const exportMsgs = [];
    for (const m of state.messages) {
      const out = serializeMessageForStorage(m, false);
      if (m.generated_image_media_id && !out.generated_image_b64 && mediaStore) {
        try {
          const imgBlob = await mediaStore.getItem(m.generated_image_media_id);
          if (imgBlob instanceof Blob) {
            out.generated_image_b64 = await blobToB64(imgBlob);
          }
        } catch (_) {}
      }
      exportMsgs.push(out);
    }
    const payload = {
      memory_summary: state.memorySummary,
      summarized_upto: state.summarizedUpto,
      messages: exportMsgs,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "next_gen_ai_chat.json";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  async function importChatFile(file) {
    if (!file || state.streaming) return;
    try {
      const raw = JSON.parse(await file.text());
      let loadedRaw = null;
      let loadedMem = "";
      let loadedCursor = 0;
      if (raw && typeof raw === "object" && Array.isArray(raw.messages)) {
        loadedRaw = raw.messages;
        loadedMem = String(raw.memory_summary || "").slice(0, 12000);
        loadedCursor = Number(raw.summarized_upto || 0) || 0;
      } else if (Array.isArray(raw)) {
        loadedRaw = raw;
      }
      const cleanMsgs = sanitizeMessages(loadedRaw, false);
      if (!cleanMsgs) {
        showToast("Invalid chat file format. Could not import.");
        return;
      }
      if (state.messages.length && state.activeChatId) await persistChats();
      revokeActiveObjectUrls();
      state.activeChatId = makeId();
      state.messages = cleanMsgs.map((m) => ({ ...m }));
      state.memorySummary = loadedMem;
      state.summarizedUpto = Math.max(0, Math.min(cleanMsgs.length, loadedCursor));
      await persistChats();
      renderAllMessages();
    } catch (_) {
      showToast("Could not read that JSON chat file.");
    } finally {
      el.inputImport.value = "";
    }
  }

  // ==========================================
  // 10. EVENT WIRING & BOOTSTRAP
  // ==========================================
  function autoResizeTextarea() {
    el.chatInput.style.height = "auto";
    el.chatInput.style.height = Math.min(el.chatInput.scrollHeight, 180) + "px";
  }

  function openMobileSidebar() {
    el.sidebar.classList.add("open");
    el.backdrop.classList.add("open");
  }

  function closeMobileSidebar() {
    el.sidebar.classList.remove("open");
    el.backdrop.classList.remove("open");
  }

  el.mobileMenu.addEventListener("click", openMobileSidebar);
  el.sidebarClose.addEventListener("click", closeMobileSidebar);
  el.backdrop.addEventListener("click", closeMobileSidebar);
  el.mobileNewChat.addEventListener("click", startNewChat);
  el.btnNewChat.addEventListener("click", startNewChat);

  el.btnFlash.addEventListener("click", () => selectTier("flash"));
  el.btnFlagship.addEventListener("click", () => selectTier("flagship"));

  el.slider.addEventListener("input", () => {
    state.thinkingIdx = Number(el.slider.value) || 0;
    syncTierAndSliderUI();
  });
  el.scaleItems.forEach((item) => {
    item.addEventListener("click", () => {
      state.thinkingIdx = Number(item.dataset.idx) || 0;
      syncTierAndSliderUI();
    });
  });

  el.toggleCodeExec.addEventListener("change", () => {
    if (el.toggleCodeExec.checked) {
      state.tier = "flagship";
      state.thinkingIdx = 2;
    }
    syncTierAndSliderUI();
  });

  el.starterCards.forEach((btn) => {
    btn.addEventListener("click", () => {
      const prompt = btn.dataset.prompt || "";
      if (prompt) executeTurn({ promptOverride: prompt });
    });
  });

  el.urlForm.addEventListener("submit", (e) => {
    e.preventDefault();
    if (state.streaming) return;
    const norm = normalizeDirectUrl(el.urlInput.value);
    if (!norm) {
      showToast("Enter a valid public webpage URL, including its domain.");
      return;
    }
    if (norm === "BLOCKED") {
      showToast("That address is blocked. Only public HTTP(S) webpages can be opened.");
      return;
    }
    el.urlInput.value = "";
    executeTurn({ promptOverride: `Open, read, and analyze this webpage: ${norm}` });
  });

  el.btnAttach.addEventListener("click", () => el.fileInput.click());
  el.fileInput.addEventListener("change", (e) => handleFileSelection(e.target.files));

  el.chatInput.addEventListener("input", autoResizeTextarea);
  el.chatInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      executeTurn();
    }
  });

  el.chatForm.addEventListener("submit", (e) => {
    e.preventDefault();
    executeTurn();
  });

  el.btnStop.addEventListener("click", () => {
    if (state.abortController) state.abortController.abort();
  });

  el.btnExport.addEventListener("click", exportActiveChat);
  el.inputImport.addEventListener("change", (e) => importChatFile(e.target.files[0]));

  let keyTimer = null;
  el.inputCustomKey.addEventListener("input", () => {
    state.customApiKey = el.inputCustomKey.value.trim();
    savePrefs();
    clearTimeout(keyTimer);
    keyTimer = setTimeout(refreshHealth, 400);
  });

  // Boot
  async function boot() {
    loadPrefs();
    syncTierAndSliderUI();
    await initStorageAndLoadChats();
    renderAllMessages();
    renderArchive();
    refreshHealth();
  }
  boot();
})();