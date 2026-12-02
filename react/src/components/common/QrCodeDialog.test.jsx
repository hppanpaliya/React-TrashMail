import { render, screen, fireEvent } from "@testing-library/react";
import { QRCodeSVG } from "qrcode.react";
import api from "../../api";
import QrCodeDialog from "./QrCodeDialog";

test("the Watch QR encodes the exact one-time URL while the ordinary address QR creates no grant", async () => {
  const pairingPath = "/watch/pair/abcd0123456789xy";
  const post = vi.spyOn(api, "post").mockResolvedValue({ data: { pairingPath, expiresAt: new Date(Date.now() + 600000).toISOString() } });
  try {
    render(<QrCodeDialog open value="test@example.test" onClose={() => {}} />);
    await screen.findByRole("img", { name: "Email address QR code" });
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("switch", { name: "Include Watch pairing link" }));
    const link = await screen.findByRole("link");
    expect(new URL(link.href).pathname).toBe(pairingPath);
    const qr = await screen.findByRole("img", { name: "Watch pairing QR code" });
    const expected = render(<QRCodeSVG value={link.href} size={208} marginSize={4} />);
    expect(qr.querySelector("path:last-child").getAttribute("d")).toBe(expected.container.querySelector("path:last-child").getAttribute("d"));
    expect(post).toHaveBeenCalledTimes(1);
  } finally { post.mockRestore(); }
});
