// Private mail, login responses, watch pairing URLs and feed credentials stay out of Cache Storage.
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.mode !== "navigate" || event.request.method !== "GET" || url.origin !== self.location.origin ||
      !/^\/(?:$|(?:login|signup|generate|inbox|all|admin|settings)(?:\/|$))/.test(url.pathname)) return;
  event.respondWith(fetch(event.request).catch(() => new Response(
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>React Trash Mail offline</title><main><h1>You’re offline</h1><p>Reconnect to read your inbox.</p><a href="">Try again</a></main></html>',
    { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } }
  )));
});

self.addEventListener("push", (event) => {
  let message = {};
  try { message = event.data?.json() || {}; } catch { /* Show a generic notification. */ }
  if (message?.type === "device-test") {
    event.waitUntil(self.registration.showNotification("React Trash Mail test notification", {
      body: "Notifications are working on this device.", icon: "/logo192.png", data: { path: "/" }
    }));
    return;
  }
  const inbox = typeof message?.inbox === "string" ? message.inbox : "";
  const path = inbox ? "/inbox/" + encodeURIComponent(inbox) : "/";
  event.waitUntil(self.registration.showNotification("New mail", {
    body: "Open React Trash Mail to read your message.", icon: "/logo192.png",
    data: { path: /^[a-f\d]{24}$/i.test(message?.messageId) ? path + "/" + message.messageId : path }
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const path = event.notification.data?.path || "/";
  event.waitUntil(self.clients.openWindow(path.startsWith("/inbox/") ? path : "/"));
});
