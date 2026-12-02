import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import api from "../../api";
import PushButton from "./PushButton";

vi.mock("../../api", () => ({ default: { post: vi.fn() } }));

const inbox = "alerts@example.test";
const endpoint = "https://web.push.apple.com/test-device";
const route = "/api/push/" + encodeURIComponent(inbox);

function browserSubscription(subscription) {
  const permission = vi.fn();
  const subscribe = vi.fn();
  const getSubscription = vi.fn().mockResolvedValue(subscription);
  vi.stubGlobal("Notification", { requestPermission: permission });
  vi.stubGlobal("PushManager", function PushManager() {});
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { ready: Promise.resolve({ pushManager: { getSubscription, subscribe } }) },
  });
  return { permission, subscribe };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  delete navigator.serviceWorker;
});

test("requests a test using only the existing device endpoint", async () => {
  const { permission, subscribe } = browserSubscription({ endpoint });
  api.post.mockResolvedValueOnce({ data: { publicKey: "test", subscribed: true } }).mockResolvedValueOnce({});
  render(<PushButton emailId={inbox} />);

  await userEvent.click(await screen.findByRole("button", { name: "Test notifications on this device" }));
  expect(api.post).toHaveBeenCalledWith(route + "/test", { endpoint });
  expect(permission).not.toHaveBeenCalled();
  expect(subscribe).not.toHaveBeenCalled();
});

test("only shows the test action on a subscribed device", async () => {
  browserSubscription(null);
  api.post.mockResolvedValueOnce({ data: { publicKey: "test", subscribed: false } });
  render(<PushButton emailId={inbox} />);
  await screen.findByRole("button", { name: "Notify me for this inbox" });
  expect(screen.queryByRole("button", { name: "Test notifications on this device" })).toBeNull();
});
