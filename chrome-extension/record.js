const params = new URLSearchParams(window.location.search);
const sourceTabId = Number(params.get("tabId"));
const statusEl = document.getElementById("status");
const startBtn = document.getElementById("start");

function setStatus(text) {
  statusEl.textContent = text;
}

async function runProcess() {
  startBtn.disabled = true;
  const startedAt = new Date().toISOString();
  setStatus("Running process...");

  await new Promise((resolve) => setTimeout(resolve, 1200));

  const completedAt = new Date().toISOString();
  const payload = {
    sourceTabId: Number.isFinite(sourceTabId) ? sourceTabId : null,
    startedAt,
    completedAt,
    note: "Example process completed from extension",
  };

  try {
    const response = await fetch("http://localhost:3000/api/process", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      throw new Error(`Server error: ${response.status}`);
    }

    const { processId } = await response.json();
    setStatus("Done. Opening completion page...");

    chrome.tabs.create({
      url: `http://localhost:3000/process-completed?processId=${encodeURIComponent(processId)}`,
    });
  } catch (error) {
    setStatus(`Failed: ${error instanceof Error ? error.message : "unknown error"}`);
    startBtn.disabled = false;
  }
}

startBtn.addEventListener("click", runProcess);
