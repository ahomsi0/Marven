"use client";

// A system notification, with a fallback when it can't be shown. Electron
// 42+ shows macOS notifications only for code-signed apps, and the user may
// have notifications off; then Marven bounces its Dock icon (macOS) or
// flashes its taskbar button (Windows/Linux) so a finished task isn't missed.

function requestAttention(): void {
  const api = (window as unknown as { marvenElectron?: { requestAttention?: () => void } }).marvenElectron;
  api?.requestAttention?.();
}

export function notifyUser(title: string, body: string): void {
  if (typeof window === "undefined") return;
  const show = () => {
    try {
      const n = new Notification(title, { body });
      n.onerror = requestAttention;
      n.onclick = () => window.focus();
    } catch {
      requestAttention();
    }
  };
  if (typeof Notification === "undefined" || Notification.permission === "denied") {
    requestAttention();
  } else if (Notification.permission === "granted") {
    show();
  } else {
    Notification.requestPermission()
      .then((p) => (p === "granted" ? show() : requestAttention()))
      .catch(requestAttention);
  }
}
