import { Share2 } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useSnackbar } from "../../context/SnackbarContext";
import { copyText } from "../../utils/clipboard";
import IconButton from "../ui/IconButton";

export default function ShareButton({ data, ...props }) {
  const showSnackbar = useSnackbar();
  const demo = useAuth()?.demo;
  if (!demo && (typeof navigator.share !== "function" || navigator.canShare?.(data) === false)) return null;

  async function share() {
    if (demo) {
      const copied = await copyText(data.url || data.text);
      showSnackbar(copied ? "Sample share copied." : "Could not copy sample share.", copied ? "success" : "error");
      return;
    }
    try {
      await navigator.share(data);
    } catch (error) {
      if (error?.name !== "AbortError") showSnackbar("Could not open the share menu.", "error");
    }
  }

  return <IconButton {...props} onClick={share}><Share2 /></IconButton>;
}
