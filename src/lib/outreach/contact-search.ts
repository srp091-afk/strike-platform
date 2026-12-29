/** Pure helpers for searching outreach contacts and checking queued-only deletion eligibility. */

export type OutreachContactStatusFilter = "all" | "queued" | "sent" | "failed";

export type SearchableOutreachContact = {
  contact_data?: Record<string, string | number | null | undefined> | null;
  strike_status?: string | null;
  is_processing?: boolean;
  name?: string | null;
  phone?: string | null;
  [key: string]: unknown;
};

const METADATA_KEYS = new Set([
  "id",
  "campaign_id",
  "row_index",
  "strike_status",
  "strike_sent_time",
  "strike_message",
  "strike_error",
  "is_processing",
  "created_at",
  "dispatch_after",
  "status",
]);

/** Keeps only digits from a phone string (strips `+`, spaces, hyphens, parentheses, URLs). */
export function normalizePhoneDigits(value: string): string {
  return String(value ?? "").replace(/\D+/g, "");
}

/**
 * Returns true ONLY for unprocessed queued contacts.
 * Strictly false for sent, success, processing, sending, error, failed, skipped, replied, pending, etc.
 */
export function isOutreachContactDeletable(status: string): boolean {
  return typeof status === "string" && status.trim().toLowerCase() === "queued";
}

/** Returns `"processing"` when the worker is actively sending the row, otherwise `strike_status`. */
export function getEffectiveOutreachContactStatus(contact: {
  strike_status?: string | null;
  is_processing?: boolean;
}): string {
  if (contact.is_processing === true) return "processing";
  return String(contact.strike_status ?? "");
}

export function matchesOutreachContactStatus(
  status: string,
  filter: OutreachContactStatusFilter,
): boolean {
  if (filter === "all") return true;
  const normalized = String(status ?? "").trim().toLowerCase();
  if (filter === "queued") return normalized === "queued";
  if (filter === "sent") return normalized === "success" || normalized === "sent";
  if (filter === "failed") return normalized === "error" || normalized === "failed";
  return true;
}

export function parseOutreachStatusFilter(
  raw: string | null | undefined,
): OutreachContactStatusFilter {
  const normalized = String(raw ?? "").trim().toLowerCase();
  if (normalized === "queued") return "queued";
  if (normalized === "sent" || normalized === "success") return "sent";
  if (normalized === "failed" || normalized === "error") return "failed";
  return "all";
}

function collectSearchableValues(contact: SearchableOutreachContact): string[] {
  const values: string[] = [];
  if (typeof contact.name === "string" && contact.name) values.push(contact.name);
  if (typeof contact.phone === "string" && contact.phone) values.push(contact.phone);

  if (contact.contact_data && typeof contact.contact_data === "object" && !Array.isArray(contact.contact_data)) {
    for (const val of Object.values(contact.contact_data)) {
      if (typeof val === "string") {
        if (val) values.push(val);
      } else if (typeof val === "number" && Number.isFinite(val)) {
        values.push(String(val));
      }
    }
    return values;
  }

  for (const [key, val] of Object.entries(contact)) {
    if (METADATA_KEYS.has(key)) continue;
    if (typeof val === "string") {
      if (val) values.push(val);
    } else if (typeof val === "number" && Number.isFinite(val)) {
      values.push(String(val));
    }
  }
  return values;
}

function isPhoneLikeQuery(query: string, queryDigits: string): boolean {
  if (queryDigits.length < 3) return false;
  const withoutWaPrefix = query.replace(/https?:\/\/|wa\.me/gi, "");
  return !/\p{L}/u.test(withoutWaPrefix);
}

/**
 * Matches a contact against a free-text query (name, phone in any format, wa.me links, any column)
 * and an optional status filter (`all` | `queued` | `sent` | `failed`).
 */
export function matchesOutreachContactQuery(
  contact: SearchableOutreachContact,
  rawQuery: string,
  options?: { statusFilter?: OutreachContactStatusFilter },
): boolean {
  if (options?.statusFilter && options.statusFilter !== "all") {
    if (!matchesOutreachContactStatus(String(contact.strike_status ?? ""), options.statusFilter)) {
      return false;
    }
  }

  const query = String(rawQuery ?? "").trim();
  if (!query) return true;

  const needle = query.toLowerCase();
  const values = collectSearchableValues(contact);

  for (const value of values) {
    if (value.toLowerCase().includes(needle)) return true;
  }

  const queryDigits = normalizePhoneDigits(query);
  if (isPhoneLikeQuery(query, queryDigits)) {
    for (const value of values) {
      if (normalizePhoneDigits(value).includes(queryDigits)) return true;
    }
  }

  return false;
}

export function filterOutreachContacts<T extends SearchableOutreachContact>(
  contacts: readonly T[],
  rawQuery: string,
  statusFilter: OutreachContactStatusFilter = "all",
): T[] {
  const hasQuery = String(rawQuery ?? "").trim().length > 0;
  if (!hasQuery && statusFilter === "all") return [...contacts];
  return contacts.filter((contact) =>
    matchesOutreachContactQuery(contact, rawQuery, { statusFilter }),
  );
}
