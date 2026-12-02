const assert = require("node:assert/strict");
const { once } = require("node:events");
const { randomBytes } = require("node:crypto");
const path = require("node:path");
const { createRequire } = require("node:module");
const root = path.resolve(__dirname, "..");
const frontend = createRequire(path.join(root, "react/package.json"));
const { chromium, firefox } = frontend("playwright");
Object.assign(process.env, {
  NODE_ENV: "test",
  JWT_SECRET: randomBytes(32).toString("hex"),
  FORCE_HTTPS: "false",
});
const createApp = require("../mailserver/src/app.js");
const fixtures = require("../react/demo/admin-fixtures.json");

async function run() {
  const engine = process.argv[2] || "chromium";
  const browserType = { chromium, firefox }[engine];
  assert(browserType, "Choose chromium or firefox");
  const server = createApp({ buildPath: path.join(root, "react/build") }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port + "/demo/";
  let browser;

  try {
    browser = await browserType.launch();
    const context = await browser.newContext({ serviceWorkers: "block", reducedMotion: "reduce", locale: "en-US", viewport: { width: 1366, height: 900 } });
    const unexpectedRequests = [];
    await context.route("**/*", route => {
      const request = route.request();
      if (request.method() === "GET" && request.url().startsWith(url)) return route.continue();
      unexpectedRequests.push(request.method() + " " + request.url());
      return route.abort();
    });

    const storageAccesses = [];
    await context.exposeFunction("reportDemoStorageAccess", type => storageAccesses.push(type));
    await context.addInitScript(() => {
      if (window !== window.top || location.pathname !== "/demo/") return;
      for (const type of ["localStorage", "sessionStorage"]) {
        Object.defineProperty(window, type, {
          get() {
            window.reportDemoStorageAccess(type);
            throw new Error("The demo cannot access account storage");
          },
        });
      }
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => {
      if (message.type() === "error") errors.push(message.text());
    });
    const button = (name, within = page) => within.getByRole("button", { name, exact: true });
    const tab = (name) => page.getByRole("tab", { name, exact: true });
    const text = (value) => page.getByText(value, { exact: true });
    const row = (value) => page.getByRole("row").filter({ has: text(value) });

    await page.goto(url + "#/admin");
    await page.getByRole("heading", { name: "Admin", exact: true }).waitFor();
    assert.equal(await page.getByRole("tab").count(), 10);
    await page.getByRole("heading", { name: "Delivery health", exact: true }).waitFor();
    await text(fixtures.observability.smtp.averageMs + " ms").waitFor();

    await tab("Audit Logs").click();
    await page.getByRole("searchbox", { name: "Search logs…" }).fill("GENERATE_INVITE");
    await text("1–2 of 2").waitFor();
    await button("Clear Logs").click();
    const clearDialog = page.getByRole("dialog", { name: "Clear Audit Logs" });
    await button("Clear Logs", clearDialog).click();
    await text("Successfully deleted 1 log entries").waitFor();

    await tab("Conflicts").click();
    await page.getByRole("link", { name: "studio@demo.example", exact: true }).waitFor();
    await page.getByRole("cell", { name: "cedar, finley", exact: true }).waitFor();

    await tab("Users").click();
    const usersSearch = page.getByRole("searchbox", { name: "Search users…" });
    await usersSearch.fill("cedar");
    await text("1–1 of 1").waitFor();
    const cedar = row(/^cedar/);
    await button("Role", cedar).click();
    const roleDialog = page.getByRole("dialog", { name: "Change Role — cedar" });
    await roleDialog.getByLabel("Role").selectOption("admin");
    await button("Save", roleDialog).click();
    await cedar.getByRole("cell", { name: "admin", exact: true }).waitFor();
    await button("Disable", cedar).click();
    await button("Disable", page.getByRole("dialog", { name: "Disable User" })).click();
    await button("Enable", cedar).waitFor();

    await tab("Invites").click();
    const status = page.getByLabel("Filter by status");
    await status.selectOption("expired");
    await row("DEMO-INVITE-EXPIRED").waitFor();
    await status.selectOption("unused");
    await page.getByLabel("Expiry", { exact: true }).selectOption("7");
    await button("Generate Code").click();
    const generated = text("Generated Code:").locator("..").getByText(/^DEMO-INVITE-/);
    await generated.waitFor();
    const generatedRow = row(await generated.textContent());
    await button("Revoke", generatedRow).click();
    await button("Revoke", page.getByRole("dialog", { name: "Revoke Invite" })).click();
    await generatedRow.waitFor({ state: "hidden" });
    await text("Invite revoked").waitFor();

    const project = fixtures.inboxes.find(({ address }) => address === "project@demo.example");
    const attached = project.messages[0];
    const postmaster = fixtures.inboxes.find(({ address }) => address === "postmaster@demo.example");
    const summary = postmaster.messages[0];

    await tab("System Emails").click();
    await page.getByRole("searchbox", { name: "Search system emails…" }).fill(summary.subject);
    await text("1–1 of 1").waitFor();
    await page.getByRole("link", { name: summary.subject, exact: true }).click();
    await page.getByRole("heading", { name: summary.subject, exact: true }).waitFor();
    await page.goBack();
    await tab("Received Emails").click();
    await page.getByRole("searchbox", { name: "Search received emails…" }).fill(attached.subject);
    await row(attached.subject).getByText("harbor", { exact: true }).waitFor();

    await tab("Top Inboxes").click();
    await row(project.address).getByRole("cell", { name: String(project.messages.length), exact: true }).waitFor();
    await tab("Attachments").click();
    await button("Delete", row(attached.subject)).click();
    await button("Delete", page.getByRole("dialog", { name: "Delete Email" })).click();
    await row(attached.subject).waitFor({ state: "hidden" });

    await tab("Settings").click();
    const retention = page.getByLabel("Retention (days)");
    await retention.fill("45");
    const retentionSection = page.getByRole("heading", { name: "Email Retention" }).locator("..");
    await button("Save", retentionSection).click();
    await text("Settings saved").waitFor();
    await tab("Overview").click();
    await text("45d").waitFor();
    await tab("Settings").click();
    await retention.waitFor();
    assert.equal(await retention.inputValue(), "45");

    await button("Check MX").click();
    await text("mx1.demo.example (priority 10)").waitFor();
    await button("Rotate TXT challenge").click();
    await text("Awaiting a matching DNS record.").waitFor();
    await button("Verify TXT").click();
    await text("The DNS resolver found the expected TXT value.").waitFor();
    await page.getByLabel("Configured domain").selectOption("team.demo.example");
    await button("Check MX").click();
    await text("The resolver found no MX records for this domain.").waitFor();
    await button("Generate TXT challenge").click();
    await button("Verify TXT").click();
    await text("The DNS resolver did not find a matching TXT value.").waitFor();

    await page.reload();
    await retention.waitFor();
    assert.equal(await retention.inputValue(), String(fixtures.settings.emailRetentionDays));
    await page.getByLabel("View as").selectOption("member");
    await page.getByRole("link", { name: "Account settings", exact: true }).click();
    await page.getByRole("heading", { name: "Settings", exact: true }).waitFor();
    await page.evaluate(() => { window.location.hash = "#/admin?section=settings"; });
    await page.waitForURL(url + "#/");
    assert.equal(await page.getByRole("heading", { name: "Admin", exact: true }).count(), 0);

    assert.deepEqual(storageAccesses, []);
    assert.deepEqual(unexpectedRequests, []);
    assert.deepEqual(errors, []);
    console.log("PASS " + engine + " demo admin: all sections, local mutations, simulated DNS, reload reset, and access isolation");
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
