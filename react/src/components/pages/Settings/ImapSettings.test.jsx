import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import api from "../../../api";
import ImapSettings from "./ImapSettings";

vi.mock("../../../api", () => ({
  default: { get: vi.fn(), put: vi.fn(), delete: vi.fn() },
  isCanceled: () => false,
}));

test("issues and revokes a credential for the selected owned mailbox", async () => {
  const mailbox = "private-owned@example.test";
  const shared = "private-shared@example.test";
  const endpoint = "/api/private-mailboxes/" + encodeURIComponent(mailbox) + "/imap";
  api.get.mockResolvedValueOnce({ data: [{ address: mailbox, role: "owner" }, { address: shared, role: "reader" }] });
  api.get.mockResolvedValueOnce({ data: null });
  api.put.mockResolvedValueOnce({
    data: { username: "generated-login", password: "temporary-app-password", expiresAt: "2099-01-01" },
  });
  api.delete.mockResolvedValueOnce({});
  const user = userEvent.setup();

  render(<ImapSettings server={{ host: "imap.example.test", port: 993 }} />);
  const select = await screen.findByRole("combobox", { name: "IMAP private mailbox" });
  expect(within(select).getByRole("option", { name: mailbox })).toBeInTheDocument();
  expect(within(select).queryByRole("option", { name: shared })).toBeNull();
  await user.click(await screen.findByRole("button", { name: "Create IMAP credential" }));
  expect(api.put).toHaveBeenCalledWith(endpoint);
  expect(await screen.findByText("temporary-app-password")).toBeInTheDocument();
  expect(screen.getByText("generated-login")).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Revoke IMAP credential" }));
  await screen.findByRole("button", { name: "Create IMAP credential" });
  expect(api.delete).toHaveBeenCalledWith(endpoint);
  expect(screen.queryByText("temporary-app-password")).toBeNull();
});
