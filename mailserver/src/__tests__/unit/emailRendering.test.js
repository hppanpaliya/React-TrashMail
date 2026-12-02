const { simpleParser } = require("mailparser");
const { sanitizeEmailHTML } = require("../../utils/sanitizer");

test("keeps responsive email formatting and inline MIME images", async () => {
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aAnsAAAAASUVORK5CYII=";
  const message = [
    "MIME-Version: 1.0",
    'Content-Type: multipart/related; boundary="email"',
    "",
    "--email",
    "Content-Type: text/html; charset=utf-8",
    "",
    '<html><head><style>@media (max-width: 600px) { .card { width: 100%; } }</style></head>',
    '<body bgcolor="#ffffff"><table class="card" style="padding: 12px 24px; border-radius: 8px">',
    '<tr><td><img src="cid:logo@example.test" alt="Logo"></td></tr></table></body></html>',
    "--email",
    "Content-Type: image/png",
    "Content-ID: <logo@example.test>",
    "Content-Transfer-Encoding: base64",
    "",
    png,
    "--email--",
    "",
  ].join("\r\n");

  const { html } = await simpleParser(message);
  const displayHtml = sanitizeEmailHTML(html);

  expect(displayHtml).toContain("@media (max-width: 600px)");
  expect(displayHtml).toContain('bgcolor="#ffffff"');
  expect(displayHtml).toContain("padding:12px 24px");
  expect(displayHtml).toContain("border-radius:8px");
  expect(displayHtml).toContain(`src="data:image/png;base64,${png}"`);
});

test("keeps remote image URLs for opt-in and strips active markup", () => {
  const displayHtml = sanitizeEmailHTML([
    '<meta name="viewport" content="width=device-width">',
    '<img src="//images.example.test/logo.png" alt="Logo">',
    '<img src="data:text/html;base64,AA==" alt="Unsupported">',
    '<a href="https://example.test/">Read more</a>',
    '<script>void 0</script>',
  ].join(""));

  expect(displayHtml).toContain('src="https://images.example.test/logo.png"');
  expect(displayHtml).toContain('target="_blank" rel="noopener noreferrer nofollow"');
  expect(displayHtml).not.toMatch(/data:text|<meta|<script|void 0/);
});

test("preserves table cell spans and header scope", () => {
  const html = '<table><tr><th colspan="3" scope="colgroup">Heading</th></tr>' +
    '<tr><td rowspan="2">Logo</td><td colspan="2">Message</td></tr></table>';
  const rendered = sanitizeEmailHTML(html);
  expect(rendered).toContain('<th colspan="3" scope="colgroup">Heading</th>');
  expect(rendered).toContain('<td rowspan="2">Logo</td><td colspan="2">Message</td>');
});

test("serves attachments with Unicode filenames", async () => {
  const express = require("express");
  const db = require("../../db");
  jest.spyOn(db, "getDB").mockReturnValue({ collection: () => ({ findOne: async () => ({ emailId: "legacy@example.com" }) }) });
  const { getAttachment } = require("../../controllers/attachmentController");
  const filename = "領収書.pdf";
  const headers = new Map();
  const response = {
    attachment: express.response.attachment,
    set: (name, value) => headers.set(name, value),
    setHeader: (name, value) => headers.set(name, value),
    type: jest.fn(),
    sendFile: jest.fn(),
  };

  try {
    await getAttachment({ params: { directory: "507f1f77bcf86cd799439011", filename } }, response);
  } finally {
    jest.restoreAllMocks();
  }

  expect(headers.get("Content-Disposition")).toContain(`filename*=UTF-8''${encodeURIComponent(filename)}`);
  expect(headers.get("Content-Type")).toBe("application/pdf");
  expect(response.sendFile).toHaveBeenCalledWith(expect.stringContaining(filename), expect.any(Function));
});

test("keeps a footer in its own row when sender tables have omitted and stray end tags", () => {
  const html = '<table><tr><td><table><tr><td>One</td><tr><td>Two</td></tr></tr>' +
    '</table></td></tr><tr><td>Footer</td></tr></table>';
  expect(sanitizeEmailHTML(html)).toContain(
    'Two</td></tr></tbody></table></td></tr><tr><td>Footer</td></tr>'
  );
});
