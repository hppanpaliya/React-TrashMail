// Runtime config can supply an array directly. Build-time env values are strings.
export const parseDomains = (envVar) => {
  if (!envVar) return ["example.com"];

  let domains;

  try {
    const parsed = Array.isArray(envVar) ? envVar : JSON.parse(envVar);
    if (Array.isArray(parsed)) {
      domains = parsed.flatMap((item) => (typeof item === "string" ? item.split(",").map((d) => d.trim()) : []));
    } else if (typeof parsed === "string" || typeof parsed === "number") {
      domains = [String(parsed)];
    } else {
      // object/boolean/null JSON is not a valid domain source; fall back to CSV
      domains = envVar.split(",").map((d) => d.trim());
    }
  } catch {
    domains = typeof envVar === "string" ? envVar.split(",").map((d) => d.trim()) : [];
  }

  return domains.map((d) => d.replace(/[[\]"']/g, "").trim()).filter((d) => d.length > 0);
};
