const EventEmitter = require("node:events");
const { ObjectId } = require("mongodb");
const { getDB } = require("../../db");
const sseService = require("../../services/sseService");

jest.mock("../../db", () => ({ getDB: jest.fn() }));

const inbox = "test@example.com";
const userId = new ObjectId();
const clientOptions = { userId: userId.toString(), claims: {} };

function connection() {
  const response = new EventEmitter();
  response.writeHead = jest.fn();
  response.write = jest.fn();
  response.end = jest.fn();
  return response;
}

test("batches account checks for multiple connections and reads fresh state before each event", async () => {
  const first = connection();
  const second = connection();
  const find = jest.fn().mockReturnValue({ toArray: async () => [{ _id: userId, allowedDomains: ["example.com"] }] });
  getDB.mockReturnValue({ collection: () => ({ find }) });
  try {
    expect(sseService.addClient(inbox, first, clientOptions)).toBe(true);
    expect(sseService.addClient(inbox, second, clientOptions)).toBe(true);
    const allowed = { subject: "Allowed email" };
    await sseService.sendUpdate(inbox, allowed);
    expect(find).toHaveBeenCalledTimes(1);
    expect(find.mock.calls[0][0]).toEqual({ _id: { $in: [userId] } });
    for (const response of [first, second]) {
      expect(response.write).toHaveBeenCalledWith(`data: ${JSON.stringify(allowed)}\n\n`);
    }

    find.mockReturnValue({ toArray: async () => [] });
    await sseService.sendUpdate(inbox, { subject: "Revoked" });
    expect(find).toHaveBeenCalledTimes(2);
    expect(sseService.getClientCount()).toBe(0);
    for (const response of [first, second]) {
      expect(response.write).toHaveBeenCalledTimes(2); // greeting and allowed payload
      expect(response.end).toHaveBeenCalledTimes(1);
    }
  } finally {
    first.emit("close");
    second.emit("close");
  }
});

test("closes before writing when database authorization fails", async () => {
  const response = connection();
  const find = jest.fn().mockReturnValue({ toArray: async () => { throw Error("temporary database failure"); } });
  getDB.mockReturnValue({ collection: () => ({ find }) });
  try {
    expect(sseService.addClient(inbox, response, clientOptions)).toBe(true);
    await sseService.sendUpdate(inbox, { subject: "Must stay private" });
    expect(response.write).toHaveBeenCalledTimes(1);
    expect(response.end).toHaveBeenCalledTimes(1);
    expect(sseService.getClientCount()).toBe(0);
  } finally {
    response.emit("close");
  }
});

test("rejects admission without a session and releases a closed connection", () => {
  const response = connection();
  expect(sseService.addClient(inbox, response)).toBe(false);
  expect(sseService.addClient(inbox, response, clientOptions)).toBe(true);
  response.emit("close");
  expect(sseService.getClientCount()).toBe(0);
});
