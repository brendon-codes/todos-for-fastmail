import { escapeXml } from "../xml/escape.ts";

export const NS_DAV = "DAV:";
export const NS_CALDAV = "urn:ietf:params:xml:ns:caldav";
export const NS_CS = "http://calendarserver.org/ns/";
export const NS_APPLE = "http://apple.com/ns/ical/";

const DECL = '<?xml version="1.0" encoding="utf-8"?>';

export const PRINCIPAL_BODY = `${DECL}<d:propfind xmlns:d="DAV:"><d:prop><d:current-user-principal/></d:prop></d:propfind>`;

export const HOME_BODY = `${DECL}<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><c:calendar-home-set/></d:prop></d:propfind>`;

export const COLLECTIONS_BODY = `${DECL}<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/" xmlns:a="http://apple.com/ns/ical/"><d:prop><d:resourcetype/><d:displayname/><c:supported-calendar-component-set/><cs:getctag/><d:sync-token/><a:calendar-color/><a:calendar-order/><d:current-user-privilege-set/></d:prop></d:propfind>`;

export const CTAG_BODY = `${DECL}<d:propfind xmlns:d="DAV:" xmlns:cs="http://calendarserver.org/ns/"><d:prop><cs:getctag/><d:sync-token/></d:prop></d:propfind>`;

export const TODO_QUERY_BODY = `${DECL}<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:getetag/><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VTODO"/></c:comp-filter></c:filter></c:calendar-query>`;

export const DEFAULT_LIST_COLOR = "#0067b9";

export function mkcalendarBody(name: string, color = DEFAULT_LIST_COLOR): string {
  return `${DECL}<c:mkcalendar xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/"><d:set><d:prop><d:displayname>${escapeXml(name)}</d:displayname><c:supported-calendar-component-set><c:comp name="VTODO"/></c:supported-calendar-component-set><a:calendar-color>${escapeXml(color)}</a:calendar-color></d:prop></d:set></c:mkcalendar>`;
}
