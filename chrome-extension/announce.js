// Injected into localhost /start pages by the extension content script.
// If the extId query param is missing, redirect to include it so the
// web app can communicate back with the extension.
(() => {
  const url = new URL(window.location.href);
  if (url.pathname !== "/start") return;
  if (url.searchParams.has("extId")) return;

  url.searchParams.set("extId", chrome.runtime.id);
  window.location.replace(url.toString());
})();
