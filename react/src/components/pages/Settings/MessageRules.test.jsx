import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import api from "../../../api";
import MessageRules from "./MessageRules";

vi.mock("../../../api", () => ({
  default: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
  isCanceled: () => false,
}));

test("tests a draft, saves it, and can undo an explicit apply", async () => {
  const user = userEvent.setup();
  const base = "/api/message-rules";
  const draft = { emailId: "build@example.test", label: "Build", sender: "", subject: "success" };
  const saved = { _id: "rule-id", ...draft, enabled: true };
  const application = { batchId: "batch-id", emailId: draft.emailId, label: draft.label };
  api.get.mockResolvedValueOnce({ data: [] }).mockResolvedValueOnce({ data: null });
  api.post
    .mockResolvedValueOnce({ data: { matched: 1, scanned: 2, samples: [{ id: "sample-id", subject: "Build success", sender: "CI" }] } })
    .mockResolvedValueOnce({ data: [saved] })
    .mockResolvedValueOnce({ data: { added: 1, application } });
  api.delete.mockResolvedValue({ data: { removed: 1 } });

  render(<MessageRules />);
  const testRule = screen.getByRole("button", { name: "Test rule" });
  await waitFor(() => expect(testRule).toBeEnabled());
  await user.type(screen.getByLabelText("Inbox address"), draft.emailId);
  await user.type(screen.getByLabelText("Label to add"), draft.label);
  await user.type(screen.getByLabelText("Subject contains"), draft.subject);
  await user.click(testRule);
  expect(await screen.findByText("Build success")).toBeInTheDocument();
  expect(api.post).toHaveBeenCalledWith(`${base}/preview`, draft);
  await user.click(screen.getByRole("button", { name: "Save and enable" }));
  await user.click(await screen.findByRole("button", { name: /Apply Build rule to recent mail/ }));
  const undo = await screen.findByRole("button", { name: "Undo bulk labeling" });
  await user.click(undo);
  expect(await screen.findByText("Removed the label from 1 message.")).toBeInTheDocument();
  expect(api.delete).toHaveBeenCalledWith(`${base}/application/${application.batchId}`);
});
