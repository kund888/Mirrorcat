const MENU_ID = "reverse-image-prompt";
const DEFAULT_ENDPOINT = "http://localhost:8787/api/reverse-prompt";
const HISTORY_LIMIT = 20;

chrome.runtime.onInstalled.addListener(async () => {
  chrome.contextMenus.create({
    id: MENU_ID,
    title: "反推图片提示词",
    contexts: ["image"]
  });

  const { endpoint } = await chrome.storage.local.get("endpoint");
  if (!endpoint) {
    await chrome.storage.local.set({ endpoint: DEFAULT_ENDPOINT });
  }
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_ID || !info.srcUrl || !tab?.id) return;
  void handleReversePrompt(info, tab);
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "GET_STATE") {
    getPopupState().then(sendResponse);
    return true;
  }

  if (message?.type === "CLEAR_HISTORY") {
    chrome.storage.local.set({ history: [] }).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message?.type === "SAVE_ENDPOINT") {
    chrome.storage.local
      .set({ endpoint: normalizeEndpoint(message.endpoint) })
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, message: error.message }));
    return true;
  }

  return false;
});

async function handleReversePrompt(info, tab) {
  const source = {
    image_url: info.srcUrl,
    page_url: info.pageUrl || tab.url || "",
    width: 0,
    height: 0
  };

  await chrome.storage.local.set({
    current: {
      status: "loading",
      source,
      started_at: new Date().toISOString()
    }
  });

  try {
    const metadata = await readImageMetadata(tab.id, info.srcUrl);
    const body = {
      image_url: info.srcUrl,
      page_url: source.page_url,
      width: metadata.width || 0,
      height: metadata.height || 0,
      context: {
        alt: metadata.alt || "",
        title: metadata.title || "",
        page_title: tab.title || "",
        nearby_text: metadata.nearby_text || ""
      }
    };

    const result = await requestReversePrompt(body);
    const entry = {
      id: crypto.randomUUID(),
      created_at: new Date().toISOString(),
      ...result
    };

    await saveSuccess(entry);
  } catch (error) {
    await chrome.storage.local.set({
      current: {
        status: "error",
        message: readableError(error),
        source,
        ended_at: new Date().toISOString()
      }
    });
  }
}

async function readImageMetadata(tabId, srcUrl) {
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId },
      func: findImageMetadata,
      args: [srcUrl]
    });
    return result?.result || {};
  } catch {
    return {};
  }
}

function findImageMetadata(srcUrl) {
  const candidates = Array.from(document.images);
  const image = candidates.find((img) => img.currentSrc === srcUrl || img.src === srcUrl);
  if (!image) return {};

  const parentText = image.closest("figure, article, section, div")?.innerText || "";
  return {
    width: image.naturalWidth || image.width || 0,
    height: image.naturalHeight || image.height || 0,
    alt: image.alt || "",
    title: image.title || image.getAttribute("aria-label") || "",
    nearby_text: parentText.replace(/\s+/g, " ").trim().slice(0, 500)
  };
}

async function requestReversePrompt(body) {
  const { endpoint = DEFAULT_ENDPOINT } = await chrome.storage.local.get("endpoint");
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.message || `服务端返回 ${response.status}`);
  }
  return payload;
}

async function saveSuccess(entry) {
  const { history = [] } = await chrome.storage.local.get("history");
  const nextHistory = [entry, ...history].slice(0, HISTORY_LIMIT);
  await chrome.storage.local.set({
    current: {
      status: "success",
      ...entry
    },
    history: nextHistory
  });
}

async function getPopupState() {
  const { current = null, history = [], endpoint = DEFAULT_ENDPOINT } = await chrome.storage.local.get([
    "current",
    "history",
    "endpoint"
  ]);
  return { current, history, endpoint };
}

function normalizeEndpoint(endpoint) {
  const value = String(endpoint || "").trim();
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("代理地址必须是 HTTP 或 HTTPS。");
  }
  return url.toString();
}

function readableError(error) {
  const message = error?.message || "";
  if (message.includes("Failed to fetch")) return "无法连接服务端代理，请确认代理服务已启动。";
  return message || "反推失败，请稍后再试。";
}
