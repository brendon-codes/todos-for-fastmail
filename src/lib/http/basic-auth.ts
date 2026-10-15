/** UTF-8 safe `Basic` Authorization header value. */
export function basicAuth(username: string, password: string): string {
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  return `Basic ${btoa(Array.from(bytes, (b) => String.fromCodePoint(b)).join(""))}`;
}
