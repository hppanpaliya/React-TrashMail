// The showcase never reads the origin's Storage objects, even if a visitor is signed in.
import fixtures from "./fixtures.json";

const values = new Map([
  ["lastEmailId", fixtures.inboxes[0].address],
  ["recentInboxes", JSON.stringify(fixtures.inboxes.map(inbox => inbox.address))],
]);
const storage = {
  getItem: key => values.get(String(key)) ?? null,
  setItem: (key, value) => values.set(String(key), String(value)),
  removeItem: key => values.delete(String(key)),
  clear: () => values.clear(),
};

export const getBrowserStorage = () => storage;
