import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import api from "../api";
import { ThemeProvider, useTheme } from "./ThemeContext";

const auth = vi.hoisted(() => ({ current: null }));
vi.mock("./AuthContext", () => ({ useAuth: () => auth.current }));
vi.mock("../api", () => ({ default: { put: vi.fn() } }));

function Controls() {
  const { theme, setTheme, toggleDarkMode } = useTheme();
  return (
    <>
      <span>{theme}</span>
      <button onClick={() => void setTheme("system")}>Use system</button>
      <button onClick={() => void toggleDarkMode()}>Toggle theme</button>
    </>
  );
}

afterEach(() => {
  localStorage.clear();
  document.documentElement.classList.remove("dark");
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  auth.current = null;
});

test("keeps account, local, and demo choices separate and follows system changes", async () => {
  const user = userEvent.setup();
  const media = { matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() };
  vi.stubGlobal("matchMedia", () => media);
  localStorage.setItem("darkMode", "true");
  api.put.mockResolvedValue({ data: {} });
  const tree = (
    <ThemeProvider>
      <Controls />
    </ThemeProvider>
  );
  const view = render(tree);
  expect(document.documentElement).toHaveClass("dark");

  auth.current = { user: { _id: "account-id" }, token: "account-token" };
  view.rerender(
    <ThemeProvider>
      <Controls />
    </ThemeProvider>
  );
  expect(screen.getByText("system")).toBeInTheDocument();
  expect(document.documentElement).not.toHaveClass("dark");
  act(() => {
    media.matches = true;
    media.addEventListener.mock.calls[0][1]();
  });
  expect(document.documentElement).toHaveClass("dark");

  await user.click(screen.getByRole("button", { name: "Toggle theme" }));
  await waitFor(() => expect(screen.getByText("light")).toBeInTheDocument());
  expect(api.put).toHaveBeenCalledWith("/api/auth/me/theme", { theme: "light" }, { headers: { Authorization: "Bearer account-token" } });
  expect(localStorage.getItem("darkMode")).toBe("true");

  auth.current = { ...auth.current, demo: true };
  view.rerender(
    <ThemeProvider>
      <Controls />
    </ThemeProvider>
  );
  await user.click(screen.getByRole("button", { name: "Use system" }));
  expect(api.put).toHaveBeenCalledTimes(1);
  expect(localStorage.getItem("darkMode")).toBe("true");

  auth.current = null;
  view.rerender(
    <ThemeProvider>
      <Controls />
    </ThemeProvider>
  );
  await user.click(screen.getByRole("button", { name: "Toggle theme" }));
  expect(localStorage.getItem("darkMode")).toBe("false");
  expect(api.put).toHaveBeenCalledTimes(1);
});
