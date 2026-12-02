function publicOrigin(value) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    const allowLocal = ["development", "test"].includes(process.env.NODE_ENV) && url.hostname === "localhost";
    if (url.origin !== value || (url.protocol !== "https:" && !(allowLocal && url.protocol === "http:"))) return null;
    return url;
  } catch {
    return null;
  }
}

module.exports = { publicOrigin };
