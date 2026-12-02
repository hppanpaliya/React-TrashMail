import { adminRequest, demoConfig, subscribeAdmin } from "./admin";
import { mailboxes, mailRequest } from "./mail";
import { settingsRequest } from "./settings";

export const isCanceled = error => error?.name === "AbortError";
export const openSSE = (path, { onData } = {}) =>
  path === "/api/admin/sse/logs" ? subscribeAdmin(onData) : () => {};

export function serviceUrl(path) {
  const base = new URL(import.meta.env.BASE_URL, window.location.origin);
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//")) throw new Error("Invalid showcase path");
  if (path.startsWith(base.pathname)) return new URL(path, base).href;
  return base.href + "#" + path;
}

async function request(method, url, body, options = {}) {
  options.signal?.throwIfAborted();
  const parsed = new URL(url, "https://showcase.invalid");
  if (parsed.origin !== "https://showcase.invalid" || !parsed.pathname.startsWith("/api/")) throw new Error("Unknown showcase URL");
  const path = parsed.pathname;
  const verb = method.toLowerCase();
  const config = { ...options, params: { ...Object.fromEntries(parsed.searchParams), ...options.params }, mailboxes };
  if (verb === "get" && path === "/api/config") return { data: demoConfig(), headers: {} };
  for (const handler of [adminRequest, settingsRequest, mailRequest]) {
    const result = await handler(verb, path, body, config, mailboxes);
    if (result !== undefined) return result;
  }
  throw Object.assign(new Error("Unsupported demo action: " + verb + " " + path), { response: { status: 404, data: { message: "This demo action is unavailable." } } });
}

export default {
  get: (url, config) => request("get", url, null, config),
  delete: (url, config) => request("delete", url, config?.data, config),
  post: (url, data, config) => request("post", url, data, config),
  put: (url, data, config) => request("put", url, data, config),
  patch: (url, data, config) => request("patch", url, data, config),
  request: config => request(config.method || "get", config.url, config.data, config),
};
