chrome.action.onClicked.addListener((tab) => {
  const tabId = typeof tab.id === "number" ? tab.id : "";
  const url = chrome.runtime.getURL(`record.html?tabId=${tabId}`);
  chrome.tabs.create({ url });
});
