const assert = require("node:assert/strict");
const { once } = require("node:events");
const { randomBytes } = require("node:crypto");
const { createRequire } = require("node:module");
const path = require("node:path");
const frontend = createRequire(path.join(__dirname, "../react/package.json"));
const { chromium, firefox } = frontend("playwright");

async function settingsSmoke(page, url) {
  await page.goto(url + "#/settings");
  await page.getByRole("heading", { name: "Connections", exact: true }).waitFor();
  await page.getByLabel("Theme", { exact: true }).selectOption("dark");
  await page.locator("html.dark").waitFor();
  await page.getByRole("combobox", { name: "Language", exact: true }).first().selectOption("es");
  await page.locator('html[lang="es"]').waitFor();
  await page.getByRole("combobox", { name: "Idioma", exact: true }).first().selectOption("en");
  await page.locator('html[lang="en"]').waitFor();

  await page.getByLabel("IMAP private mailbox").waitFor();
  await page.getByRole("button", { name: "Create IMAP credential", exact: true }).click();
  await page.getByRole("button", { name: "Copy IMAP password" }).waitFor();
  await page.getByRole("button", { name: "Revoke IMAP credential" }).click();
  await page.getByRole("button", { name: "Create IMAP credential", exact: true }).waitFor();

  await page.getByRole("heading", { name: "Create an API key" }).locator("..").getByLabel("Inbox address").fill("studio@demo.example");
  await page.getByLabel("Key name", { exact: true }).fill("Browser smoke key");
  await page.getByRole("button", { name: "Create read-only key" }).click();
  await page.getByRole("button", { name: "Copy API key" }).waitFor();
  await page.getByRole("button", { name: "Revoke Browser smoke key for studio@demo.example" }).click();
  await page.getByRole("button", { name: "Copy API key" }).waitFor({ state: "hidden" });

  await page.getByRole("button", { name: "Apply Studio updates rule to recent mail for studio@demo.example" }).click();
  await page.getByText("Added the label to 2 messages.", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Undo bulk labeling" }).click();
  await page.getByText("Removed the label from 2 messages.", { exact: true }).waitFor();
  const rules = page.getByRole("region", { name: "Message rules" });
  await rules.getByLabel("Inbox address").fill("studio@demo.example");
  await rules.getByLabel("Label to add").fill("Workshop schedule");
  await rules.getByLabel("Subject contains").fill("schedule");
  await rules.getByRole("button", { name: "Test rule" }).click();
  await rules.getByText("1 of 3 recent messages matched.", { exact: true }).waitFor();
  await rules.getByRole("button", { name: "Save and enable" }).click();
  await rules.getByText("Rule saved and enabled.", { exact: true }).waitFor();
  await rules.getByRole("button", { name: /^Apply Workshop schedule rule/ }).click();
  await rules.getByRole("button", { name: "Keep changes" }).click();
  await rules.getByText("Bulk labels kept.", { exact: true }).waitFor();

  await page.getByLabel("Passkey name").fill("Smoke test hardware");
  await page.getByRole("button", { name: "Add passkey" }).click();
  await page.getByText("Sample passkey added.", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Revoke Smoke test hardware" }).click();
  await page.getByText("Passkey revoked.", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Unlink team account" }).click();
  await page.getByRole("button", { name: "Link team account", exact: true }).click();
  await page.getByText("Sample team account linked.", { exact: true }).waitFor();

  await page.getByLabel(".eml file", { exact: true }).setInputFiles({
    name: "sample.eml", mimeType: "message/rfc822",
    buffer: Buffer.from("Subject: Browser test sample\r\n\r\nHello from the local demo."),
  });
  await page.getByRole("button", { name: "Preview file", exact: true }).click();
  await page.getByRole("button", { name: "Save to my test inbox" }).click();
  await page.getByRole("button", { name: "Browser test sample", exact: true }).click();
  await page.getByText("Hello from the local demo.", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Delete Browser test sample", exact: true }).click();
  await page.getByText("Test message deleted.", { exact: true }).waitFor();

  await page.goto(url + "#/inbox/" + encodeURIComponent("studio@demo.example"));
  await page.getByRole("searchbox", { name: "Filter by label" }).fill("Workshop schedule");
  await page.getByRole("button", { name: "Apply label filter" }).click();
  await page.getByText("Showing 1 of 1 emails (Page 1 of 1)", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Notify me for this inbox" }).click();
  await page.getByRole("button", { name: "Test notifications on this device" }).click();
  await page.getByText("Sample notification sent.", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Turn off inbox notifications" }).click();
  await page.getByRole("button", { name: "Notify me for this inbox" }).waitFor();

  await page.getByRole("button", { name: "Webhook settings" }).click();
  const webhook = page.getByRole("dialog", { name: "Webhook" });
  const webhookUrl = webhook.getByLabel("Webhook URL");
  await webhookUrl.fill("https://webhook.example/smoke");
  await webhook.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByText("Webhook saved", { exact: true }).waitFor();
  await webhook.getByRole("button", { name: "Send test", exact: true }).click();
  await webhook.getByText("Test delivery succeeded", { exact: true }).waitFor();
  await webhook.getByText("Recent deliveries", { exact: true }).click();
  await webhook.getByRole("button", { name: /^Replay delivery from/ }).click();
  await webhook.getByText("Webhook replay succeeded", { exact: true }).waitFor();
  await webhook.getByRole("button", { name: "Remove", exact: true }).click();
  await page.getByText("Webhook removed", { exact: true }).waitFor();
}

async function run() {
  const engine = process.argv[2] || "chromium";
  const browserType = { chromium, firefox }[engine];
  assert(browserType, "Choose chromium or firefox");
  Object.assign(process.env, {
    NODE_ENV: "test", JWT_SECRET: randomBytes(32).toString("hex"), FORCE_HTTPS: "false",
  });
  const createApp = require("../mailserver/src/app.js");
  const server = createApp({ buildPath: path.join(__dirname, "../react/build") }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = `http://127.0.0.1:${server.address().port}/demo/`;
  let browser;
  try {
    browser = await browserType.launch();
    const context = await browser.newContext({ serviceWorkers: "block", reducedMotion: "reduce" });
    const outbound = [];
    await context.route("**/*", route => {
      if (route.request().url().startsWith(url)) return route.continue();
      outbound.push(route.request().url());
      return route.abort();
    });
    const prompts = [];
    await context.exposeFunction("recordNativePrompt", name => prompts.push(name));
    await context.addInitScript(() => {
      if (navigator.credentials) navigator.credentials.create = async () => {
        await window.recordNativePrompt("WebAuthn");
        throw new Error("Unexpected WebAuthn request");
      };
      if (window.Notification) Notification.requestPermission = async () => {
        await window.recordNativePrompt("Notifications");
        return "denied";
      };
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.setDefaultTimeout(8000);
    await settingsSmoke(page, url);
    assert.deepEqual(prompts, []);
    assert.deepEqual(outbound, []);
    assert.deepEqual(errors, []);
    console.log(`PASS ${engine} demo settings, rules, credentials, test inbox, notifications and webhooks`);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = settingsSmoke;
