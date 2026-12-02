import fixtures from "./fixtures.json";

const now = Date.now();
const mailboxes = new Map();
const attachments = new Map();

for (const { address, messages } of fixtures.inboxes) {
  mailboxes.set(address, messages.map((message) => {
    const { sender, senderAddress, receivedHoursAgo, html, attachments: files = [], ...mail } = message;
    const date = new Date(now - receivedHoursAgo * 3_600_000).toISOString();
    const from = { text: `${sender} <${senderAddress}>`, value: [{ name: sender, address: senderAddress }] };
    const template = document.createElement("template");
    template.innerHTML = html || "";
    // Keep sample markup navigationally inert in the reader.
    template.content.querySelectorAll("[href], meta").forEach((element) => {
      if (element.localName === "meta") element.remove();
      else element.removeAttribute("href");
    });
    return {
      ...mail,
      emailId: address,
      date,
      from,
      html: template.innerHTML,
      htmlOriginal: html,
      headerLines: [
        { line: "From: " + from.text },
        { line: "To: " + address },
        { line: "Subject: " + message.subject },
        { line: "Date: " + new Date(date).toUTCString() },
      ],
      attachments: files.map(({ content, ...file }) => {
        const directory = address + ":" + message._id;
        attachments.set(`/api/attachment/${encodeURIComponent(directory)}/${encodeURIComponent(file.filename)}`, { ...file, content });
        return { ...file, directory };
      }),
    };
  }));
}

function list(messages, params) {
  const { page = 1, limit = 50, search = "", filter, label, sortBy, sortOrder } = params;
  const query = search.toLowerCase();
  const rows = messages.filter(message =>
    (filter !== "read" || message.readStatus === true) &&
    (filter !== "unread" || message.readStatus !== true) &&
    (!label || message.labels?.some(item => item.toLowerCase() === label.toLowerCase())) &&
    [message.from.text, message.subject, message.text].some(value => value?.toLowerCase().includes(query))
  );
  const sortValue = message => sortBy === "from" ? message.from.text : message[sortBy] || message.date;
  const direction = sortOrder === "asc" ? 1 : -1;
  rows.sort((a, b) => direction * sortValue(a).localeCompare(sortValue(b)) || b.date.localeCompare(a.date));
  return {
    data: rows.slice((page - 1) * limit, page * limit),
    headers: { "x-total-count": rows.length, "x-total-pages": Math.ceil(rows.length / limit) },
  };
}

const readOnly = () => { throw new Error("Only sample mail is available in the demo"); };

export const isCanceled = (error) => error?.name === "AbortError";
export const serviceUrl = readOnly;
export const openSSE = readOnly;

export default {
  async get(path, { params = {}, signal } = {}) {
    signal?.throwIfAborted();
    const [, , endpoint, key, id, ...rest] = path.split("/");
    if (endpoint === "emails-list") return list(mailboxes.get(decodeURIComponent(key)) || [], params);
    if (endpoint === "email" && id && rest.length === 0) {
      const message = (mailboxes.get(decodeURIComponent(key)) || []).find(item => item._id === id);
      return { data: message ? [message] : [] };
    }
    const file = attachments.get(path);
    if (file) return { data: new Blob([file.content], { type: file.contentType }) };
    return readOnly();
  },
  delete: readOnly,
  post: readOnly,
  put: readOnly,
  request: readOnly,
};
