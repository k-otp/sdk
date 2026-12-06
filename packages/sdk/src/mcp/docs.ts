/**
 * Documentation tools of the local MCP server: search and read the public
 * K-OTP docs. The source is the docs site's own `llms-full.txt` (every page,
 * both languages, as Markdown), fetched once and kept parsed in memory for an
 * hour. No API key is involved.
 */

export const DOCS_ORIGIN = "https://docs.k-otp.dev" as const;
export const DOCS_FULL_TEXT_URL: string = `${DOCS_ORIGIN}/llms-full.txt`;

const DOCS_CACHE_TTL_MS = 60 * 60 * 1000;
const DOCS_FETCH_TIMEOUT_MS = 5_000;
const SNIPPET_MAX_CHARS = 700;
const PAGE_MAX_CHARS = 60_000;

export type DocsLanguage = "en" | "ko";

export type DocsSection = {
  heading: string | null;
  url: string;
  text: string;
  /** Lowercased heading and text, computed once at parse time. */
  searchHeading: string;
  searchText: string;
};

export type DocsPage = {
  title: string;
  url: string;
  path: string;
  language: DocsLanguage;
  body: string;
  sections: DocsSection[];
};

export class DocsUnavailableError extends Error {
  override readonly name = "DocsUnavailableError";
}

export class DocsNotFoundError extends Error {
  override readonly name = "DocsNotFoundError";
}

const PAGE_HEADER = /^# (.+)\n\nURL: (https:\/\/\S+)\n/gm;
const SECTION_HEADING = /^## (.+?)(?: \[#([^\]]+)\])?\s*$/;

const pathOf = (url: string): string => {
  const pathname = new URL(url).pathname.replace(/\/+$/, "");
  return pathname === "" ? "/" : pathname;
};

const languageOf = (path: string): DocsLanguage =>
  path === "/ko" || path.startsWith("/ko/") ? "ko" : "en";

/** Splits a page body into `##` sections, ignoring headings inside code fences. */
const splitSections = (pageUrl: string, body: string): DocsSection[] => {
  const sections: DocsSection[] = [];
  let current: DocsSection = {
    heading: null,
    url: pageUrl,
    text: "",
    searchHeading: "",
    searchText: "",
  };
  // The open fence (``` or ~~~, at least three); only the same character, at least as long, closes it.
  let fence: { char: string; length: number } | null = null;

  for (const line of body.split("\n")) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker) {
      const char = marker[0] ?? "`";
      if (fence === null) {
        fence = { char, length: marker.length };
      } else if (char === fence.char && marker.length >= fence.length) {
        fence = null;
      }
    }
    const match = fence === null ? SECTION_HEADING.exec(line) : null;
    if (match) {
      if (current.text.trim() !== "" || current.heading !== null) {
        sections.push(current);
      }
      const heading = match[1]?.trim() ?? "";
      const anchor = match[2];
      current = {
        heading,
        url: anchor ? `${pageUrl}#${anchor}` : pageUrl,
        text: "",
        searchHeading: heading.toLowerCase(),
        searchText: "",
      };
      continue;
    }
    current.text += `${line}\n`;
  }
  if (current.text.trim() !== "" || current.heading !== null) {
    sections.push(current);
  }
  for (const section of sections) {
    section.searchText = section.text.toLowerCase();
  }
  return sections;
};

export const parseDocsFullText = (text: string): DocsPage[] => {
  const headers = [...text.matchAll(PAGE_HEADER)];
  // Offsets of the language markers (`# Language: ko`), which belong to no page.
  const languageMarkers = [...text.matchAll(/^# Language:/gm)].map(
    (match) => match.index ?? 0,
  );
  const pages: DocsPage[] = [];

  headers.forEach((match, index) => {
    const title = match[1]?.trim() ?? "";
    const url = match[2] ?? "";
    const start = (match.index ?? 0) + match[0].length;
    const next = headers[index + 1];
    let end = next?.index ?? text.length;
    const languageMarker = languageMarkers.find(
      (offset) => offset > start && offset < end,
    );
    if (languageMarker !== undefined) {
      end = languageMarker;
    }
    const body = text.slice(start, end).trim();
    let path: string;
    try {
      path = pathOf(url);
    } catch {
      return;
    }
    pages.push({
      title,
      url,
      path,
      language: languageOf(path),
      body,
      sections: splitSections(url, body),
    });
  });

  return pages;
};

type DocsCache = { pages: DocsPage[]; loadedAt: number };
let docsCache: DocsCache | null = null;

/** Test hook: forget the parsed docs. */
export const resetDocsCache = (): void => {
  docsCache = null;
};

const fetchDocsPages = async (fetcher: typeof fetch): Promise<DocsPage[]> => {
  const now = Date.now();

  let response: Response;
  try {
    response = await fetcher(DOCS_FULL_TEXT_URL, {
      signal: AbortSignal.timeout(DOCS_FETCH_TIMEOUT_MS),
    });
  } catch {
    throw new DocsUnavailableError("The documentation could not be loaded");
  }
  if (!response.ok) {
    throw new DocsUnavailableError(
      `The documentation could not be loaded (HTTP ${response.status})`,
    );
  }

  let text: string;
  try {
    text = await response.text();
  } catch {
    throw new DocsUnavailableError("The documentation could not be loaded");
  }
  const pages = parseDocsFullText(text);
  if (pages.length === 0) {
    throw new DocsUnavailableError("The documentation could not be parsed");
  }
  docsCache = { pages, loadedAt: now };
  return pages;
};

/** Parsed docs, kept for {@link DOCS_CACHE_TTL_MS}. */
export const loadDocsPages = async (
  fetcher: typeof fetch = fetch,
): Promise<DocsPage[]> => {
  if (docsCache && Date.now() - docsCache.loadedAt < DOCS_CACHE_TTL_MS) {
    return docsCache.pages;
  }
  try {
    return await fetchDocsPages(fetcher);
  } catch (error) {
    // A failed refresh keeps serving the last good copy rather than disabling the docs tools.
    if (docsCache && error instanceof DocsUnavailableError) {
      return docsCache.pages;
    }
    throw error;
  }
};

const tokenize = (query: string): string[] =>
  [
    ...new Set(
      query
        .toLowerCase()
        .split(/[^\p{L}\p{N}_]+/u)
        .filter((term) => term.length > 0),
    ),
  ].slice(0, 12);

/** Scoring counts at most this many occurrences of a term in one section. */
const MAX_COUNTED_OCCURRENCES = 10;

const countOccurrences = (haystack: string, needle: string): number => {
  let count = 0;
  let index = haystack.indexOf(needle);
  while (index !== -1 && count < MAX_COUNTED_OCCURRENCES) {
    count += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return count;
};

/** Up to {@link SNIPPET_MAX_CHARS} of the section, starting a little before the first match. */
const snippetOf = (text: string, terms: readonly string[]): string => {
  const compact = text.replace(/\n{3,}/g, "\n\n").trim();
  if (compact.length <= SNIPPET_MAX_CHARS) {
    return compact;
  }
  const lower = compact.toLowerCase();
  const firstMatch = Math.min(
    ...terms.map((term) => lower.indexOf(term)).filter((index) => index !== -1),
    compact.length,
  );
  const start =
    firstMatch === compact.length || firstMatch < SNIPPET_MAX_CHARS / 2
      ? 0
      : Math.min(firstMatch - 100, compact.length - SNIPPET_MAX_CHARS);
  const slice = compact.slice(start, start + SNIPPET_MAX_CHARS).trim();
  return `${start > 0 ? "…" : ""}${slice}${start + SNIPPET_MAX_CHARS < compact.length ? "…" : ""}`;
};

export type DocsSearchHit = {
  page: string;
  section: string | null;
  url: string;
  snippet: string;
};

export const searchDocs = (
  pages: readonly DocsPage[],
  input: { query: string; language?: DocsLanguage; limit?: number },
): DocsSearchHit[] => {
  const terms = tokenize(input.query);
  if (terms.length === 0) {
    return [];
  }
  const language = input.language ?? "en";
  const limit = Math.min(Math.max(Math.trunc(input.limit ?? 5), 1), 10);
  const scored: { score: number; page: DocsPage; section: DocsSection }[] = [];

  for (const page of pages) {
    if (page.language !== language) {
      continue;
    }
    const title = page.title.toLowerCase();
    for (const section of page.sections) {
      const heading = section.searchHeading;
      const text = section.searchText;
      let score = 0;
      let matched = 0;
      for (const term of terms) {
        const inTitle = title.includes(term) ? 4 : 0;
        const inHeading = heading.includes(term) ? 6 : 0;
        const inText = countOccurrences(text, term);
        if (inTitle + inHeading + inText > 0) {
          matched += 1;
        }
        score += inTitle + inHeading + inText;
      }
      if (matched === 0) {
        continue;
      }
      // Prefer sections that match every term.
      score *= matched / terms.length;
      scored.push({ score, page, section });
    }
  }

  scored.sort((left, right) => right.score - left.score);
  // Snippets only for the returned hits.
  return scored.slice(0, limit).map(({ page, section }) => ({
    page: page.title,
    section: section.heading,
    url: section.url,
    snippet: snippetOf(section.text, terms),
  }));
};

/** Accepts a docs URL or path (with or without `.mdx`, query or fragment). */
export const normalizeDocsPath = (input: string): string => {
  const trimmed = input.trim();
  let url: URL;
  try {
    url = new URL(trimmed, DOCS_ORIGIN);
  } catch {
    throw new DocsNotFoundError("Not a docs URL or path");
  }
  if (url.origin !== DOCS_ORIGIN) {
    throw new DocsNotFoundError(`Only pages on ${DOCS_ORIGIN} can be read`);
  }
  const pathname = url.pathname.replace(/\.mdx$/, "").replace(/\/+$/, "");
  return pathname === "" ? "/" : pathname;
};

export const readDocsPage = (
  pages: readonly DocsPage[],
  input: string,
): string => {
  const path = normalizeDocsPath(input);
  const page = pages.find((candidate) => candidate.path === path);
  if (!page) {
    throw new DocsNotFoundError(
      `No docs page at ${path}. Use search_docs to find the page URL.`,
    );
  }
  const text = `# ${page.title}\n\nURL: ${page.url}\n\n${page.body}`;
  return text.length <= PAGE_MAX_CHARS
    ? text
    : `${text.slice(0, PAGE_MAX_CHARS)}\n\n…(truncated)`;
};
