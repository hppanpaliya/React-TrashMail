import { describe, expect, it } from "vitest";
import { mailRequest } from "./mail";

const publicAddress = "studio+classes@demo.example";
const privateAddress = id => `private-${String(id).padStart(32, "0")}@demo.example`;
const path = (endpoint, address, suffix = "") => `/api/${endpoint}/${encodeURIComponent(address)}${suffix}`;

describe("demo mail", () => {
  it("uses the envelope address for BCC delivery and exports only selected mail", async () => {
    const message = path("email", publicAddress, "/spring-bcc");
    const { data: [bcc] } = await mailRequest("get", message);
    expect(bcc.emailId).toBe(publicAddress);
    expect(bcc.to).toBeUndefined();
    await mailRequest("post", message + "/labels", { label: "Demo check" });
    const { data: rows } = await mailRequest("get", path("emails-list", publicAddress), {}, { params: { filter: "read", label: "demo check" } });
    expect(rows.map(row => row._id)).toEqual(["spring-bcc"]);

    const { data, headers } = await mailRequest("post", path("emails", publicAddress, "/export"), { ids: ["spring-bcc"] });
    expect(headers["x-exported-messages"]).toBe(1);
    const archive = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsText(data);
    });
    expect(archive).toMatch(/^From MAILER-DAEMON.*\nFrom: Paper Street Studio/);
  });

  it("does not grant access to an arbitrary private address or let a reader delete mail", async () => {
    const unavailable = path("emails-list", privateAddress(3));
    await expect(mailRequest("get", unavailable)).rejects.toMatchObject({ response: { status: 404 } });
    const reader = path("email", privateAddress(2), "/shared-checklist");
    await expect(mailRequest("delete", reader)).rejects.toMatchObject({ response: { status: 404 } });
    const { data, headers } = await mailRequest("get", reader);
    expect(headers["x-mailbox-role"]).toBe("reader");
    expect(data[0].subject).toBe("Shared studio checklist");
  });

  it("consumes a sample pairing code once", async () => {
    const address = privateAddress(1);
    const access = path("inbox-access", address);
    const { data: grant } = await mailRequest("post", access, { kind: "pairing" });
    const pairing = "/api/demo-watch-pair/" + grant.code;
    await expect(mailRequest("post", pairing)).resolves.toMatchObject({ data: { address } });
    await expect(mailRequest("post", pairing)).rejects.toMatchObject({ response: { status: 404 } });
    const { data } = await mailRequest("get", access);
    expect(data[0].kind).toBe("watch");
  });
});
