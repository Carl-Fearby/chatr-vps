// Expose the native capability only in Chatr's top-level app page.
(() => {
  if (window.top !== window || location.origin !== 'https://app.chatr-app.online') return;
  const handler = window.webkit?.messageHandlers?.visitors;
  if (handler) {
    Object.defineProperty(window, 'chatrVisitorAlerts', {
      value: command => handler.postMessage(command),
    });
  }
})();
