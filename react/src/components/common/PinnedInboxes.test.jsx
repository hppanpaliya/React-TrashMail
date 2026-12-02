import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import api from "../../api";
import PinnedInboxes from "./PinnedInboxes";

vi.mock("../../api", () => ({ default: { get: vi.fn(), put: vi.fn(), delete: vi.fn() }, isCanceled: () => false }));
vi.mock("../../context/AuthContext", () => ({ useAuth: () => ({ token: "test-token" }) }));

test("names, opens, renames, and removes a pinned inbox", async () => {
  const user = userEvent.setup();
  const address = "receipt+ops@example.test";
  const resource = "/api/pinned-inboxes/receipt%2Bops%40example.test";
  api.get.mockResolvedValue({ data: [] });
  api.put
    .mockResolvedValueOnce({ data: [{ address, name: "Receipts" }] })
    .mockResolvedValueOnce({ data: [{ address, name: "Operations" }] });
  api.delete.mockResolvedValue({ data: [] });
  render(<MemoryRouter><PinnedInboxes address={address} /></MemoryRouter>);

  const pin = screen.getByRole("button", { name: "Pin this address" });
  await waitFor(() => expect(pin).toBeEnabled());
  await user.click(pin);
  await user.type(screen.getByLabelText("Name (optional)"), "Receipts");
  await user.click(screen.getByRole("button", { name: "Pin inbox" }));
  expect(await screen.findByRole("link", { name: /Receipts/ })).toHaveAttribute("href", "/inbox/receipt%2Bops%40example.test");
  expect(api.put).toHaveBeenCalledWith(resource, { name: "Receipts" });
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

  await user.click(screen.getByRole("button", { name: `Edit pin for ${address}` }));
  const field = screen.getByLabelText("Name (optional)");
  await user.clear(field);
  await user.type(field, "Operations");
  await user.click(screen.getByRole("button", { name: "Save name" }));
  expect(await screen.findByRole("link", { name: /Operations/ })).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

  await user.click(screen.getByRole("button", { name: "Edit current pin" }));
  await user.click(screen.getByRole("button", { name: "Unpin" }));
  await waitFor(() => expect(screen.queryByRole("link", { name: /Operations/ })).not.toBeInTheDocument());
  expect(api.delete).toHaveBeenCalledWith(resource);
});
