/* global Headers */
import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import sanitizeHtml from "sanitize-html";
import { fill, missing, render, used, encodeHtmlBody } from "../../supabase/functions/_shared/mail-template.ts";
import { MARKETING_HTML_POLICY } from "../../supabase/functions/_shared/marketing-html-policy.ts";
import { classify, pump } from "../../supabase/functions/_shared/mail-engine.ts";
import { readEvent, verifySvix } from "../../supabase/functions/_shared/mail-webhook.ts";
import { signUnsubscribeToken, verifyUnsubscribeToken } from "../../supabase/functions/_shared/marketing-unsubscribe.ts";
import { emailIssue, suggestEmail } from "../../web-apps/bulk-mail-distribution/src/lib/bulk-engine.ts";
import * as XLSX from "xlsx";
import { createBroadcastTemplate, parseBroadcastCsv, parseBroadcastWorkbook } from "../../web-apps/bulk-mail-distribution/src/lib/broadcast.ts";
import { parseCsv, toStudents } from "../../web-apps/bulk-mail-distribution/src/lib/table.ts";
import { check, differentName } from "../../web-apps/bulk-mail-distribution/src/lib/validate.ts";
import { apps } from "../../web-apps/bulk-mail-distribution/src/lib/apps.ts";

const hash = (n) => n.toString(16).padStart(64, "0");
const doc = (id, n, name = id + ".pdf") => ({ enrollmentNo: id, fileName: name, storagePath: name, sha256: hash(n) });
const person = (id, name, email) => ({ enrollmentNo: id, name, email, whatsappMobile: "" });

describe("message template", () => {
  it("fills details regardless of case and keeps unknown ones visible", () => {
    expect(fill("Hi {{ student  name }} {{Nope}}", { "Student Name": "Asha" })).toBe("Hi Asha {{Nope}}");
    expect(missing("{{Course}} {{Name}}", { Course: " ", Name: "A" })).toEqual(["course"]);
    expect(used("{{Course}}", { Course: "BBA", Aadhaar: "1234" })).toEqual({ Course: "BBA" });
  });
  it("does not let student data add markup, formatting or header lines", () => {
    const r = render("Letter {{Name}}", "Dear {{Name}},\n\n**Hi** <b>x</b>", { Name: "A **b** <img src=x>\r\nBcc: z@z.in $& https://evil.example" });
    expect(r.html).not.toMatch(/<img|<b>|href/);
    expect(r.html).toContain("A **b** &lt;img");
    expect(r.html).toContain("<strong>Hi</strong>");
    expect(r.html).toContain("$&amp;");
    expect(r.subject).not.toMatch(/[\r\n]/);
  });
  it("renders HTML mode with escaped recipient data and a useful text alternative", () => {
    const r = render("News for {{Name}}", encodeHtmlBody("<h1>Hello {{Name}}</h1><p>News &amp; updates</p>"), { Name: "<img src=x onerror=alert(1)>" });
    expect(r.html).toContain("<h1>Hello &lt;img src=x onerror=alert(1)&gt;</h1>");
    expect(r.html).not.toContain("<img src=x");
    expect(r.text).toBe("Hello <img src=x onerror=alert(1)>\nNews & updates");
  });
  it("sanitizes marketing HTML while preserving safe email markup", () => {
    const clean = sanitizeHtml(
      '<table style="width:100%;background-image:url(https://bad.example/x)"><tr><td><a href="javascript:alert(1)" onclick="alert(1)">Hello</a><script>alert(1)</script><img src="data:text/html,bad" onerror="alert(1)"></td></tr></table><p style="color:#17692f;font-size:16px">Safe</p>',
      MARKETING_HTML_POLICY,
    );
    expect(clean).toContain("<table");
    expect(clean).toContain('style="color:#17692f;font-size:16px"');
    expect(clean).not.toMatch(/script|javascript:|onclick|onerror|data:text|background-image|url\(/i);
  });
});

describe("wrong email detection", () => {
  it("suggests a correction for typing mistakes", () => {
    for (const [bad, good] of [["asha.k@gmial.com", "asha.k@gmail.com"], ["asha.k@gmail.con", "asha.k@gmail.com"], ["asha.k@gmailcom", "asha.k@gmail.com"], ["asha.k @gmail.com", "asha.k@gmail.com"], ["asha.k@gmail,com", "asha.k@gmail.com"], ["asha.k@gmail.com.", "asha.k@gmail.com"], ["asha.kgmail.com", "asha.k@gmail.com"], ["asha@yaho.co.in", "asha@yahoo.co.in"], ["asha@redifmail.com", "asha@rediffmail.com"], ["mailto:asha@outlok.com", "asha@outlook.com"]])
      { expect(suggestEmail(bad), bad).toBe(good); expect(emailIssue(bad)?.suggestion, bad).toBe(good); }
  });
  it("leaves real addresses alone", () => {
    for (const ok of ["asha.rao@gmail.com", "a@mail.com", "a@email.com", "a@gmx.com", "a@live.in", "a@zoho.in", "a.b@jainuniversity.ac.in", "a@yahoo.co.in", "a@dmcfs.in", "ASHA.RAO@GMAIL.COM"]) expect(emailIssue(ok), ok).toBeUndefined();
  });
  it("holds placeholders and impossible Gmail names", () => {
    for (const bad of ["", "test@gmail.com", "ab@gmail.com", "asha_k99@gmail.com", "x@example.com", "a@@b"]) expect(emailIssue(bad), bad).toBeTruthy();
  });
});

describe("student list", () => {
  it("reads quoted cells, line breaks and a title row", () => {
    const { students, columns } = toStudents(parseCsv('\uFEFFRegister 2026,,,\nEnrolment No,Father Name,Student Name,E-mail,Course\nDMCFSJU1,"R, K","Asha\nRao",a@b.in,BBA\n,,,,\n'), apps[0]);
    expect(columns).toContain("Course");
    expect(students).toHaveLength(1);
    expect(students[0]).toMatchObject({ enrollmentNo: "DMCFSJU1", name: "Asha\nRao", email: "a@b.in", fields: { "Father Name": "R, K", Course: "BBA" } });
  });
  it("explains a missing column", () => expect(toStudents([["Name", "Email"]], apps[0]).error).toMatch(/Enrollment Number/));
});

describe("match and validate", () => {
  const run = (context, students, docs) => check(students || [person("DMCFSJU1", "Asha Rao", "asha.rao@gmail.com")], docs || [doc("DMCFSJU1", 1, "DMCFSJU1_Asha Rao.pdf")], apps[0], context)[0];
  it("accepts a clean match", () => expect(run({}).status).toBe("matched"));
  it("catches earlier bounces, dead domains, repeats and missing details", () => {
    expect(run({ suppressed: new Map([["asha.rao@gmail.com", "Bounced before"]]) }).status).toBe("bounced_before");
    expect(run({ dead: new Set(["gmail.com"]) }).status).toBe("dead_domain");
    expect(run({ already: new Map([["DMCFSJU1", null]]) }).status).toBe("already_sent");
    expect(run({ already: new Map([["DMCFSJU1", null]]), accepted: new Set(["1:already_sent"]) }).status).toBe("matched");
    expect(run({ template: "{{Course}}" }).status).toBe("missing_field");
  });
  it("catches a PDF that belongs to someone else", () => {
    expect(run({}, undefined, [doc("DMCFSJU1", 1, "DMCFSJU1_Vikram Shah.pdf")]).status).toBe("name_mismatch");
    expect(differentName("DMCFSJU1_Enrollment Letter.pdf", "DMCFSJU1", "Asha Rao")).toBeUndefined();
    expect(differentName("DMCFSJU1_RAO_ASHA.pdf", "DMCFSJU1", "Asha Rao")).toBeUndefined();
  });
  it("accepting one doubt never clears another problem", () => {
    const r = check([person("DMCFSJU1", "Asha Rao", "test@gmail.com")], [], apps[0], { accepted: new Set(["1:suspected_dummy"]) })[0];
    expect(r.status).not.toBe("matched");
  });
  it("checks 12,000 students quickly", () => {
    const students = Array.from({ length: 12000 }, (_, i) => person(`DMCFSJU${i}`, "Asha Rao", `student${i}@gmail.com`));
    const start = performance.now(), rows = check(students, students.map((s, i) => doc(s.enrollmentNo, i + 1)), apps[0]);
    expect(rows.every((r) => r.status === "matched")).toBe(true);
    expect(performance.now() - start).toBeLessThan(4000);
  });
});

describe("Broadcasts audience consent", () => {
  it("requires email and opt-in dates and holds invalid, future, or duplicate contacts", () => {
    const { contacts, error } = parseBroadcastCsv([
      "Name,Email,consented_at,Course",
      "Asha,asha@example.org,2025-09-01,BBA",
      "No date,nodate@example.org,,MBA",
      "Future,future@example.org,2999-01-01,MCA",
      "Duplicate,asha@example.org,2025-09-01,BCom",
    ].join("\n"));
    expect(error).toBeUndefined();
    expect(contacts[0]).toMatchObject({ email: "asha@example.org", name: "Asha", issue: undefined, fields: { Course: "BBA" } });
    expect(contacts.slice(1).map(c => c.issue)).toEqual(["No valid opt-in date", "Opt-in date is in the future", "Duplicate address in this CSV"]);
    expect(parseBroadcastCsv("Name,Email\nAsha,asha@example.org").error).toMatch(/consented_at/);
  });
  it("provides an Excel template and imports Excel date cells as prior consent dates", () => {
    const template = createBroadcastTemplate();
    expect(XLSX.utils.sheet_to_json(template.Sheets.Audience, { header: 1 })[0]).toEqual(["Email", "Name", "consented_at", "Course"]);
    expect(template.SheetNames).toContain("Instructions");

    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([
      ["Email", "Name", "consented_at", "Course"],
      ["asha@example.org", "Asha", new Date("2025-09-01T00:00:00.000Z"), "BBA"],
      ["bill@example.org", "Bill", (Date.UTC(2025, 8, 1) - Date.UTC(1899, 11, 30)) / 86400000, "MCA"],
    ]);
    XLSX.utils.book_append_sheet(workbook, sheet, "Audience");
    const bytes = XLSX.write(workbook, { bookType: "xlsx", type: "array", cellDates: true });
    const buffer = bytes instanceof ArrayBuffer ? bytes : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    const imported = parseBroadcastWorkbook(buffer);
    expect(imported.error).toBeUndefined();
    expect(imported.contacts[0]).toMatchObject({ email: "asha@example.org", consentedAt: "2025-09-01T00:00:00.000Z", issue: undefined });
    expect(imported.contacts[1]).toMatchObject({ email: "bill@example.org", consentedAt: "2025-09-01T00:00:00.000Z", issue: undefined });
  });
});

describe("sender", () => {
  const letter = (id, over = {}) => ({ id, round: 1, identifier: "DMCFSJU" + id, student_name: "A", email: `s${id}@x.in`, fields: { Name: "A" }, document_path: "p", sha256: "h", size_bytes: 1000, app_type: "enrollment", subject: "S", body: "Hi {{Name}}", ...over });
  const engine = (letters, answer, over = {}) => {
    let clock = 0; const log = { posts: [], done: new Map(), halts: [], times: [] };
    return { log, from: "x@y.in", now: () => clock, sleep: async (ms) => { clock += ms; }, claim: async () => letters, halt: async (r) => { log.halts.push(r); }, finish: async (l, r) => { log.done.set(l.id, r); }, pdf: async () => ({ base64: "JVBERg==", sha256: "h" }), sanitizeMarketingHtml: html => html, post: async (body, key) => { log.posts.push({ body, key }); log.times.push(clock); return answer(log.posts.length, body); }, ...over };
  };
  it("paces requests and uses a stable retry key", async () => {
    const e = engine(Array.from({ length: 30 }, (_, i) => letter(i + 1)), () => ({ status: 200, body: { id: "m" } }));
    expect(await pump(e, { rate: 5 })).toEqual({ claimed: 30, sent: 30 });
    expect(e.log.times.at(-1)).toBeGreaterThanOrEqual(29 * 200);
    expect(e.log.posts[0].key).toBe("mail-studio-1-1");
    expect(e.log.posts[0].body.attachments[0].filename).toBe("DMCFSJU1.pdf");
  });
  it("stops at the account limit and returns every untried letter to the queue", async () => {
    const e = engine(Array.from({ length: 20 }, (_, i) => letter(i + 1)), (n) => n <= 5 ? { status: 200, body: { id: "m" } } : { status: 429, body: { name: "daily_quota_exceeded", message: "limit" } });
    await pump(e, { parallel: 1 });
    expect(e.log.halts).toHaveLength(1);
    expect(e.log.posts).toHaveLength(6);
    expect([...e.log.done.values()].filter((r) => r.outcome === "defer")).toHaveLength(15);
  });
  it("never sends a PDF that is not the validated file", async () => {
    const e = engine([letter(1)], () => ({ status: 200, body: { id: "m" } }), { pdf: async () => ({ base64: "", sha256: "other" }) });
    await pump(e);
    expect(e.log.posts).toHaveLength(0);
    expect(e.log.done.get(1).outcome).toBe("failed");
  });
  it("sends Broadcasts without a PDF and includes one-click unsubscribe and postal details", async () => {
    const e = engine([letter(1, { app_type: "broadcasts", document_path: "", sha256: "", size_bytes: 0 })], () => ({ status: 200, body: { id: "m" } }), {
      canSendMarketing: async () => true,
      unsubscribeUrl: () => "https://mail.example.test/unsubscribe?token=1.sig",
      postalAddress: "123 Main Street",
      sanitizeMarketingHtml: html => sanitizeHtml(html, MARKETING_HTML_POLICY),
      pdf: async () => { throw new Error("A broadcast must not read a PDF"); },
    });
    expect(await pump(e)).toEqual({ claimed: 1, sent: 1 });
    expect(e.log.posts[0].body).not.toHaveProperty("attachments");
    expect(e.log.posts[0].body.headers).toMatchObject({
      "List-Unsubscribe": "<https://mail.example.test/unsubscribe?token=1.sig>",
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
    expect(e.log.posts[0].body.text).toContain("123 Main Street");
  });
  it("sanitizes custom Broadcast HTML before posting to the provider", async () => {
    const e = engine([letter(1, {
      app_type: "broadcasts", document_path: "", sha256: "", size_bytes: 0,
      body: encodeHtmlBody('<p onclick="alert(1)">Hi {{Name}}</p><script>alert(1)</script><a href="javascript:alert(1)">unsafe</a>'),
    })], () => ({ status: 200, body: { id: "m" } }), {
      canSendMarketing: async () => true,
      unsubscribeUrl: () => "https://mail.example.test/unsubscribe?token=1.sig",
      postalAddress: "123 Main Street",
      sanitizeMarketingHtml: html => sanitizeHtml(html, MARKETING_HTML_POLICY),
    });
    await pump(e);
    const outgoing = e.log.posts[0].body.html;
    expect(outgoing).toContain("<p>Hi A</p>");
    expect(outgoing).not.toMatch(/script|javascript:|onclick/i);
  });
  it("does not send a marketing contact after unsubscribe eligibility is revoked", async () => {
    const e = engine([letter(1, { app_type: "broadcasts", document_path: "", sha256: "", size_bytes: 0 })], () => ({ status: 200, body: { id: "m" } }), {
      canSendMarketing: async () => false,
      unsubscribeUrl: () => "https://mail.example.test/unsubscribe?token=1.sig",
      postalAddress: "123 Main Street",
    });
    await pump(e);
    expect(e.log.posts).toHaveLength(0);
    expect(e.log.done.get(1)).toMatchObject({ outcome: "failed", detail: /unsubscribed/ });
  });
  it("treats unclear answers as possibly sent and clear refusals as failed", () => {
    expect(classify({ status: 500, body: {} })).toMatchObject({ outcome: "retry", ambiguous: true });
    expect(classify({ status: 409, body: { name: "concurrent_idempotent_requests" } }).outcome).toBe("retry");
    expect(classify({ status: 409, body: { name: "invalid_idempotent_request" } }).outcome).toBe("unknown");
    expect(classify({ status: 422, body: { name: "validation_error" } }).outcome).toBe("failed");
    expect(classify({ status: 403, body: { name: "validation_error", message: "domain not verified" } }).halt).toMatch(/domain not verified/);
    expect(classify({ status: 429, body: { name: "rate_limit_exceeded" }, retryAfter: 2 })).toMatchObject({ outcome: "defer", wait: 2 });
  });

  describe("Broadcasts unsubscribe tokens", () => {
    it("signs recipient ids and rejects changed tokens", async () => {
      const secret = "this-is-a-long-test-secret-for-mail";
      const token = await signUnsubscribeToken(secret, 42);
      expect(await verifyUnsubscribeToken(secret, token)).toBe(42);
      expect(await verifyUnsubscribeToken(secret, token.replace(/^42/, "43"))).toBeNull();
      expect(await verifyUnsubscribeToken(secret, `${token}x`)).toBeNull();
    });
  });
});

describe("delivery events", () => {
  const key = Buffer.from("a-secret-key-for-tests"), secret = "whsec_" + key.toString("base64"), now = 1800000000000;
  const headers = (body, at = now / 1000, k = key) => new Headers({ "svix-id": "m1", "svix-timestamp": String(at), "svix-signature": "v1,bm8= v1," + createHmac("sha256", k).update(`m1.${at}.${body}`).digest("base64") });
  it("accepts only a genuine, recent signature", async () => {
    expect(await verifySvix(secret, headers("{}"), "{}", now)).toBe(true);
    expect(await verifySvix(secret, headers("{}"), '{"a":1}', now)).toBe(false);
    expect(await verifySvix(secret, headers("{}", now / 1000 - 900), "{}", now)).toBe(false);
    expect(await verifySvix(secret, headers("{}", now / 1000, Buffer.from("wrong")), "{}", now)).toBe(false);
    expect(await verifySvix(secret, new Headers(), "{}", now)).toBe(false);
  });
  it("reads a bounce and ignores mail from elsewhere", () => {
    expect(readEvent("m1", { type: "email.bounced", created_at: "t", data: { email_id: "e", tags: { ms_recipient: "7", ms_round: "2" }, bounce: { type: "Permanent", subType: "NoEmail", message: "No such user" } } })).toMatchObject({ p_recipient: 7, p_round: 2, p_detail: "NoEmail: No such user", p_permanent: true });
    expect(readEvent("m1", { type: "email.delivered", data: { tags: {} } })).toBeNull();
  });
});
