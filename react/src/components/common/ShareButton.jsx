import { Share2 } from "lucide-react";
import { useSnackbar } from "../../context/SnackbarContext";
import IconButton from "../ui/IconButton";

export default function ShareButton({ data, ...props }) {
  const showSnackbar = useSnackbar();
  if (typeof navigator.share !== "function" || navigator.canShare?.(data) === false) return null;

  async function share() {
    try {
      await navigator.share(data);
    } catch (error) {
      if (error?.name !== "AbortError") showSnackbar("Could not open the share menu.", "error");
    }
  }

  return <IconButton {...props} onClick={share}><Share2 /></IconButton>;
}
