import { useEffect, useState } from "react";
import api from "../api";

export function useAuthMethodConfig(path) {
  const [config, setConfig] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    api.get(path, { signal: controller.signal })
      .then(({ data }) => setConfig(data))
      .catch(() => {});
    return () => controller.abort();
  }, [path]);
  return config;
}
