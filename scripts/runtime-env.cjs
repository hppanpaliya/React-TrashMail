// Write only settings consumed by the static frontend.
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { parseArgs } = require("node:util");
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    dir: { type: "string", short: "d", default: "build" },
    name: { type: "string", short: "n", default: "env.js" },
    var: { type: "string", short: "v", default: "env" },
  },
});
if (positionals.length && (positionals.length !== 1 || positionals[0] !== "set")) {
  throw new Error("Usage: runtime-env.cjs set [--dir build] [--name env.js] [--var env]");
}
const keys = ["REACT_APP_API_URL", "REACT_APP_DOMAINS", "REACT_APP_API_TIMEOUT_MS"];
const options = Object.fromEntries(keys.filter(key => key in process.env).map(key => [key, process.env[key]]));
writeFileSync(join(values.dir, values.name), "window[" + JSON.stringify(values.var) + "] = " + JSON.stringify(options) + ";\n");
