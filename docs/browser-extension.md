# React Trash Mail browser extension

Generate a disposable address, copy it, and open its inbox from the browser toolbar.

1. Open the **React Trash Mail** extension and enter your React Trash Mail site URL, such as `https://mail.example.com`. Enter the site origin including its port if applicable.
2. Enter one of the mail domains available on your React Trash Mail **Generate** page.
3. Select **Generate address**, then **Copy address** or **Open inbox**. If the site asks you to sign in, sign in there and open the inbox again from the extension. The extension remembers the chosen site, domain, and latest address on this browser.

Your React Trash Mail instance must already receive mail for the chosen domain, and your account must have access to it. The extension uses browser-local storage and copies only when you click the button. Selecting **Open inbox** sends the address to your React Trash Mail site in the inbox URL. The extension requests no browser or website permissions.

## Install from source

**Chrome and Edge** · Open `chrome://extensions` or `edge://extensions`, enable **Developer mode**, and select **Load unpacked**. Choose the repository’s `extension/` directory. Open **React Trash Mail** from the browser’s extensions menu.

**Firefox** · Open `about:debugging#/runtime/this-firefox`, select **Load Temporary Add-on**, and choose `extension/manifest.json` or the ZIP below. Firefox removes a temporary add-on on restart. Mozilla signing is required for a persistent install on standard Firefox.

## Package and test

From the repository root, package the extension files at the root of the archive.

```sh
mkdir -p build
(cd extension && zip -FS ../build/jsmails-browser-extension.zip manifest.json popup.html popup.css popup.js icon.png)
```

The archive is suitable for local testing and is unsigned. Extract it before loading it unpacked in Chromium.

With the repository frontend dependencies installed, run the Chromium smoke check from the repository root.

```sh
(cd react && pnpm exec playwright install chromium)
node scripts/extension-smoke.cjs
```

The check loads the unpacked extension, verifies URL and domain validation, generates new addresses, pastes from the browser clipboard, opens the expected inbox URL, and reopens the toolbar popup to check persistence. It intercepts the test inbox tab locally.
