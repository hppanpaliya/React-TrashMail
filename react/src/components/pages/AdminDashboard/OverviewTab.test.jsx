import { render, screen } from "@testing-library/react";
import api from "../../../api";
import OverviewTab from "./OverviewTab";

vi.mock("../../../api", () => ({ default: { get: vi.fn() } }));

test("shows unsampled delivery health without presenting zeroes as measurements", async () => {
  api.get.mockResolvedValue({
    data: {
      observability: {
        smtp: { processed: 0, failed: 0, averageMs: null },
        webhooks: { configured: 1, attempted: 0, failing: 0, disabledAfterFailures: 0 },
        cleanup: { status: "failed", lagMs: null },
      },
    },
  });
  render(<OverviewTab />);
  expect(await screen.findByText("No samples")).toBeInTheDocument();
  expect(screen.getByText("Awaiting first delivery")).toBeInTheDocument();
  expect(screen.getByText("No successful run")).toBeInTheDocument();
  expect(screen.getByText("Last run failed")).toBeInTheDocument();
});
