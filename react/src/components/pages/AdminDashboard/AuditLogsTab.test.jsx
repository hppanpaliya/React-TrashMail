import { render, screen } from "@testing-library/react";
import api from "../../../api";
import AuditLogsTab from "./AuditLogsTab";

vi.mock("../../../api", () => ({ default: { get: vi.fn() } }));

test("shows audit actions and details without displaying account identifiers", async () => {
  api.get.mockResolvedValue({ data: { total: 1, logs: [{
    _id: "row-1", userId: "actor-id", role: "admin", action: "UPDATE_USER_ROLE",
    details: { targetUserId: "target-id", role: "user" }
  }] } });
  const { container } = render(<AuditLogsTab subscribeSSE={() => () => {}} />);
  await screen.findAllByText("UPDATE_USER_ROLE");

  expect(container).toHaveTextContent('"role":"user"');
  expect(container).not.toHaveTextContent(/User ID|actor-id|target-id|targetUserId/i);
});
