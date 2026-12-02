import { File } from "node:buffer";
import { mailboxes } from "./mail";
import { settingsRequest } from "./settings";

const request = (method, path, data) => settingsRequest(method, path, data, {}, mailboxes);

it("previews, applies and undoes a rule against the shared mailbox dataset", async () => {
  const path = "/api/message-rules";
  const draft = { emailId: "studio@demo.example", label: "Demo match", sender: "PAPER STREET", subject: "schedule" };
  const message = mailboxes.get(draft.emailId).find(mail => mail._id === "workshop-plan");
  const preview = await request("post", path + "/preview", draft);
  expect(preview.data).toMatchObject({ matched: 1, samples: [{ id: message._id }] });

  const created = await request("post", path, draft);
  const { data } = await request("post", `${path}/${created.data[0]._id}/apply`);
  expect(data.added).toBe(1);
  expect(message.labels).toContain(draft.label);

  const undo = await request("delete", `${path}/application/${data.application.batchId}`);
  expect(undo.data.removed).toBe(1);
  expect(message.labels).toEqual(["Planning"]);
});

it("previews multipart .eml locally, strips active markup, and deduplicates saved messages", async () => {
  const path = "/api/eml-preview";
  const inbox = path + "/test-inbox";
  const file = new File([[
    "Subject: Workshop itinerary", 'Content-Type: multipart/alternative; boundary="parts"', "", "--parts", "Content-Type: text/plain", "",
    "Here's your itinerary.", "--parts", "Content-Type: text/html", "Content-Transfer-Encoding: quoted-printable", "",
    '<meta http-equiv=3D"refresh" content=3D"0;https://example.test"><a href=3D"https://example.test">Workshop</a>', "--parts--",
  ].join("\r\n")], "fixture.eml", { type: "message/rfc822" });
  const preview = await request("post", path, file);
  expect(preview.data).toMatchObject({ subject: "Workshop itinerary", text: "Here's your itinerary.", html: "<a>Workshop</a>" });
  expect((await request("get", inbox)).data).toHaveLength(1);
  const saved = await request("post", inbox, file);
  const duplicate = await request("post", inbox, file);
  expect([saved.status, duplicate.status]).toEqual([201, 200]);
  expect(duplicate.data.id).toBe(saved.data.id);
  await request("delete", `${inbox}/${saved.data.id}`);
  expect((await request("get", inbox)).data).toHaveLength(1);
});

it("keeps sample credentials and delivery operations local", async () => {
  const imap = "/api/private-mailboxes/private-00000000000000000000000000000001%40demo.example/imap";
  const credential = await request("put", imap);
  expect(credential.data.password).toMatch(/^demo-imap-/);
  expect((await request("get", imap)).data.password).toBeUndefined();
  await request("delete", imap);
  expect((await request("get", imap)).data).toBeNull();

  const webhook = "/api/webhooks/studio%40demo.example";
  await request("put", webhook, { url: "https://webhook.example/not-called", enabled: true, secret: "added-in-demo" });
  expect((await request("post", webhook + "/test")).data).toEqual({ ok: true });
  expect((await request("get", webhook)).data).toMatchObject({ lastDeliveryKind: "test", lastStatus: "success", hasSecret: true });

  const push = "/api/push/studio%40demo.example";
  expect((await request("post", push + "/enable")).data.subscribed).toBe(true);
  expect((await request("post", push + "/test")).data.subscribed).toBe(true);
  expect((await request("post", push + "/disable")).data.subscribed).toBe(false);
});
