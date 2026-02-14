chrome.action.onClicked.addListener(async (tab) => {
  const tabId = typeof tab.id === "number" ? tab.id : "";
  const url = chrome.runtime.getURL(`record.html?tabId=${tabId}`);
  const created = await chrome.tabs.create({
    url,
    active: true,
    pinned: true,
    index: 0,
  });

  if (typeof created.id === "number") {
    await chrome.tabs.update(created.id, { active: true, pinned: true });
  }
});
