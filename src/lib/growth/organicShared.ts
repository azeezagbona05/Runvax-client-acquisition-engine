// Organic Traffic: small pure helpers (no database), shared by the server and the tests.
export const ENGINES: Array<[RegExp, string]> = [
  [/google\./, 'Google'], [/bing\.com/, 'Bing'], [/duckduckgo\.com/, 'DuckDuckGo'], [/yahoo\.com/, 'Yahoo'],
  [/yandex\./, 'Yandex'], [/ecosia\.org/, 'Ecosia'], [/baidu\.com/, 'Baidu'], [/search\.brave\.com/, 'Brave'],
];
export const engineOf = (host: string | null | undefined): string => {
  const h = (host ?? '').toLowerCase();
  return ENGINES.find(([re]) => re.test(h))?.[1] ?? (h ? h : 'Unknown (from a tagged link)');
};

const ASSISTANTS: Array<[RegExp, string]> = [
  [/chatgpt\.com|chat\.openai\.com|chatgpt/, 'ChatGPT'], [/perplexity/, 'Perplexity'], [/claude\.ai/, 'Claude'],
  [/gemini\.google\.com/, 'Gemini'], [/copilot\.microsoft\.com/, 'Copilot'], [/you\.com/, 'You.com'], [/phind\.com/, 'Phind'], [/meta\.ai/, 'Meta AI'],
];
export const assistantOf = (host: string | null | undefined, utmSource?: string | null): string => {
  const s = `${(host ?? '').toLowerCase()} ${(utmSource ?? '').toLowerCase()}`;
  return ASSISTANTS.find(([re]) => re.test(s))?.[1] ?? 'Other assistant';
};

export type PageType = 'Home' | 'Blog' | 'Product and comparison pages' | 'Other';
/** Which kind of page a visit landed on. */
export function pageType(path: string): PageType {
  if (path === '/') return 'Home';
  if (path === '/blog' || path.startsWith('/blog/')) return 'Blog';
  if (/^\/(ai-|for-|vs-|web-design-clients-|email-campaigns|faq|market-brief|visibility-agent|pricing)/.test(path)) return 'Product and comparison pages';
  return 'Other';
}

export const ratio = (part: number, whole: number): number | null => (whole ? part / whole : null);
