// Expose the native capability only in Chatr's top-level app page.
(() => {
  if (window.top !== window || location.origin !== 'https://app.chatr-app.online') return;
  const handler = window.webkit?.messageHandlers?.visitors;
  if (handler) {
    Object.defineProperty(window, 'chatrMessageAlert', {
      value: ({ id, guestId }) => handler.postMessage({ command: 'message', id, guestId: guestId ?? '' }),
    });
    Object.defineProperty(window, 'chatrVisitorAlerts', {
      value: command => handler.postMessage(command),
    });
  }
})();
