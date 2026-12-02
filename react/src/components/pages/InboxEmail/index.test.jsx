import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import api from "../../../api";
import { downloadBlob } from "../../../utils/download";
import InboxEmail from "./index";
import AllEmailList from "../AllEmailList";

vi.mock("../../../api", () => ({ default: { get: vi.fn() }, isCanceled: () => false }));
vi.mock("../../../sse", () => ({ openSSE: () => () => {} }));
vi.mock("../../../context/AuthContext", () => ({ useAuth: () => ({ token: "test-token" }) }));
vi.mock("../../../context/SnackbarContext", () => ({ useSnackbar: () => vi.fn() }));
vi.mock("../../../utils/download", () => ({ downloadBlob: vi.fn() }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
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

test("starts a short message in a compact reader and lets the user expand it", async () => {
  api.get.mockResolvedValue({ data: [{ html: '<p>Sign-in requested</p><p>Enter code <b>123456</b> to continue.</p>' }] });
  renderMessage();

  const frame = await screen.findByTitle("Email content");
  const source = frame.getAttribute("srcdoc");
  expect(frame).toHaveClass("h-44");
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
