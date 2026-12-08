import { type Activity, PRIORITY_LABEL, STATUS_LABEL, type Status } from "../api/types";

export function formatDate(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value.length === 10 ? `${value}T00:00:00Z` : value);
  return date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: value.length === 10 ? "UTC" : undefined,
  });
}

export function timeAgo(value: string, now = Date.now()): string {
  const seconds = Math.round((now - new Date(value).getTime()) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}

export function formatHours(hours: number | null): string {
  if (hours === null) return "—";
  return hours < 48 ? `${Math.round(hours)} h` : `${(hours / 24).toFixed(1)} d`;
}

export function describeActivity(entry: Activity): string {
  const label = (value: string | null) =>
    value && value in STATUS_LABEL
      ? STATUS_LABEL[value as Status]
      : value && value in PRIORITY_LABEL
        ? PRIORITY_LABEL[value as keyof typeof PRIORITY_LABEL]
        : (value ?? "nobody");
  switch (entry.type) {
    case "CREATED":
      return "created the task";
    case "UPDATED":
      return `edited the ${entry.toValue ?? "task"}`;
    case "STATUS_CHANGED":
      return `moved it from ${label(entry.fromValue)} to ${label(entry.toValue)}`;
    case "PRIORITY_CHANGED":
      return `changed priority from ${label(entry.fromValue)} to ${label(entry.toValue)}`;
    case "ASSIGNED":
      return entry.toValue ? `assigned it to ${entry.toValue}` : "unassigned it";
    case "COMMENTED":
      return "commented";
  }
}
