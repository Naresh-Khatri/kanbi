export type SearchableTask = {
  number: number;
  title: string;
  description: string | null;
};

export type TaskSearchQuery = {
  /** ticket number the whole query names, e.g. "KAN-12", "#12", "12" */
  number: number | null;
  /** true -> only the ticket id may match (prefixed form), not text */
  idOnly: boolean;
  terms: string[];
};

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  "#39": "'",
  nbsp: " ",
};

export function normalizeSearchText(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

function htmlToText(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, e: string) => ENTITIES[e]!);
}

export function parseTaskSearch(
  query: string,
  projectKey: string,
): TaskSearchQuery | null {
  const q = normalizeSearchText(query.trim());
  if (!q) return null;
  const key = normalizeSearchText(projectKey);
  const id = new RegExp(`^(?:${escapeRegExp(key)}\\s*-?\\s*|#)(\\d+)$`).exec(q);
  if (id) return { number: Number(id[1]), idOnly: true, terms: [] };
  const terms = q.split(/\s+/);
  const number = /^\d+$/.test(q) ? Number(q) : null;
  return { number, idOnly: false, terms };
}

/** lowercased text a query's terms are matched against */
export function buildTaskHaystack(
  task: SearchableTask,
  projectKey: string,
  extra: Array<string | null | undefined> = [],
): string {
  return normalizeSearchText(
    [
      `${projectKey}-${task.number}`,
      task.title,
      task.description ? htmlToText(task.description) : "",
      ...extra,
    ]
      .filter(Boolean)
      .join("\n"),
  );
}

export function taskMatchesSearch(
  task: { number: number },
  haystack: string,
  query: TaskSearchQuery,
): boolean {
  if (query.number !== null && task.number === query.number) return true;
  if (query.idOnly) return false;
  return query.terms.every((term) => haystack.includes(term));
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
