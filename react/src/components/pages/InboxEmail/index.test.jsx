import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import api from "../../../api";
import { downloadBlob } from "../../../utils/download";
import InboxEmail from "./index";
import AllEmailList from "../AllEmailList";
import InboxList from "../InboxList";

const { mailListHistory } = vi.hoisted(() => ({ mailListHistory: new Map() }));
vi.mock("../../../api", () => ({ default: { get: vi.fn() }, isCanceled: () => false }));
vi.mock("../../../sse", () => ({ openSSE: () => () => {} }));
vi.mock("../../../context/AuthContext", () => ({ useAuth: () => ({ token: "test-token", mailListHistory }) }));
vi.mock("../../../context/SnackbarContext", () => ({ useSnackbar: () => vi.fn() }));
vi.mock("../../../utils/download", () => ({ downloadBlob: vi.fn() }));

beforeEach(() => {
  vi.stubGlobal("scrollTo", vi.fn());
});

afterEach(() => {
  mailListHistory.clear();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function HistoryControls() {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  return (
    <>
      <span data-testid="location">{pathname}{search}</span>
      <button onClick={() => navigate(-1)}>Browser Back</button>
    </>
  );
}

test.each([
  ["/all", "/api/all-emails", "Back to All Mail"],
  ["/inbox/inbox@example.test", "/api/emails-list/inbox%40example.test", "Browser Back"],
])("restores search, filter, sort, page and scroll when returning to %s", async (listPath, apiPath, backName) => {
  const user = userEvent.setup();
  const email = { _id: "message", emailId: "inbox@example.test", subject: "Receipt for order", text: "Message" };
  api.get.mockImplementation((path) => Promise.resolve({
    data: [email],
    headers: path === apiPath ? { "x-total-count": "110", "x-total-pages": "3" } : {},
  }));

  render(
    <MemoryRouter initialEntries={[listPath]}>
      <HistoryControls />
      <Routes>
        <Route path="/all" element={<AllEmailList />} />
        <Route path="/inbox/:emailId" element={<InboxList />} />
        <Route path="/inbox/:emailId/:email_id" element={<InboxEmail />} />
      </Routes>
    </MemoryRouter>,
  );

  await screen.findByRole("link", { name: /Receipt for order/ });
  await user.type(screen.getByRole("searchbox", { name: "Search emails" }), "receipt");
  await user.selectOptions(screen.getByRole("combobox", { name: "Filter" }), "unread");
  await user.selectOptions(screen.getByRole("combobox", { name: "Sort by" }), "date-asc");
  await waitFor(() => expect(api.get).toHaveBeenLastCalledWith(apiPath, expect.objectContaining({
    params: expect.objectContaining({ page: 1, search: "receipt", filter: "unread", sortOrder: "asc" }),
  })));
  await user.click(await screen.findByRole("button", { name: "Page 2" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Page 2" })).toHaveAttribute("aria-current", "page"));

  vi.stubGlobal("scrollY", 510);
  await user.click(screen.getByRole("link", { name: /Receipt for order/ }));
  await screen.findByRole("heading", { name: "Receipt for order" });
  await user.click(screen.getByRole(backName === "Browser Back" ? "button" : "link", { name: backName }));

  expect(await screen.findByRole("link", { name: /Receipt for order/ })).toBeInTheDocument();
  expect(screen.getByTestId("location").textContent).toBe(listPath);
  expect(screen.getByRole("searchbox", { name: "Search emails" })).toHaveValue("receipt");
  expect(screen.getByRole("combobox", { name: "Filter" })).toHaveValue("unread");
  expect(screen.getByRole("combobox", { name: "Sort by" })).toHaveValue("date-asc");
  expect(screen.getByRole("button", { name: "Page 2" })).toHaveAttribute("aria-current", "page");
  expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 510, behavior: "instant" });
  expect(api.get).toHaveBeenLastCalledWith(apiPath, expect.objectContaining({
    params: { page: 2, limit: 50, search: "receipt", filter: "unread", sortBy: "date", sortOrder: "asc" },
  }));
});

function renderMessage() {
  return render(
    <MemoryRouter initialEntries={["/inbox/inbox@example.test/message-id"]}>
      <Routes>
        <Route path="/inbox/:emailId/:email_id" element={<InboxEmail />} />
      </Routes>
    </MemoryRouter>,
  );
}

test("isolates email HTML and only allows remote images after opt-in", async () => {
  const html = '<table><tr><td><img src="https://images.example.test/logo.png"></td></tr></table>';
  api.get.mockResolvedValue({ data: [{ html, htmlOriginal: html, text: "Plain text" }] });
  renderMessage();

  const frame = await screen.findByTitle("Email content");
  expect(frame.getAttribute("sandbox").split(" ")).not.toContain("allow-scripts");
  expect(frame.getAttribute("sandbox").split(" ")).not.toContain("allow-same-origin");
  expect(frame.getAttribute("srcdoc")).toContain("img-src data:;");
  expect(frame.getAttribute("srcdoc")).toContain(html);

  fireEvent.click(screen.getByRole("button", { name: "Show remote images" }));
  expect(frame.getAttribute("srcdoc")).toContain("img-src data: https: http:;");
  fireEvent.click(screen.getByRole("button", { name: "Hide remote images" }));
  expect(frame.getAttribute("srcdoc")).toContain("img-src data:;");
});

test("explains available and unresolved inline images without loading remote images", async () => {
  const html = '<img src="https://images.example.test/private"><img src="data:image/png;base64,AA=="><img alt="Missing">';
  api.get.mockResolvedValue({ data: [{ html, htmlOriginal: html, imageDetails: { remote: true, inline: 1, unresolved: 1 } }] });
  renderMessage();

  const frame = await screen.findByTitle("Email content");
  await userEvent.click(screen.getByText("Image details"));
  await waitFor(() => expect(screen.getByText("Remote images are blocked for privacy.")).toBeVisible());
  expect(screen.getByText("Remote images are blocked for privacy.")).toBeVisible();
  expect(screen.getByText("1 CID image reference could not be resolved.")).toBeVisible();
  expect(screen.getByText("1 embedded image is available.")).toBeVisible();
  expect(frame.getAttribute("srcdoc")).toContain("img-src data:;");
  expect(api.get).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Show remote images" }));
  expect(screen.queryByText("Remote images are blocked for privacy.")).not.toBeInTheDocument();
  expect(screen.getByText("1 embedded image is available.")).toBeVisible();
});

test("starts a short message in a compact reader and lets the user expand it", async () => {
  api.get.mockResolvedValue({ data: [{ html: '<p>Sign-in requested</p><p>Enter code <b>123456</b> to continue.</p>' }] });
  renderMessage();

  const frame = await screen.findByTitle("Email content");
  const source = frame.getAttribute("srcdoc");
  expect(frame).toHaveClass("h-44");
  expect(screen.queryByText("Image details")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Show remote images" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Expand reader", expanded: false }));
  expect(screen.getByRole("button", { name: "Reduce reader height", expanded: true })).toBeInTheDocument();
  expect(frame).not.toHaveClass("h-44");
  expect(frame.getAttribute("srcdoc")).toBe(source);
});

test("All Mail opens the envelope recipient with Enter and returns to All Mail", async () => {
  const user = userEvent.setup();
  const email = {
    _id: "message",
    emailId: "hidden+tag@example.test",
    to: { value: [{ address: "visible@example.test" }] },
    subject: "Private delivery",
    text: "Message text",
  };
  api.get.mockImplementation((path) => Promise.resolve({
    data: [email],
    headers: path === "/api/all-emails" ? { "x-total-count": "1", "x-total-pages": "1" } : {},
  }));
  render(
    <MemoryRouter initialEntries={["/all"]}>
      <Routes>
        <Route path="/all" element={<AllEmailList />} />
        <Route path="/inbox/:emailId/:email_id" element={<InboxEmail />} />
      </Routes>
    </MemoryRouter>,
  );
  const row = await screen.findByRole("link", { name: /Private delivery/ });
  expect(row).toHaveAttribute("href", "/inbox/hidden%2Btag%40example.test/message");
  row.focus();
  await user.tab();
  expect(screen.getByRole("button", { name: "Delete Private delivery" })).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  expect(api.get).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  row.focus();
  await user.keyboard("{Enter}");
  expect(await screen.findByRole("heading", { name: "Private delivery" })).toHaveFocus();
  expect(screen.getByText("Unknown sender")).toBeInTheDocument();
  expect(screen.getByText("Delivered to")).toBeInTheDocument();
  expect(screen.getByText("hidden+tag@example.test")).toBeInTheDocument();
  expect(api.get).toHaveBeenLastCalledWith("/api/email/hidden%2Btag%40example.test/message", expect.any(Object));
  await user.click(screen.getByRole("link", { name: "Back to All Mail" }));
  expect(await screen.findByRole("heading", { name: "All Mail" })).toBeInTheDocument();
});

test("preserves line breaks when the message only has plain text", async () => {
  api.get.mockResolvedValue({ data: [{ text: "First line\nSecond line" }] });
  renderMessage();

  const body = await screen.findByText(/First line/);
  expect(body.tagName).toBe("PRE");
  expect(body.textContent).toBe("First line\nSecond line");
  expect(screen.getByRole("button", { name: "Text", pressed: true })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "HTML", exact: true })).not.toBeInTheDocument();
  expect(screen.queryByTitle("Email content")).not.toBeInTheDocument();
});

test("previews an extensionless MIME image and keeps the file downloadable if the preview fails", async () => {
  const attachment = { filename: "Logo é", directory: "message-id", contentType: "image/png" };
  const blob = new Blob(["example"], { type: "application/octet-stream" });
  api.get
    .mockResolvedValueOnce({ data: [{ text: "Message with attachment", attachments: [attachment] }] })
    .mockResolvedValue({ data: blob });
  const createObjectURL = vi.fn(() => "blob:preview");
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = createObjectURL;
    static revokeObjectURL = vi.fn();
  });

  renderMessage();

  const thumbnail = await screen.findByRole("img", { name: attachment.filename });
  expect(createObjectURL.mock.calls[0][0].type).toBe("image/png");
  const path = "/api/attachment/message-id/Logo%20%C3%A9";
  expect(api.get).toHaveBeenCalledWith(path, expect.objectContaining({ responseType: "blob" }));

  fireEvent.error(thumbnail);
  fireEvent.click(screen.getByTitle(`Download ${attachment.filename}`));

  await vi.waitFor(() => expect(downloadBlob).toHaveBeenCalledWith(blob, attachment.filename));
});
