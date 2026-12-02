import { expect, test } from "vitest";
import { adminRequest, subscribeAdmin } from "./admin";
import { mailRequest, mailboxes } from "./mail";

const get = async (endpoint, params) => (await adminRequest("GET", `/api/admin/${endpoint}`, undefined, { params, mailboxes })).data;
const write = async (method, endpoint, data) => (await adminRequest(method, `/api/admin/${endpoint}`, data)).data;

test("admin mail lists use the same in-memory messages as the inbox", async () => {
  const received = await get("received-emails", { sortBy: "date", sortOrder: "desc" });
  expect(received.total).toBeGreaterThan(received.emails.length);
  expect((await get("received-emails", { page: 2 })).emails).not.toHaveLength(0);
  expect(received.emails.find((email) => email._id === "coffee-receipt").accessedBy).toEqual(["finley"]);
  expect((await get("system-emails", { search: "certificate" })).emails[0].emailId).toBe("postmaster@demo.example");
  expect((await get("top-emails")).emails[0]._id).toBe("project@demo.example");

  const { emails } = await get("emails-with-attachments", { search: "Print run inventory" });
  expect(emails[0]).toMatchObject({ attachmentCount: 1, emailId: "project@demo.example" });
  expect(emails[0].totalAttachmentSize).toBeGreaterThan(0);
  const stats = await get("stats");
  expect(stats).toMatchObject({ emailRetentionDays: 30, observability: { smtp: { averageMs: 42 } } });

  await mailRequest("delete", "/api/email/project@demo.example/print-inventory");
  expect((await get("emails-with-attachments", { search: "Print run inventory" })).total).toBe(0);
  expect((await get("stats")).totalEmails).toBe(stats.totalEmails - 1);
});

test("access mutations update admin rows and publish audit events", async () => {
  const { data } = await adminRequest("get", "/api/auth/users", undefined, { params: { search: "cedar" } });
  expect(data.users).toHaveLength(1);
  const [cedar] = data.users;
  expect((await get("conflicts", { search: "studio@demo.example" })).conflicts[0].users).toContain(cedar.username);
  await expect(write("PUT", "users/demo-admin/role", { role: "user" })).rejects.toThrow("own account");
  await write("PUT", `users/${cedar._id}/domains`, { allowedDomains: "*" });
  await write("PUT", `users/${cedar._id}/role`, { role: "admin" });
  await write("PUT", `users/${cedar._id}/status`, { disabled: true });
  expect((await get("conflicts", { search: "studio@demo.example" })).total).toBe(0);

  expect((await get("invites", { status: "expired" })).total).toBe(1);
  const updates = [];
  const unsubscribe = subscribeAdmin((event) => updates.push(event));
  const invite = await write("POST", "invites", { role: "admin", expiresInDays: 7 });
  unsubscribe();
  expect(updates[0]).toMatchObject({ type: "NEW_LOG", data: { action: "GENERATE_INVITE" } });
  const { invites } = await get("invites", { status: "unused", search: invite.code });
  expect(invites).toHaveLength(1);
  await write("DELETE", `invites/${invites[0]._id}`);
  expect((await get("invites", { search: invite.code })).total).toBe(0);

  await write("DELETE", `users/${cedar._id}`);
  expect((await get("logs", { search: "DELETE_USER" })).total).toBe(1);
  await expect(write("DELETE", "logs", {})).rejects.toThrow("retention");
  expect((await write("DELETE", "logs", { retentionDays: 30 })).deletedCount).toBe(1);
  await write("DELETE", "logs", { retentionDays: null, confirmDeleteAll: true });
  expect((await get("logs")).logs.map(({ action }) => action)).toEqual(["CLEAR_LOGS"]);
});

test("settings save locally and DNS results come from fixtures", async () => {
  expect(await get("settings")).toEqual({ emailRetentionDays: 30, source: "env" });
  await write("PUT", "settings", { emailRetentionDays: 45 });
  expect(await get("settings")).toEqual({ emailRetentionDays: 45, source: "db" });
  expect((await get("stats")).emailRetentionDays).toBe(45);

  expect((await get("settings/domains")).domains).toEqual(["demo.example", "team.demo.example"]);
  expect((await get("settings/domains/demo.example/mx")).records).toHaveLength(2);
  const old = await get("settings/domains/demo.example/verification");
  const rotated = await write("POST", "settings/domains/demo.example/verification/challenge");
  expect(rotated.challenge.value).not.toBe(old.challenge.value);
  expect(rotated.challenge.verifiedAt).toBeNull();
  expect((await write("POST", "settings/domains/demo.example/verification/check")).matched).toBe(true);
  await write("POST", "settings/domains/team.demo.example/verification/challenge");
  expect((await write("POST", "settings/domains/team.demo.example/verification/check")).matched).toBe(false);
  expect(await adminRequest("GET", "/api/example")).toBeUndefined();
});
