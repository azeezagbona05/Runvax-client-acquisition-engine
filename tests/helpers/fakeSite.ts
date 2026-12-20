import type { HttpDeps, TransportRequest } from '@/lib/knowledge/discovery/http';

/** A fixture internet for the knowledge crawler: URL -> response, hostname -> addresses. Unknown URLs are 404. Records every request. */
export interface FakeResponse { status?: number; headers?: Record<string, string>; body?: string; truncated?: boolean; throws?: string }
export interface FakeSiteSpec { pages: Record<string, FakeResponse | string>; addresses?: Record<string, string[]>; latencyMs?: number; failTimes?: Record<string, number> }

export function fakeWeb(spec: FakeSiteSpec) {
  const requests: Array<{ url: string; address: string; headers: Record<string, string>; userAgent: string }> = [];
  const resolved: string[] = []; const sleeps: number[] = [];
  const failed = new Map<string, number>(); let clock = 1_000_000;
  const deps: HttpDeps = {
    resolve: async (host) => { resolved.push(host); return spec.addresses?.[host] ?? ['93.184.216.34']; },
    transport: async (req: TransportRequest) => {
      requests.push({ url: req.url.href, address: req.address, headers: req.headers, userAgent: req.userAgent });
      clock += spec.latencyMs ?? 0;
      const want = spec.failTimes?.[req.url.href] ?? 0; const n = failed.get(req.url.href) ?? 0;
      if (n < want) { failed.set(req.url.href, n + 1); return { status: 503, headers: {}, body: '', truncated: false }; }
      const raw = spec.pages[req.url.href];
      if (raw === undefined) return { status: 404, headers: { 'content-type': 'text/html' }, body: 'not found', truncated: false };
      const r: FakeResponse = typeof raw === 'string' ? { body: raw } : raw;
      if (r.throws) throw new Error(r.throws);
      const tag = r.headers?.etag; if (tag && req.headers['If-None-Match'] === tag) return { status: 304, headers: { etag: tag }, body: '', truncated: false };
      const isXml = req.url.pathname.endsWith('.xml'); const isTxt = req.url.pathname.endsWith('.txt');
      return { status: r.status ?? 200, headers: r.headers ?? { 'content-type': isXml ? 'application/xml' : isTxt ? 'text/plain' : 'text/html; charset=utf-8' }, body: r.body ?? '', truncated: r.truncated ?? false };
    },
    sleep: async (ms) => { sleeps.push(ms); clock += ms; },
    now: () => clock,
  };
  return { deps, requests, resolved, sleeps };
}

export const html = (title: string, body: string, head = '') => `<!doctype html><html><head><title>${title}</title>${head}</head><body><nav>menu</nav><main>${body}</main><footer>foot</footer></body></html>`;
export const lorem = 'We are a family dental practice offering check-ups, whitening and emergency care for patients of all ages in the city centre. ';
