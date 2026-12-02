import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ShareButton from "./ShareButton";

const { showSnackbar } = vi.hoisted(() => ({ showSnackbar: vi.fn() }));
vi.mock("../../context/SnackbarContext", () => ({ useSnackbar: () => showSnackbar }));

afterEach(() => {
  Reflect.deleteProperty(navigator, "share");
  showSnackbar.mockClear();
});

test("hides native share when the browser does not offer it", () => {
  render(<ShareButton label="Share address" data={{ text: "test@example.test" }} />);
  expect(screen.queryByRole("button", { name: "Share address" })).not.toBeInTheDocument();
});

test("shares only after a click and ignores cancellation", async () => {
  const share = vi.fn().mockRejectedValueOnce(new DOMException("Canceled", "AbortError"));
  Object.defineProperty(navigator, "share", { value: share, configurable: true });
  const data = { url: "https://example.test/watch/pair/test" };
  render(<ShareButton label="Share pairing link" data={data} />);
  expect(share).not.toHaveBeenCalled();

  await userEvent.click(screen.getByRole("button", { name: "Share pairing link" }));
  expect(share).toHaveBeenCalledWith(data);
  expect(showSnackbar).not.toHaveBeenCalled();

  share.mockRejectedValueOnce(new Error("Share unavailable"));
  await userEvent.click(screen.getByRole("button", { name: "Share pairing link" }));
  expect(showSnackbar).toHaveBeenCalledWith("Could not open the share menu.", "error");
});
