const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");

test("the static frontend config includes only supported public variables", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jsmails-env-"));
  try {
    const script = path.resolve(__dirname, "../../../../scripts/runtime-env.cjs");
    execFileSync(process.execPath, [script, "set", "-d", dir, "-n", "custom.js", "-v", "settings"], {
      env: { REACT_APP_API_URL: 'https://example.test/"', JWT_SECRET: "private", REACT_APP_SOMETHING_ELSE: "private" }
    });
    const ctx = { window: {} };
    vm.runInNewContext(fs.readFileSync(path.join(dir, "custom.js"), "utf8"), ctx);
    expect(ctx.window).toEqual({ settings: { REACT_APP_API_URL: 'https://example.test/"' } });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
