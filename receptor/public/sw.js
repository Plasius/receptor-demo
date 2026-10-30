/*
 * Receptor service worker: push notifications only (no offline caching —
 * Receptor always shows live data). Payload from src/server/push/send.ts:
 * { title, body, url, tag }. Tapping a notification opens / focuses that page.
 */
self.addEventListener("push", (event) => {
  if (!event.data) return;
  let data;
  try {
    data = event.data.json();
  } catch {
    data = { title: "Receptor", body: event.data.text() };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || "Receptor", {
      body: data.body || "",
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      tag: data.tag,
      data: { url: data.url || "/telefon" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/telefon", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
      for (const w of wins) {
        if ("focus" in w) {
          w.navigate(url);
          return w.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
