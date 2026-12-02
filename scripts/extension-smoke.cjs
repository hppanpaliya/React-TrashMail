const assert = require("node:assert/strict");
const path = require("node:path");
const { createRequire } = require("node:module");
const root = path.resolve(__dirname, "..");
const frontend = createRequire(path.join(root, "react/package.json"));
const { chromium } = frontend("playwright");
const extension = path.join(root, "extension");
const origin = "http://127.0.0.1:4020";

async function run() {
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    args: ["--disable-extensions-except=" + extension, "--load-extension=" + extension],
  });
  context.setDefaultTimeout(8000);
  try {
    const page = context.pages()[0];
    await page.goto("chrome://extensions");
    const extensionId = await page.locator("extensions-item").filter({ hasText: "React Trash Mail" }).getAttribute("id");
    const popupUrl = "chrome-extension://" + extensionId + "/popup.html";
    await page.goto(popupUrl);
    assert.equal(await page.title(), "React Trash Mail");
    await page.getByRole("heading", { name: "React Trash Mail", exact: true }).waitFor();

    const site = page.getByLabel("React Trash Mail site URL");
    const mailDomain = page.getByLabel("Mail domain");
    const generate = page.getByRole("button", { name: "Generate address" });
    const address = page.getByLabel("Disposable address");
    await site.fill("https://user:password@example.test");
    await mailDomain.fill("first.example.test");
    await generate.click();
    assert.equal(await site.evaluate(input => input.validity.customError), true);
    assert.equal(await address.isVisible(), false);

    await site.fill(origin + "/");
    await mailDomain.fill("unexpected@domain.test");
    await generate.click();
    assert.equal(await mailDomain.evaluate(input => input.validity.customError), true);
    await mailDomain.fill("First.Example.Test");
    await generate.click();
    assert.match(await address.inputValue(), /^[a-f0-9]{12}@first\.example\.test$/);

    await mailDomain.fill("second.example.test");
    assert.equal(await address.isVisible(), false);
    await generate.click();
    const first = await address.inputValue();
    await generate.click();
    const latest = await address.inputValue();
    assert.match(latest, /^[a-f0-9]{12}@second\.example\.test$/);
    assert.notEqual(latest, first);

    await page.getByRole("button", { name: "Copy address" }).click();
    await page.getByText("Address copied.", { exact: true }).waitFor();
    await context.route(origin + "/**", route => route.fulfill({
      contentType: "text/html",
      body: '<input aria-label="Paste address">',
    }));
    const opened = context.waitForEvent("page");
    await page.getByRole("link", { name: "Open inbox" }).click();
    const tab = await opened;
    const paste = tab.getByLabel("Paste address");
    await paste.press("ControlOrMeta+v");
    assert.equal(await paste.inputValue(), latest);
    assert.equal(tab.url(), origin + "/inbox/" + encodeURIComponent(latest));
    await tab.close();

    await page.bringToFront();
    await page.evaluate(() => chrome.action.openPopup());
    await page.waitForFunction(() => {
      const [view] = chrome.extension.getViews({ type: "popup" });
      return Boolean(view?.document.querySelector("#address")?.value);
    });
    const restored = await page.evaluate(() => {
      const [view] = chrome.extension.getViews({ type: "popup" });
      return {
        origin: view.document.querySelector("#origin").value,
        domain: view.document.querySelector("#domain").value,
        address: view.document.querySelector("#address").value,
      };
    });
    assert.deepEqual(restored, { origin, domain: "second.example.test", address: latest });
    console.log("PASS Chromium extension: validation, generation, native clipboard, inbox tab and reopening the toolbar popup");
  } finally {
    await context.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
