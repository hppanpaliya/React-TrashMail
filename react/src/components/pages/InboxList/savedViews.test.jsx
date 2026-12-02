import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import api from "../../../api";
import { downloadBlob } from "../../../utils/download";
import { AuthProvider, useAuth } from "../../../context/AuthContext";
import AllEmailList from "../AllEmailList";
import InboxList from "./index";

vi.mock("../../../api", () => ({
  default: { get: vi.fn(), post: vi.fn() },
  isCanceled: () => false,
  setUnauthorizedHandler: vi.fn(),
}));
vi.mock("../../../utils/download", () => ({ downloadBlob: vi.fn() }));
vi.mock("../../../sse", () => ({ openSSE: () => () => {} }));
vi.mock("../../../context/SnackbarContext", () => ({ useSnackbar: () => vi.fn() }));

const inbox = "/inbox/receipts@example.test";
const inboxApi = "/api/emails-list/receipts%40example.test";
const savedViewsLabel = "Saved views (this device)";

function SignedInLists() {
  const { loading, user, login, logout } = useAuth();
  const { pathname, search } = useLocation();
  if (loading) return null;
  if (!user) return (
    <>
      <button onClick={() => login("first-account", "test")}>Sign in as first account</button>
      <button onClick={() => login("second-account", "test")}>Sign in as second account</button>
    </>
  );

  return (
    <>
      <span data-testid="location">{pathname}{search}</span>
      <button onClick={logout}>Sign out</button>
      <Link to={inbox}>Receipts inbox</Link>
      <Link to="/inbox/other@example.test">Other inbox</Link>
      <Link to="/all">All Mail</Link>
      <Routes key={pathname}>
        <Route path="/inbox/:emailId" element={<InboxList />} />
        <Route path="/all" element={<AllEmailList />} />
      </Routes>
    </>
  );
}

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

test("saves and applies mailbox settings from page one and isolates presets across accounts and mailboxes", async () => {
  const user = userEvent.setup();
  localStorage.setItem("token", "first-account");
  vi.stubGlobal("scrollTo", vi.fn());
  vi.stubGlobal("fetch", vi.fn(async (url, options) => {
    const body = url.endsWith("/api/auth/login")
      ? { token: JSON.parse(options.body).username }
      : { _id: options.headers["x-auth-token"], role: "admin" };
    return { ok: true, json: async () => body };
  }));
  api.get.mockImplementation(async (path) => path.startsWith("/api/emails-list/") || path === "/api/all-emails"
    ? { data: [], headers: { "x-total-count": "70", "x-total-pages": "2" } }
    : { data: {}, headers: {} });

  render(<MemoryRouter initialEntries={[inbox]}><AuthProvider><SignedInLists /></AuthProvider></MemoryRouter>);

  await user.type(await screen.findByRole("searchbox", { name: "Search emails" }), "order #42");
  await user.selectOptions(screen.getByRole("combobox", { name: "Filter" }), "unread");
  await user.selectOptions(screen.getByRole("combobox", { name: "Sort by" }), "subject-asc");
  await user.click(screen.getByText(savedViewsLabel));
  await user.type(screen.getByRole("textbox", { name: "View name" }), "Unread orders");
  await user.click(screen.getByRole("button", { name: "Save view" }));

  await user.click(screen.getByRole("link", { name: "Other inbox" }));
  await user.click(screen.getByText(savedViewsLabel));
  expect(screen.queryByRole("button", { name: "Unread orders" })).not.toBeInTheDocument();

  await user.click(screen.getByRole("link", { name: "All Mail" }));
  await user.click(screen.getByText(savedViewsLabel));
  expect(screen.queryByRole("button", { name: "Unread orders" })).not.toBeInTheDocument();
  await user.type(screen.getByRole("textbox", { name: "View name" }), "All messages preset");
  await user.click(screen.getByRole("button", { name: "Save view" }));

  await user.click(screen.getByRole("link", { name: "Receipts inbox" }));
  await user.click(screen.getByText(savedViewsLabel));
  expect(screen.queryByRole("button", { name: "All messages preset" })).not.toBeInTheDocument();
  await user.click(await screen.findByRole("button", { name: "Page 2" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Page 2" })).toHaveAttribute("aria-current", "page"));
  const search = screen.getByRole("searchbox", { name: "Search emails" });
  fireEvent.change(search, { target: { value: "pending search" } });
  api.get.mockClear();
  await user.click(screen.getByRole("button", { name: "Unread orders" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Page 1" })).toHaveAttribute("aria-current", "page"));
  expect(api.get.mock.calls.filter(([path]) => path === inboxApi)).toEqual([
    [inboxApi, expect.objectContaining({
      params: { page: 1, limit: 50, search: "order #42", filter: "unread", sortBy: "subject", sortOrder: "asc" },
    })],
  ]);
  expect(search).toHaveValue("order #42");
  expect(screen.getByRole("combobox", { name: "Filter" })).toHaveValue("unread");
  expect(screen.getByRole("combobox", { name: "Sort by" })).toHaveValue("subject-asc");
  expect(screen.getByTestId("location").textContent).toBe(inbox);

  await user.click(screen.getByRole("button", { name: "Sign out" }));
  expect(screen.queryByText(savedViewsLabel)).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Sign in as second account" }));
  await user.click(await screen.findByText(savedViewsLabel));
  expect(screen.queryByRole("button", { name: "Unread orders" })).not.toBeInTheDocument();
  expect(screen.getByRole("searchbox", { name: "Search emails" })).toHaveValue("");

  await user.click(screen.getByRole("button", { name: "Sign out" }));
  await user.click(screen.getByRole("button", { name: "Sign in as first account" }));
  await user.click(await screen.findByText(savedViewsLabel));
  expect(screen.getByRole("button", { name: "Unread orders" })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Remove saved view Unread orders" }));
  await user.click(screen.getByRole("link", { name: "Other inbox" }));
  await user.click(screen.getByRole("link", { name: "Receipts inbox" }));
  await user.click(screen.getByText(savedViewsLabel));
  expect(screen.queryByRole("button", { name: "Unread orders" })).not.toBeInTheDocument();
});

test("exports only checked messages and preserves the export-recent action", async () => {
  const user = userEvent.setup();
  const archive = new Blob(["mail archive"]);
  const exportPath = "/api/emails/receipts%40example.test/export";
  localStorage.setItem("token", "first-account");
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ _id: "first-account", role: "user" }) })));
  api.get.mockImplementation(async (path) => {
    if (path === exportPath) return { data: archive, headers: {} };
    if (path === inboxApi) return {
      data: [{ _id: "first", subject: "First email" }, { _id: "second", subject: "Second email" }],
      headers: { "x-total-count": "2", "x-total-pages": "1" },
    };
    return { data: {}, headers: {} };
  });
  api.post.mockResolvedValue({ data: archive, headers: {} });
  render(<MemoryRouter initialEntries={[inbox]}><AuthProvider><SignedInLists /></AuthProvider></MemoryRouter>);

  await user.click(await screen.findByRole("checkbox", { name: "Select Second email" }));
  expect(screen.getByRole("checkbox", { name: "Select First email" })).not.toBeChecked();
  await user.click(screen.getByRole("button", { name: "Export selected as mbox" }));
  expect(api.post).toHaveBeenCalledWith(exportPath, { ids: ["second"] }, { responseType: "blob" });
  expect(downloadBlob).toHaveBeenCalledWith(archive, "receipts@example.test.mbox");
  await user.click(screen.getByRole("button", { name: "Clear selection" }));
  expect(screen.queryByRole("button", { name: "Export selected as mbox" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Export inbox as mbox" }));
  expect(api.get).toHaveBeenCalledWith(exportPath, { responseType: "blob" });
});
