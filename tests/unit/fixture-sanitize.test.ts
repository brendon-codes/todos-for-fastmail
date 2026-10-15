import { describe, expect, test } from "bun:test";
import {
  extractCalendarData,
  FIXTURE_USER,
  createFixtureSanitizer,
  xmlUnescape,
} from "../../scripts/fixture-sanitize.ts";

const USER = "Jane.Doe+cal@personal-mail.org";
const PASS = "secret-app-pass-xyz";

const ics = (lines: string[], eol = "\r\n"): string => [...lines, ""].join(eol);

const TODO = ics([
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "PRODID:-//Apple Inc.//iOS 18.0//EN",
  "BEGIN:VTODO",
  "UID:77@janes-macbook.local",
  "DTSTAMP:20261015T120000Z",
  "SUMMARY:Call Alice Smithson about the lease renewal for the Elm Street apartm",
  " ent before Friday",
  "DESCRIPTION:Phone 555-0199\\nSecond line\\, private",
  "ORGANIZER;CN=Jane Doe:mailto:jane.doe+cal@personal-mail.org",
  'ATTENDEE;CN="Smithson, Alice";PARTSTAT=NEEDS-ACTION:mailto:alice@example.com',
  "LOCATION:42 Elm Street",
  "CATEGORIES:Housing,Finance",
  "RESOURCES:Projector",
  "X-SECRET-THING:my diary entry",
  "DUE;VALUE=DATE:20261020",
  "this line is not iCalendar",
  "BEGIN:VALARM",
  "ACTION:DISPLAY",
  "DESCRIPTION:Alarm about Alice",
  "TRIGGER:-PT15M",
  "END:VALARM",
  "END:VTODO",
  "END:VCALENDAR",
]);

const multistatus = (responses: string): string =>
  `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">${responses}</d:multistatus>`;

describe("xmlUnescape and extractCalendarData", () => {
  test("decodes named and numeric entities, keeps unknown ones", () => {
    expect(xmlUnescape("&lt;a&gt; &amp; &quot;&apos; &#13;&#x41;&#X42; &nbsp;")).toBe("<a> & \"' \rAB &nbsp;");
  });

  test("reads escaped text and CDATA payloads", () => {
    const xml = multistatus(
      "<C:calendar-data>A&amp;B&#13;\n</C:calendar-data>" +
        '<calendar-data xmlns="urn:ietf:params:xml:ns:caldav"> <![CDATA[X<Y]]> </calendar-data>',
    );
    expect(extractCalendarData(xml)).toEqual(["A&B\r\n", "X<Y"]);
  });
});

describe("FixtureSanitizer.ics", () => {
  const s = createFixtureSanitizer(USER, PASS);
  const out = s.ics(TODO);

  test("replaces free text with placeholders and keeps structure", () => {
    expect(out).toContain("SUMMARY:To-do 1\r\n");
    expect(out).toContain("DESCRIPTION:Notes line 1\\nNotes line 2\r\n");
    expect(out).toContain("LOCATION:Location\r\n");
    expect(out).toContain("CATEGORIES:Category 1,Category 2\r\n");
    expect(out).toContain("RESOURCES:Resource 1\r\n");
    expect(out).toContain("X-SECRET-THING:redacted\r\n");
    expect(out).toContain("X-FMT-UNPARSEABLE:redacted\r\n");
    expect(out).toContain("DESCRIPTION:Reminder\r\n");
    expect(out).toContain("DUE;VALUE=DATE:20261020\r\n");
    expect(out.endsWith("END:VCALENDAR\r\n")).toBe(true);
  });

  test("maps email addresses and redacts personal parameters", () => {
    expect(out).toContain(`ORGANIZER;CN=redacted:mailto:${FIXTURE_USER}\r\n`);
    expect(out).toContain("ATTENDEE;CN=redacted;PARTSTAT=NEEDS-ACTION:mailto:other-2@example.test\r\n");
    expect(out).toContain("UID:other-1@example.test\r\n");
    expect(s.leaks(out)).toEqual([]);
  });

  test("keeps unchanged folded lines verbatim and supports LF input", () => {
    const folded = "X-APPLE-SORT-ORDER:1\n 23";
    const src = ics(["BEGIN:VCALENDAR", folded, "SUMMARY:Short", "END:VCALENDAR"], "\n");
    const lf = createFixtureSanitizer(USER, PASS).ics(src);
    expect(lf).toBe(ics(["BEGIN:VCALENDAR", folded, "SUMMARY:To-do 0", "END:VCALENDAR"], "\n"));
    expect(createFixtureSanitizer(USER, PASS).ics("BEGIN:VCALENDAR")).toBe("BEGIN:VCALENDAR");
  });
});

describe("FixtureSanitizer.xml", () => {
  test("sanitizes hrefs, display names and escaped calendar-data", () => {
    const s = createFixtureSanitizer(USER, PASS);
    const encoded = encodeURIComponent(USER.toLowerCase());
    const body = multistatus(
      `<d:response><d:href>/dav/calendars/user/${encoded}/Groceries/</d:href>` +
        "<d:propstat><d:prop><d:displayname>Jane&apos;s Groceries</d:displayname>" +
        "<d:sync-token>x</d:sync-token></d:prop></d:propstat></d:response>" +
        `<d:response><d:href>/dav/calendars/user/${encoded}/inbox/</d:href>` +
        "<d:propstat><d:prop><d:displayname/></d:prop></d:propstat></d:response>" +
        `<d:response><d:href>/dav/calendars/user/${encoded}/Groceries/77@janes-macbook.local.ics</d:href>` +
        `<d:propstat><d:prop><C:calendar-data>${TODO.replaceAll("&", "&amp;").replaceAll("\r", "&#13;")}</C:calendar-data></d:prop></d:propstat></d:response>`,
    );
    const out = s.xml(body);
    expect(out).toContain("<d:href>/dav/calendars/user/user%40example.test/collection-1/</d:href>");
    expect(out).toContain("<d:displayname>List 1</d:displayname>");
    expect(out).toContain("<d:href>/dav/calendars/user/user%40example.test/inbox/</d:href>");
    expect(out).toContain("<d:displayname/>");
    expect(out).toContain("/collection-1/other-1@example.test.ics</d:href>");
    expect(out).toContain("UID:other-1@example.test&#13;\n");
    expect(out).not.toContain("\r");
    const [data] = extractCalendarData(out);
    expect(data).toContain("SUMMARY:To-do 1\r\n");
    expect(s.leaks(out)).toEqual([]);
  });

  test("keeps CDATA calendar-data as CDATA", () => {
    const s = createFixtureSanitizer(USER, PASS);
    const out = s.xml(multistatus(`<C:calendar-data><![CDATA[${TODO}]]></C:calendar-data>`));
    expect(out).toContain("<C:calendar-data><![CDATA[BEGIN:VCALENDAR\r\n");
    expect(extractCalendarData(out)[0]).toContain("SUMMARY:To-do 1\r\n");
  });
});

describe("FixtureSanitizer.leaks", () => {
  test("reports categories of anything personal left over", () => {
    const s = createFixtureSanitizer(USER, PASS);
    s.ics(TODO);
    s.xml(multistatus("<d:displayname>Jane Groceries</d:displayname>"));
    expect(s.leaks("clean List 1 To-do 1 Reminder")).toEqual([]);
    expect(s.leaks(`a ${USER.toLowerCase()} b`)).toContain("username");
    expect(s.leaks(`a ${encodeURIComponent(USER.toLowerCase())} b`)).toContain("username");
    expect(s.leaks("hi jane.doe+cal")).toEqual(["username local part"]);
    expect(s.leaks(`x${PASS}x`)).toEqual(["password"]);
    expect(s.leaks("bob@elsewhere.com")).toEqual(["email address"]);
    expect(s.leaks("bad%E0x@elsewhere.com")).toEqual(["email address"]);
    expect(s.leaks("other-1@example.test.ics")).toEqual([]);
    expect(s.leaks("<d:displayname>Jane Groceries</d:displayname>")).toEqual(["display name"]);
    expect(s.leaks("42 Elm Street")).toEqual(["property LOCATION"]);
    expect(s.leaks("Housing")).toEqual(["property CATEGORIES"]);
    expect(s.leaks("Smithson, Alice")).toEqual(["parameter CN"]);
    expect(s.leaks("my diary entry")).toEqual(["property X-SECRET-THING"]);
    // Names can match by chance inside hrefs and PRODID values.
    expect(s.leaks("<d:href>/Housing/</d:href>\r\nPRODID:-//Housing//EN\r\n")).toEqual([]);
  });

  test("skips the local-part check for short usernames and an empty password", () => {
    const s = createFixtureSanitizer("me@x.org", "");
    expect(s.leaks("me and you")).toEqual([]);
  });
});
