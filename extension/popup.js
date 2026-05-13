const els = {
  statusText: document.querySelector("#statusText"),
  state: document.querySelector("#state"),
  generalPrompt: document.querySelector("#generalPrompt"),
  jsonPrompt: document.querySelector("#jsonPrompt"),
  copyGeneral: document.querySelector("#copyGeneral"),
  copyJson: document.querySelector("#copyJson"),
  copyAll: document.querySelector("#copyAll"),
  endpoint: document.querySelector("#endpoint"),
  saveEndpoint: document.querySelector("#saveEndpoint"),
  endpointMessage: document.querySelector("#endpointMessage"),
  historyList: document.querySelector("#historyList"),
  clearHistory: document.querySelector("#clearHistory")
};

let currentState = null;
let historyEntries = [];

document.addEventListener("DOMContentLoaded", () => {
  bindEvents();
  void refresh();
});

function bindEvents() {
  els.copyGeneral.addEventListener("click", () => copyText(els.generalPrompt.value, "已复制通用版。"));
  els.copyJson.addEventListener("click", () => copyText(els.jsonPrompt.value, "已复制 JSON 版。"));
  els.copyAll.addEventListener("click", () => {
    const combined = `通用版\n${els.generalPrompt.value}\n\nJSON 版\n${els.jsonPrompt.value}`;
    void copyText(combined.trim(), "已复制全部。");
  });

  els.saveEndpoint.addEventListener("click", async () => {
    const response = await chrome.runtime.sendMessage({ type: "SAVE_ENDPOINT", endpoint: els.endpoint.value });
    els.endpointMessage.textContent = response.ok ? "代理地址已保存。" : response.message;
  });

  els.clearHistory.addEventListener("click", async () => {
    await chrome.runtime.sendMessage({ type: "CLEAR_HISTORY" });
    await refresh();
  });
}

async function refresh() {
  const state = await chrome.runtime.sendMessage({ type: "GET_STATE" });
  currentState = state.current;
  historyEntries = state.history || [];
  els.endpoint.value = state.endpoint || "";
  renderCurrent(currentState);
  renderHistory(historyEntries);
}

function renderCurrent(current) {
  els.state.className = "state";
  if (!current) {
    els.statusText.textContent = "在网页图片上右键开始。";
    els.state.textContent = "尚未生成提示词。";
    renderResult(null);
    return;
  }

  if (current.status === "loading") {
    els.statusText.textContent = "正在反推提示词...";
    els.state.textContent = "图片已发送到服务端代理，等待模型返回。";
    renderResult(null);
    return;
  }

  if (current.status === "error") {
    els.statusText.textContent = "生成失败";
    els.state.classList.add("error");
    els.state.textContent = current.message || "反推失败，请稍后再试。";
    renderResult(null);
    return;
  }

  els.statusText.textContent = "最近一次结果";
  els.state.classList.add("success");
  els.state.textContent = formatSource(current);
  renderResult(current);
}

function renderResult(result) {
  els.generalPrompt.value = result?.general_prompt || "";
  els.jsonPrompt.value = result?.json_prompt ? JSON.stringify(result.json_prompt, null, 2) : "";
}

function renderHistory(history) {
  els.historyList.textContent = "";
  if (history.length === 0) {
    const empty = document.createElement("p");
    empty.className = "history-meta";
    empty.textContent = "暂无历史记录。";
    els.historyList.append(empty);
    return;
  }

  for (const entry of history) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "history-item";
    item.innerHTML = `<span class="history-title"></span><span class="history-meta"></span>`;
    item.querySelector(".history-title").textContent = entry.general_prompt || "未命名结果";
    item.querySelector(".history-meta").textContent = new Date(entry.created_at).toLocaleString();
    item.addEventListener("click", () => {
      currentState = { status: "success", ...entry };
      renderCurrent(currentState);
    });
    els.historyList.append(item);
  }
}

async function copyText(text, message) {
  if (!text) {
    els.state.textContent = "没有可复制的内容。";
    return;
  }
  await navigator.clipboard.writeText(text);
  els.state.className = "state success";
  els.state.textContent = message;
}

function formatSource(current) {
  const source = current.source || {};
  const size = source.width && source.height ? `${source.width} x ${source.height}` : "尺寸未知";
  return `${size} · ${source.page_url || source.image_url || "来源未知"}`;
}
