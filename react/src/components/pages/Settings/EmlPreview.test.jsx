import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import api from "../../../api";
import EmlPreview from "./EmlPreview";

vi.mock("../../../api", () => ({
  default: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
  isCanceled: () => false,
}));

test("saves only after explicit opt-in, reopens the saved preview, and deletes it", async () => {
  const user = userEvent.setup();
  const inbox = "/api/eml-preview/test-inbox";
  const message = { id: "test-id", subject: "Fixture", from: "sender@example.test", text: "Saved body" };
  api.get.mockImplementation(async (path) => ({ data: path === inbox ? [] : message }));
  api.post.mockImplementation(async (path) => (path === inbox ? { data: message, status: 201 } : { data: message }));
  api.delete.mockResolvedValue({ status: 204 });
  render(<EmlPreview />);

  const file = new File(["Subject: Fixture\r\n\r\nSaved body"], "fixture.eml", { type: "message/rfc822" });
  const input = screen.getByLabelText(".eml file");
  await user.upload(input, file);
  expect(input.files).toHaveLength(1);
  fireEvent.submit(input.form);
  expect(api.post.mock.calls.map(([path]) => path)).toEqual(["/api/eml-preview"]);
  await user.click(await screen.findByRole("button", { name: "Save to my test inbox" }));
  expect(api.post.mock.calls[1]).toEqual([inbox, file, expect.objectContaining({ headers: { "Content-Type": "message/rfc822" } })]);
  await user.click(await screen.findByRole("button", { name: "Clear file" }));
  await user.click(screen.getByRole("button", { name: "Fixture" }));
  expect(await screen.findByText("Saved body")).toBeInTheDocument();
  expect(api.get).toHaveBeenCalledWith(`${inbox}/test-id`, expect.anything());
  await user.click(screen.getByRole("button", { name: "Delete Fixture" }));
  expect(await screen.findByText("No saved test messages.")).toBeInTheDocument();
  expect(screen.queryByText("Saved body")).not.toBeInTheDocument();
});
