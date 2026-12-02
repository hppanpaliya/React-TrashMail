const assert = require("node:assert/strict");
const { once } = require("node:events");
const { randomBytes } = require("node:crypto");
const { readFile } = require("node:fs/promises");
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
const fixtures = require("../react/demo/fixtures.json");

async function run() {
  const engine = process.argv[2] || "chromium";
  const browserType = { chromium, firefox }[engine];
  assert(browserType, "Choose chromium or firefox");
  const [sample, empty, delivery] = fixtures.inboxes;
  const [receipt, plain, attached] = sample.messages;
  const swatches = delivery.messages.find(message => message._id === "workshop-swatches");
  const server = createApp({ buildPath: path.join(root, "react/build") }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  const url = origin + "/demo/";
  let browser;

  try {
    browser = await browserType.launch();
    const context = await browser.newContext({ serviceWorkers: "block", reducedMotion: "reduce", viewport: { width: 390, height: 844 } });
    const network = [];
    await context.route("**/*", route => {
      if (route.request().url().startsWith(url)) return route.continue();
      network.push(route.request().url());
      return route.abort();
    });

    const storageAccesses = [];
    await context.exposeFunction("reportDemoStorageAccess", type => storageAccesses.push(type));
    await context.route(url + "seed", route => route.fulfill({ contentType: "text/html", body: "" }));
    const page = await context.newPage();
    await page.goto(url + "seed");
    await page.evaluate(() => {
      localStorage.setItem("token", "existing-production-session");
      localStorage.setItem("recentInboxes", '["private@example.test"]');
      localStorage.setItem("darkMode", "false");
    });
    await context.addInitScript(() => {
      if (window !== window.top || location.pathname !== "/demo/") return;
      const storage = window.localStorage;
      window.demoStoredValues = () => ({
        token: storage.getItem("token"),
        recentInboxes: storage.getItem("recentInboxes"),
        darkMode: storage.getItem("darkMode"),
      });
      for (const type of ["localStorage", "sessionStorage"]) {
        Object.defineProperty(window, type, {
          get() {
            window.reportDemoStorageAccess(type);
            throw new Error("The demo cannot access account storage");
          },
        });
      }
    });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(url);
    await page.getByRole("heading", { name: "All Mail", exact: true }).waitFor();
    await page.getByText("React Trash Mail demo", { exact: true }).waitFor();
    assert.match(await page.title(), /^(?:\(\d+\) )?React Trash Mail demo$/);
    await page.getByLabel("View as").selectOption("member");
    await page.getByRole("heading", { name: "Settings", exact: true }).waitFor();
    assert.equal(await page.getByRole("link", { name: "Admin", exact: true }).count(), 0);
    await page.getByLabel("View as").selectOption("admin");
    await page.getByRole("heading", { name: "Admin", exact: true }).waitFor();
    await page.getByLabel("Open sample inbox").selectOption(sample.address);
    await page.getByRole("heading", { name: sample.address, exact: true }).waitFor();
    const inbox = page.getByRole("list", { name: "Inbox messages" });
    await inbox.waitFor();
    assert.equal(await inbox.getByRole("link").count(), sample.messages.length);
    await page.getByRole("button", { name: "Webhook settings", exact: true }).waitFor();

    await page.getByRole("searchbox", { name: "Search emails" }).fill(plain.subject);
    await page.getByText("Showing 1 of 1 emails (Page 1 of 1)").waitFor();
    await inbox.getByRole("link").filter({ hasText: plain.subject }).click();
    await page.getByRole("heading", { name: plain.subject, exact: true }).waitFor();
    assert.equal(await page.locator("pre").textContent(), plain.text);
    await page.getByRole("link", { name: "Back to inbox" }).click();
    await page.getByText("Showing 1 of 1 emails (Page 1 of 1)").waitFor();
    await page.getByRole("button", { name: "Clear search and filters" }).click();

    await inbox.getByRole("link").filter({ hasText: receipt.subject }).click();
    await page.getByRole("heading", { name: receipt.subject, exact: true }).waitFor();
    await page.frameLocator("iframe[title='Email content']").getByRole("heading", { name: receipt.sender }).waitFor();
    await page.getByRole("button", { name: "Text", exact: true }).click();
    assert.equal(await page.locator("pre").textContent(), receipt.text);
    await page.getByRole("button", { name: "HTML source", exact: true }).click();
    assert.equal(await page.locator("pre").textContent(), receipt.html);
    await page.getByRole("button", { name: "Download raw email (.eml)", exact: true }).waitFor();
    await page.getByRole("button", { name: "Show email headers" }).click();
    await page.getByText(receipt.sender + " <" + receipt.senderAddress + ">").last().waitFor();

    const direct = url + "#/inbox/" + encodeURIComponent(sample.address) + "/" + attached._id;
    await page.goto(direct);
    await page.reload();
    await page.getByRole("heading", { name: attached.subject, exact: true }).waitFor();
    const [file] = attached.attachments;
    const downloadEvent = page.waitForEvent("download");
    await page.getByRole("button", { name: file.filename }).click();
    const download = await downloadEvent;
    assert.equal(download.suggestedFilename(), file.filename);
    assert.equal(await readFile(await download.path(), "utf8"), file.content);

    await page.getByLabel("Open sample inbox").selectOption(delivery.address);
    await inbox.getByRole("link").filter({ hasText: swatches.subject }).click();
    const imageFrame = page.locator("iframe[title='Email content']");
    const imageContent = imageFrame.contentFrame();
    const thumbnail = imageContent.getByAltText("Embedded swatch thumbnail");
    const fullSwatches = imageContent.getByAltText("Full workshop swatch sheet");
    await page.getByText("Image details", { exact: true }).click();
    await page.getByText("Remote images are blocked for privacy.").waitFor();
    await page.getByText("1 CID image reference could not be resolved.").waitFor();
    await page.getByText("1 embedded image is available.").waitFor();
    assert.equal(await thumbnail.evaluate(async image => { await image.decode(); return image.naturalWidth; }), 420);
    assert.equal(await fullSwatches.getAttribute("src"), null);
    const checkDemoImagePolicy = async () => {
      const source = await imageFrame.getAttribute("srcdoc");
      assert.match(source, /img-src data:;/);
      assert.doesNotMatch(source, /https?:\/\//);
    };
    await checkDemoImagePolicy();
    await page.getByRole("button", { name: "Show remote images" }).click();
    await imageContent.locator('img[alt="Full workshop swatch sheet"][src^="data:image/png;base64,"]').waitFor();
    assert.equal(await fullSwatches.evaluate(async image => { await image.decode(); return image.naturalWidth; }), 420);
    await checkDemoImagePolicy();
    await page.getByRole("button", { name: "Hide remote images" }).click();
    await imageContent.locator('img[alt="Full workshop swatch sheet"]:not([src])').waitFor({ state: "attached" });
    await checkDemoImagePolicy();
    await page.getByRole("button", { name: "Preview workshop-swatches.png" }).click();
    const imagePreview = page.getByRole("dialog", { name: "workshop-swatches.png" });
    assert.equal(await imagePreview.getByRole("img").evaluate(async image => { await image.decode(); return image.naturalWidth; }), 420);
    const imageDownloadEvent = page.waitForEvent("download");
    await imagePreview.getByRole("button", { name: "Download", exact: true }).click();
    const imageDownload = await imageDownloadEvent;
    assert.equal(imageDownload.suggestedFilename(), "workshop-swatches.png");
    assert.deepEqual(await readFile(await imageDownload.path()), await readFile(path.join(root, "react/demo/workshop-swatches.png")));
    await imagePreview.getByRole("button", { name: "Close" }).click();

    await page.getByLabel("Open sample inbox").selectOption(empty.address);
    await page.getByRole("heading", { name: empty.address, exact: true }).waitFor();
    await page.getByRole("heading", { name: "Your inbox is empty" }).waitFor();
    await page.getByText("There are no sample messages in this inbox.").waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));

    await page.getByLabel("View as").selectOption("guest");
    await page.getByRole("heading", { name: "Welcome Back" }).waitFor();
    assert(await page.getByLabel("Password", { exact: true }).getAttribute("readonly") !== null);
    await page.getByRole("link", { name: "Sign Up" }).click();
    await page.getByRole("heading", { name: "Create Account" }).waitFor();
    await page.getByRole("button", { name: "Sign Up", exact: true }).click();
    await page.getByRole("heading", { name: "Create an address" }).waitFor();
    assert.deepEqual(storageAccesses, []);
    assert.deepEqual(await page.evaluate(() => window.demoStoredValues()), {
      token: "existing-production-session",
      recentInboxes: '["private@example.test"]',
      darkMode: "false",
    });
    assert.deepEqual(network, []);
    assert.deepEqual(errors, []);
    console.log("PASS " + engine + " demo: admin/member/guest showcase, shared routes, inboxes, reader and downloads, no production requests or account storage access");
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
