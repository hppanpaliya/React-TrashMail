# JSMails browser demo

The [public read-only demo](https://jsmails.com/demo/) includes a populated sample inbox, an empty inbox, a formatted receipt with HTML and text views, a plain-text message, and a downloadable sample attachment. The inbox and message reader use the same React components as JSMails. Search, filters, and sorting run on the sample data in the browser.

[iPhone simulator screenshot](screenshots/static-demo-ios.png)

## Preview and host

With frontend dependencies installed, build and preview from the `react/` directory.

```sh
pnpm run build
pnpm run preview
```

Open [localhost:4173/demo/](http://localhost:4173/demo/). Both Docker build paths serve the demo from `/demo/` alongside the main app. For standalone hosting, run `pnpm run build:demo` and publish `react/build/demo/` as the `/demo/` directory on a static web server. Inbox and reader links use a hash fragment, so they can be opened directly without a server rewrite.

## Edit the examples

Edit [fixtures.json](../react/demo/fixtures.json) and run `pnpm run build:demo` again. The first entry opens by default. Give each inbox a distinct address and each message a distinct URL-safe `_id` within its inbox. Set `receivedHoursAgo` to control relative timestamps, add `html` for a rich-text example, and put sample text files in `attachments` with `filename`, `contentType`, and `content`. Use fictional addresses and messages.

The demo uses the built-in fixtures and has no account access or API connection. Its available attachment downloads come from the bundled fixtures. Account storage, sharing, notifications, integrations, and write controls are outside the demo.

## Verify

With frontend and backend dependencies installed and the build present, run from the repository root.

```sh
node scripts/demo-smoke.cjs chromium
node scripts/demo-smoke.cjs firefox
```

The smoke check serves the build through the same static middleware as the Docker app. It blocks requests outside the demo, seeds and guards existing JSMails account storage, and checks inbox navigation, filtering, live fixture text, HTML rendering, and the sample download.
