import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import api from "../../api";
import WebhookDialog from "./WebhookDialog";

vi.mock("../../api", () => ({ default: { get: vi.fn(), post: vi.fn() }, isCanceled: () => false }));
vi.mock("../../context/SnackbarContext", () => ({ useSnackbar: () => vi.fn() }));

test("shows a retry summary and refreshes it after a test delivery", async () => {
  const user = userEvent.setup();
  const date = "2026-07-12T10:00:00.000Z";
  const settings = { url: "https://example.test/webhook", enabled: true, hasSecret: true, lastAttemptAt: date };
  api.get
    .mockResolvedValueOnce({ data: { ...settings, lastStatus: "failed", lastAttempts: 5, lastDeliveryKind: "email", lastError: "HTTP 503" } })
    .mockResolvedValueOnce({ data: { ...settings, lastStatus: "success", lastAttempts: 1, lastDeliveryKind: "test" } });
  api.post.mockResolvedValue({ data: { ok: true } });

  const { container } = render(<WebhookDialog open onClose={() => {}} emailId="ops+alerts@example.test" />);
  expect(await screen.findByText("Failed · 5 attempts")).toBeInTheDocument();
  expect(screen.queryByText("HTTP 503")).not.toBeInTheDocument();
  expect(container.ownerDocument.querySelector("time")).toHaveAttribute("datetime", date);

  await user.click(screen.getByRole("button", { name: "Send test" }));
  expect(await screen.findByText("Delivered · Test delivery · 1 attempt")).toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("Test delivery succeeded");
  expect(api.post).toHaveBeenCalledWith("/api/webhooks/ops%2Balerts%40example.test/test");
});
