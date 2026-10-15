import type { DateValue } from "../../shared/types.ts";
import { dateKeyInZone, dateValueDateKey, dateValueInstant, hasTime } from "../ical/datetime.ts";

export interface DueLabel {
  text: string;
  overdue: boolean;
}

/** Days between two YYYY-MM-DD keys (b - a). */
export function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

export function isOverdue(dv: DateValue, now: number, timeZone: string): boolean {
  if (hasTime(dv)) return dateValueInstant(dv, timeZone) < now;
  return dateValueDateKey(dv, timeZone) < dateKeyInZone(now, timeZone);
}

export function dueLabel(dv: DateValue, now: number, timeZone: string, locale?: string): DueLabel {
  const today = dateKeyInZone(now, timeZone);
  const key = dateValueDateKey(dv, timeZone);
  const diff = dayDiff(today, key);
  // Format calendar dates at noon UTC so the weekday/month never shifts.
  const keyDate = new Date(`${key}T12:00:00Z`);
  let text: string;
  if (diff === 0) text = "Today";
  else if (diff === 1) text = "Tomorrow";
  else if (diff === -1) text = "Yesterday";
  else if (diff > 1 && diff < 7) {
    text = keyDate.toLocaleDateString(locale, { weekday: "long", timeZone: "UTC" });
  } else {
    const sameYear = key.slice(0, 4) === today.slice(0, 4);
    text = keyDate.toLocaleDateString(locale, {
      month: "short",
      day: "numeric",
      ...(sameYear ? {} : { year: "numeric" }),
      timeZone: "UTC",
    });
  }
  if (hasTime(dv)) {
    const at = new Date(dateValueInstant(dv, timeZone));
    const time = at.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit", timeZone });
    // ICU builds differ on U+202F before AM/PM; normalize to a plain space.
    text += `, ${time.replaceAll(" ", " ")}`;
  }
  return { text, overdue: isOverdue(dv, now, timeZone) };
}

export function syncedLabel(fetchedAt: number, now: number): string {
  const s = Math.max(0, Math.round((now - fetchedAt) / 1000));
  if (s < 45) return "Synced just now";
  const m = Math.round(s / 60);
  if (m < 60) return `Synced ${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `Synced ${h} h ago`;
  return `Synced ${Math.round(h / 24)} d ago`;
}

export type PriorityLevel = "high" | "medium" | "low" | "none";

export function priorityLevel(p: number): PriorityLevel {
  if (p >= 1 && p <= 4) return "high";
  if (p === 5) return "medium";
  if (p >= 6 && p <= 9) return "low";
  return "none";
}
