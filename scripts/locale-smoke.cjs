// Run after building the React app. Uses a disposable MongoDB database.
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { randomBytes } = require("node:crypto");
const { createRequire } = require("node:module");
const path = require("node:path");
const backend = createRequire(path.join(__dirname, "../mailserver/package.json"));
const frontend = createRequire(path.join(__dirname, "../react/package.json"));
const { MongoMemoryServer } = backend("mongodb-memory-server");
const { chromium } = frontend("playwright");
const password = randomBytes(16).toString("hex");

Object.assign(process.env, {
  NODE_ENV: "test", JWT_SECRET: randomBytes(32).toString("hex"), ALLOWED_DOMAINS: "example.test", FORCE_HTTPS: "false",
});

async function run() {
  const db = backend("./src/db");
  const mongo = await MongoMemoryServer.create();
  let http;
  let browser;
  try {
    backend("./src/config").mongoURL = mongo.getUri();
    await db.connectMongoDB();
    await db.getDB().collection("users").insertOne({ username: "localeuser", password: await backend("bcrypt").hash(password, 4) });
    await db.getDB().collection("emails").insertOne({
      emailId: "reader@example.test", from: { text: "Fixture sender" }, subject: "Fixture message",
      text: "Example text", createdAt: new Date(), date: new Date(), readStatus: false,
    });
    const server = backend("express")();
    server.get("/env.js", (_req, res) => res.type("js").send('window.env={REACT_APP_API_URL:"",REACT_APP_DOMAINS:["example.test"]};'));
    server.use(backend("./src/app")({ buildPath: path.join(__dirname, "../react/build") }));
    http = server.listen(0, "127.0.0.1");
    await once(http, "listening");
    const origin = `http://127.0.0.1:${http.address().port}`;
    browser = await chromium.launch();

    const fallback = await browser.newPage({ locale: "ar" });
    await fallback.goto(`${origin}/login`);
    await fallback.getByRole("heading", { name: "Welcome Back" }).waitFor();
    assert.equal(await fallback.locator("html").getAttribute("lang"), "en");
    await fallback.close();

    const page = await browser.newPage({ locale: "es-MX", viewport: { width: 1280, height: 900 } });
    page.setDefaultTimeout(10_000);
    await page.goto(`${origin}/signup`);
    await page.getByText("Únete a React Trash Mail con tu código de invitación", { exact: true }).waitFor();
    await page.goto(`${origin}/login`);
    await page.getByRole("heading", { name: "Te damos la bienvenida" }).waitFor();
    assert.equal(await page.locator("html").getAttribute("lang"), "es");
    await page.keyboard.press("Tab");
    assert.equal(await page.locator(":focus").innerText(), "Ir al contenido principal");
    await page.keyboard.press("Enter");
    assert.equal(await page.locator(":focus").getAttribute("id"), "main-content");

    await page.getByLabel("Nombre de usuario", { exact: true }).fill("localeuser");
    await page.getByLabel("Contraseña", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Iniciar sesión", exact: true }).click();
    await page.getByRole("heading", { name: "Crear una dirección" }).waitFor();
    assert.equal(await page.getByRole("link", { name: "Crear dirección" }).getAttribute("aria-current"), "page");
    await page.getByLabel("Nombre de usuario", { exact: true }).fill("reader");
    await page.getByRole("button", { name: "Abrir buzón" }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("list", { name: "Mensajes del buzón" }).waitFor();
    await page.getByRole("link", { name: /Fixture message/ }).click();
    const reader = page.getByRole("heading", { name: "Fixture message" });
    await reader.waitFor();
    assert.equal(await page.locator(":focus").textContent(), "Fixture message");
    await page.getByRole("link", { name: "Volver al buzón" }).waitFor();

    await page.evaluate(() => { document.documentElement.dir = "rtl"; });
    assert.equal(await page.locator("aside").evaluate((element) => Math.round(element.getBoundingClientRect().right)), 1280);
    await page.setViewportSize({ width: 640, height: 900 });
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "Reader overflows at the zoom test width");

    await page.goto(`${origin}/settings`);
    await page.getByRole("heading", { name: "Ajustes" }).waitFor();
    await page.getByRole("combobox", { name: "Idioma" }).selectOption("en");
    await page.getByRole("heading", { name: "Settings" }).waitFor();
    await page.reload();
    await page.getByRole("heading", { name: "Settings" }).waitFor();
    assert.equal(await page.locator("html").getAttribute("lang"), "en");
    console.log("Spanish, English fallback, keyboard focus, RTL and reflow smoke passed");
  } finally {
    await browser?.close();
    if (http) await new Promise((resolve) => http.close(resolve));
    await db.closeMongoDB();
    await mongo.stop();
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
