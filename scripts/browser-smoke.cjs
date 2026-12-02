// Run from a built checkout. All credentials, mail and MongoDB data exist only for this test.
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { randomBytes } = require("node:crypto");
const path = require("node:path");
const { createRequire } = require("node:module");
const root = path.join(__dirname, "..");
const backend = createRequire(path.join(root, "mailserver/package.json"));
const frontend = createRequire(path.join(root, "react/package.json"));
const { MongoMemoryServer } = backend("mongodb-memory-server");
const { chromium, firefox, webkit } = frontend("playwright");
const inbox = "audit@example.test";
const password = randomBytes(20).toString("hex");
const subject = "Your test receipt";
const adminSettingsPath = "/admin?section=settings";
Object.assign(process.env, {
  NODE_ENV: "test", JWT_SECRET: randomBytes(32).toString("hex"), ALLOWED_DOMAINS: "example.test",
  SMTP_PORT: "0", TRUST_PROXY: "0", FORCE_HTTPS: "false", VAPID_PRIVATE_KEY: ""
});

async function signIn(page, username = "browseradmin") {
  await page.getByLabel("Username", { exact: true }).fill(username);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign In", exact: true }).click();
}

async function run() {
  const engine = process.argv[2] || "chromium";
  const browserType = { chromium, firefox, webkit }[engine];
  assert(browserType, "Choose chromium, firefox or webkit");
  const db = backend("./src/db");
  const mongo = await MongoMemoryServer.create();
  let http, smtp, browser, page;
  try {
    backend("./src/config").mongoURL = mongo.getUri();
    await db.connectMongoDB();
    const hashed = await backend("bcrypt").hash(password, 4);
    await db.getDB().collection("users").insertMany([
      { username: "browseradmin", password: hashed, role: "admin", allowedDomains: ["example.test"] },
      { username: "browsermember", password: hashed, role: "user", allowedDomains: ["example.test"] },
    ]);
    const testServer = backend("express")();
    let previewImageRequests = 0;
    testServer.get("/preview-tracking-pixel.png", (_req, res) => {
      previewImageRequests++;
      res.sendStatus(204);
    });
    // Override local Vite API URLs exactly as the production container overrides them.
    testServer.get("/env.js", (_req, res) => res.type("js").send('window.env={REACT_APP_API_URL:"",REACT_APP_DOMAINS:["example.test"]};'));
    http = testServer.listen(0, "127.0.0.1");
    await once(http, "listening");
    const origin = "http://127.0.0.1:" + http.address().port;
    process.env.INTEGRATIONS_ORIGIN = origin;
    testServer.use(backend("./src/app")({ buildPath: path.join(root, "react/build") }));
    smtp = await backend("./src/services/smtpService").startSMTPServer();
    if (!smtp.server.listening) await once(smtp.server, "listening");
    browser = await browserType.launch(engine === "chromium" && process.env.CHROME_CHANNEL ? { channel: process.env.CHROME_CHANNEL } : {});
    const contextOptions = {
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
      // shortcut: Playwright WebKit on macOS can terminate the page after worker registration, re-enable after the browser issue is fixed.
      serviceWorkers: engine === "webkit" && process.platform === "darwin" ? "block" : "allow",
    };
    const context = await browser.newContext(contextOptions);
    page = await context.newPage();
    page.setDefaultTimeout(10000);
    // Capture clipboard and share requests without relying on OS services in a headless browser.
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: async text => { window.smokeClipboard = text; } },
      });
      Object.defineProperty(navigator, "share", { value: async data => { window.smokeShare = data; } });
      Object.defineProperty(navigator, "canShare", { value: () => true });
    });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(origin);
    await page.getByRole("link", { name: "React Trash Mail", exact: true }).waitFor();
    assert.equal(await page.title(), "React Trash Mail");
    await signIn(page);
    await page.getByRole("heading", { name: "Create an address" }).waitFor();
    assert(await page.getByLabel("Username").inputValue(), "Fresh login should have an address ready to copy");
    await page.getByLabel("Username").fill("audit");
    await page.getByRole("button", { name: "Share address" }).click();
    assert.deepEqual(await page.evaluate(() => window.smokeShare), { text: inbox });
    const live = page.waitForResponse(response => response.url().includes("/api/sse/") && response.status() === 200);
    await page.getByRole("button", { name: "Open inbox" }).click();
    await live;
    await page.getByRole("heading", { name: inbox }).waitFor();
    const mail = backend("nodemailer").createTransport({ host: "127.0.0.1", port: smtp.server.address().port, ignoreTLS: true });
    await mail.sendMail({
      from: "Receipts <sender@example.test>", to: inbox, subject, text: "Order complete",
      html: '<table width="640"><tr><td>Item</td><td>Amount</td></tr><tr><td colspan="2">Order complete</td></tr></table>'
    });
    await page.getByRole("link").filter({ hasText: subject }).click();
    await page.getByRole("heading", { name: subject }).waitFor();
    const frame = page.frameLocator("iframe[title='Email content']");
    const total = frame.getByRole("cell", { name: "Order complete" });
    assert.equal(await total.getAttribute("colspan"), "2");
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 850 });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "Reader overflows at " + width);
      assert(await total.evaluate(el => el.ownerDocument.documentElement.scrollWidth <= el.ownerDocument.defaultView.innerWidth + 1), "Email overflows at " + width);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    const tags = page.getByRole("button", { name: "Message labels", exact: true });
    await tags.click();
    const labels = page.getByRole("dialog", { name: "Message labels", exact: true });
    await labels.getByLabel("Label name").fill("Follow up");
    await labels.getByRole("button", { name: "Add label", exact: true }).click();
    await labels.getByRole("button", { name: "Remove label Follow up", exact: true }).waitFor();
    await labels.getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("link", { name: "Back to inbox" }).click();
    await page.getByRole("searchbox", { name: "Filter by label" }).fill("Follow up");
    await page.getByRole("button", { name: "Apply label filter" }).click();
    await page.getByRole("link").filter({ hasText: subject }).click();
    await tags.click();
    await labels.getByRole("button", { name: "Remove label Follow up", exact: true }).click();
    await labels.getByText("No labels yet.").waitFor();
    await labels.getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("link", { name: "Back to inbox" }).click();
    await page.getByRole("heading", { name: "No emails found" }).waitFor();
    await page.getByRole("button", { name: "Clear search and filters" }).click();
    await page.getByRole("link").filter({ hasText: subject }).waitFor();
    await page.goto(origin + "/all");
    await page.getByRole("link").filter({ hasText: subject }).click();
    await page.getByRole("heading", { name: subject }).waitFor();
    await page.goto(origin + "/inbox/" + encodeURIComponent(inbox));
    await page.getByRole("button", { name: "Show QR code" }).click();
    await page.getByRole("switch", { name: "Include Watch pairing link" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("img", { name: "Watch pairing QR code" }).waitFor();
    const pairingUrl = await dialog.getByRole("link").getAttribute("href");
    assert(new URL(pairingUrl).origin === origin && new URL(pairingUrl).pathname.startsWith("/watch/pair/"));
    await dialog.getByRole("button", { name: "Copy pairing link" }).waitFor();
    await dialog.getByRole("button", { name: "Share pairing link" }).click();
    assert((await page.evaluate(() => window.smokeShare?.url)) === pairingUrl, "Share should receive the Watch pairing link");
    const wrist = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 200, height: 300 } });
    const watch = await wrist.newPage();
    watch.setDefaultTimeout(8000);
    await watch.goto(pairingUrl);
    await watch.getByRole("button", { name: "Pair watch" }).click();
    const inboxRow = watch.getByRole("link").filter({ hasText: subject });
    assert(await inboxRow.count(), "Watch pairing did not open the inbox: " + (await watch.locator("body").innerText()).slice(0, 180));
    await inboxRow.click();
    await watch.getByRole("heading", { name: subject }).waitFor();
    await watch.getByText("Order complete", { exact: true }).waitFor();

    await page.setViewportSize({ width: 1440, height: 850 });
    await page.goto(origin + "/generate");
    const adminLink = page.getByRole("link", { name: "Admin", exact: true });
    const globalSettings = page.getByRole("link", { name: "Settings", exact: true });
    await adminLink.waitFor();
    assert.equal(await globalSettings.count(), 0, "Desktop admin has a redundant Settings link");
    await page.setViewportSize({ width: 390, height: 844 });
    await adminLink.waitFor();
    assert.equal(await globalSettings.count(), 0, "Mobile admin has a redundant Settings link");
    await adminLink.click();
    await page.getByRole("heading", { name: "Admin", exact: true }).waitFor();
    await page.getByRole("tab", { name: "Settings", exact: true }).click();
    await page.waitForURL(origin + adminSettingsPath);
    await page.getByRole("heading", { name: "Email Retention", exact: true }).waitFor();
    await page.getByRole("heading", { name: "Mail Domain Setup", exact: true }).waitFor();
    await page.getByRole("heading", { name: "Integrations", exact: true }).waitFor();
    await page.getByRole("heading", { name: "Test tools", exact: true }).waitFor();
    await page.getByRole("region", { name: "MCP endpoint" }).getByRole("button", { name: "Copy endpoint" }).click();
    assert.equal(await page.evaluate(() => window.smokeClipboard), origin + "/mcp");
    await page.getByRole("region", { name: "Create an API key" }).getByLabel("Inbox address").fill(inbox);
    const keyName = "Browser smoke reader";
    await page.getByLabel("Key name").fill(keyName);
    await page.getByRole("button", { name: "Create read-only key" }).click();
    const revoke = page.getByRole("button", { name: `Revoke ${keyName} for ${inbox}` });
    await revoke.waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "Settings overflows at phone width");
    await page.getByRole("button", { name: "Copy API key" }).click();
    const apiKey = await page.evaluate(() => window.smokeClipboard);
    assert(/^[A-Za-z0-9_-]{32,}$/.test(apiKey), "Copy API key should write a bearer credential");
    const headers = { Authorization: `Bearer ${apiKey}` };
    const messagesUrl = origin + "/api/integrations/messages";
    const list = await fetch(messagesUrl, { headers });
    assert.equal(list.status, 200);
    const { messages } = await list.json();
    const message = messages.find(item => item.subject === subject);
    assert(message, "The REST grant should list the test message");
    const messageUrl = `${messagesUrl}/${message.id}`;
    const read = await fetch(messageUrl, { headers });
    assert.equal(read.status, 200);
    assert.equal((await read.json()).text.trim(), "Order complete");
    await revoke.click();
    await page.getByText("No active connections.", { exact: true }).waitFor();
    assert.equal((await fetch(messageUrl, { headers })).status, 401);

    for (const alias of ["/settings", "/integrations"]) {
      await page.goto(origin + alias);
      await page.waitForURL(origin + adminSettingsPath);
      await page.getByRole("tab", { name: "Settings", exact: true, selected: true }).waitFor();
    }
    await page.evaluate(() => localStorage.setItem("token", "invalid-session"));
    await page.goto(origin + "/integrations");
    await page.getByRole("heading", { name: "Integrations", exact: true }).waitFor();
    assert.equal(new URL(page.url()).pathname, "/settings");
    await page.getByRole("link", { name: "Sign in", exact: true }).click();
    await signIn(page);
    await page.getByRole("heading", { name: "Create an API key" }).waitFor();
    await page.waitForURL(origin + adminSettingsPath);

    const fileInput = page.getByLabel(".eml file", { exact: true });
    const testMessage = [
      "Subject: Developer preview fixture", "MIME-Version: 1.0",
      'Content-Type: multipart/alternative; boundary="preview"', "",
      "--preview", "Content-Type: text/plain", "", "Plain preview body",
      "--preview", "Content-Type: text/html", "",
      `<p>HTML preview body</p><img src="${origin}/preview-tracking-pixel.png">`, "--preview--", "",
    ].join("\r\n");
    await fileInput.setInputFiles({ name: "preview.eml", mimeType: "message/rfc822", buffer: Buffer.from(testMessage) });
    await page.getByRole("button", { name: "Preview file" }).click();
    await page.getByRole("heading", { name: "Developer preview fixture" }).waitFor();
    const previewFrame = page.frameLocator("iframe[title='Test email content']");
    await previewFrame.getByText("HTML preview body", { exact: true }).waitFor();
    await page.getByLabel("Preview format").selectOption("text");
    await page.getByText("Plain preview body", { exact: true }).waitFor();
    assert.equal(previewImageRequests, 0);
    await fileInput.setInputFiles({ name: "large.eml", mimeType: "message/rfc822", buffer: Buffer.alloc(1024 * 1024 + 1) });
    await page.getByRole("button", { name: "Preview file" }).click();
    await page.getByText("Choose an .eml file up to 1 MB.", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Clear file" }).click();
    assert.equal(await fileInput.inputValue(), "");

    const memberContext = await browser.newContext(contextOptions);
    const member = await memberContext.newPage();
    member.setDefaultTimeout(10000);
    member.on("pageerror", error => errors.push(error.message));
    await member.goto(origin);
    await signIn(member, "browsermember");
    await member.getByRole("heading", { name: "Create an address" }).waitFor();
    const memberSettings = member.getByRole("link", { name: "Settings", exact: true });
    const memberAdmin = member.getByRole("link", { name: "Admin", exact: true });
    for (const width of [390, 1440]) {
      await member.setViewportSize({ width, height: 844 });
      await memberSettings.waitFor();
      assert.equal(await memberSettings.count(), 1, "Expected one Settings link for non-admin users");
      assert.equal(await memberAdmin.count(), 0, "Non-admin user can see an Admin link");
    }
    await memberSettings.click();
    await member.waitForURL(origin + "/settings");
    await member.getByRole("heading", { name: "Settings", exact: true }).waitFor();
    await member.getByRole("heading", { name: "Create an API key" }).waitFor();
    await member.getByRole("heading", { name: "Test tools", exact: true }).waitFor();
    assert.equal(await member.getByRole("tab").count(), 0, "Non-admin Settings exposes admin tabs");
    assert.equal(await member.getByRole("heading", { name: "Email Retention", exact: true }).count(), 0);
    assert.equal(await member.getByRole("heading", { name: "Mail Domain Setup", exact: true }).count(), 0);
    for (const restricted of [adminSettingsPath, "/all"]) {
      await member.goto(origin + restricted);
      await member.waitForURL(origin + "/");
      await member.getByRole("heading", { name: "Create an address" }).waitFor();
    }
    await memberContext.close();

    if (engine === "chromium") {
      await page.evaluate(() => navigator.serviceWorker.ready);
      await page.reload();
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      await context.setOffline(true);
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByRole("heading", { name: "You’re offline" }).waitFor();
      assert.equal(await page.title(), "React Trash Mail offline");
    }
    assert.deepEqual(errors, []);
    console.log("PASS " + engine + ": login, SMTP delivery, responsive reader, message labels, All Mail, script-free Watch, Settings, .eml preview and native sharing");
  } catch (error) {
    if (page && !page.isClosed()) console.error("Failed at", new URL(page.url()).pathname, (await page.locator("main").innerText({ timeout: 2000 }).catch(() => "")).slice(0, 350));
    throw error;
  } finally {
    await browser?.close();
    if (http) { http.closeAllConnections(); await new Promise(resolve => http.close(resolve)); }
    if (smtp) await new Promise(resolve => smtp.close(resolve));
    await db.closeMongoDB();
    await mongo.stop();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
