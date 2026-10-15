import { appFailure } from "../../shared/result.ts";
import type { AppFailure } from "../../shared/result.ts";
import { basicAuth } from "../http/basic-auth.ts";
import { request } from "../http/request.ts";
import type { HttpOptions } from "../http/request.ts";

/**
 * App passwords cannot report their own access, so we try the password against Fastmail's
 * other HTTP services. Mail (IMAP/POP/SMTP) cannot be reached from a browser, but Fastmail's
 * combined "Mail, Contacts & Calendars" access always includes contacts, so the CardDAV probe
 * catches it.
 */
export interface ScopeProbe {
  service: "contacts" | "files";
  url: string;
}

export const SCOPE_PROBES: readonly ScopeProbe[] = [
  { service: "contacts", url: "https://carddav.fastmail.com/dav/addressbooks/" },
  { service: "files", url: "https://myfiles.fastmail.com/" },
];

const PROPFIND_BODY =
  '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>';

/** Services (besides CalDAV) that accept these credentials. Network/server errors throw. */
export async function findExtraAccess(
  username: string,
  password: string,
  http: HttpOptions,
  probes: readonly ScopeProbe[] = SCOPE_PROBES,
): Promise<Array<ScopeProbe["service"]>> {
  const auth = basicAuth(username, password);
  const results = await Promise.all(
    probes.map(async (p) => {
      const res = await request(
        {
          method: "PROPFIND",
          url: p.url,
          headers: {
            Authorization: auth,
            Depth: "0",
            "Content-Type": "application/xml; charset=utf-8",
          },
          body: PROPFIND_BODY,
          allow: [401, 403],
        },
        http,
      );
      return res.status === 401 || res.status === 403 ? null : p.service;
    }),
  );
  return results.filter((s): s is ScopeProbe["service"] => s !== null);
}

/** A minimal resource for the write check; VEVENT for event-only calendars. */
export function writeProbeIcs(component: "VTODO" | "VEVENT", uid: string, stamp: string): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//fastmail-todo//write check//EN",
    `BEGIN:${component}`,
    `UID:${uid}`,
    `DTSTAMP:${stamp}`,
    ...(component === "VEVENT" ? [`DTSTART:${stamp}`] : []),
    "SUMMARY:To Dos for Fastmail write check",
    `END:${component}`,
    "END:VCALENDAR",
  ];
  return `${lines.join("\r\n")}\r\n`;
}

export function readOnlyFailure(): AppFailure {
  return appFailure(
    "READONLY",
    "This app password is read-only. Create a new app password with full Calendars (CalDAV) access.",
  );
}

export function scopeFailure(extra: Array<ScopeProbe["service"]>): AppFailure {
  const what = extra.join(" and ");
  return appFailure(
    "SCOPE",
    `This app password can also access your ${what}. Create a new app password with Calendars (CalDAV) access only.`,
  );
}
