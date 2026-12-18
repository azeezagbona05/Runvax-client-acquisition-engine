'use client';

import { useState, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronLeft, ChevronRight, Zap, Mail, Lock, Download, CheckSquare, Send, X, UserSearch, Search, RefreshCw, LayoutGrid, List, FileSpreadsheet, FileText } from 'lucide-react';

import SearchFormClassic from '@/components/SearchFormClassic';
import SearchForm from '@/components/home/SearchFormHome';
import BusinessGrid from '@/components/BusinessGrid';
import BusinessTable from '@/components/BusinessTable';
import BusinessDrawer from '@/components/BusinessDrawer';
import PromptModal from '@/components/PromptModal';
import QuickFireModal from '@/components/QuickFireModal';
import BulkEmailModal from '@/components/BulkEmailModal';
import { Business, SearchFormData } from '@/types';
import { useProspects } from '@/context/ProspectsContext';
import { useUpgrade } from '@/context/UpgradeContext';
import { useSession } from 'next-auth/react';
import { saveToHistory, getBestTimeStatus } from '@/lib/searchHistory';
import ResultFilterBar from '@/components/ResultFilterBar';
import VerifyEmailModal from '@/components/VerifyEmailModal';
import { detectOpportunities } from '@/lib/opportunity/detect';
import { DEFAULT_FILTERS, applyFilters, type AiFit, type ResultFilters } from '@/lib/resultFilters';
import { scoreProspect } from '@/lib/scoring';
import { useFeature } from '@/context/PlanFeaturesContext';
import { whatsappLink } from '@/lib/phone';
import { buildQuickWAMessage } from '@/lib/waMessage';
import { openOutreachBatch, reportBlocked } from '@/lib/outreachGate';
import { sendWhatsAppBulk, summarizeBulk } from '@/lib/bulkSend';
import { BULK_DM_MAX, bulkFindDecisionMakers, pendingForLookup } from '@/lib/bulkDmLookup';

const PER_PAGE = 20;

interface SearchMeta {
  searchesRemaining: number | null;
  searchesUsed: number | null;
  searchesLimit: number | null;
  plan: string;
  resultsLimit: number;
}

interface ExportMenuProps {
  onCSV: () => void;
  onExcel: () => void;
  onPDF: () => void;
}

function ExportMenu({ onCSV, onExcel, onPDF }: ExportMenuProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  const item = (label: string, Icon: typeof Download, onClick: () => void) => (
    <button
      onClick={() => { onClick(); setOpen(false); }}
      className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-white/5 text-sm text-gray-200 transition-colors"
    >
      <Icon className="w-4 h-4 text-gray-400 flex-shrink-0" /> {label}
    </button>
  );

  return (
    <div className="relative flex-shrink-0" ref={ref}>
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs sm:text-sm font-semibold bg-white/8 text-gray-400 border border-white/10 hover:bg-white/15 hover:text-gray-200 transition-colors"
      >
        <Download className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Export</span>
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-2 w-44 bg-gray-900 border border-white/10 rounded-2xl shadow-2xl overflow-hidden z-30 p-1.5">
          {item('CSV', Download, onCSV)}
          {item('Excel', FileSpreadsheet, onExcel)}
          {item('PDF', FileText, onPDF)}
        </div>
      )}
    </div>
  );
}

interface FinderHomeProps {
  /** From the server: whether the request carried a session. */
  signedIn?: boolean;
  /** Public-site pieces, rendered on the server for signed-out visitors only. */
  header?: ReactNode;
  hero?: ReactNode;
  intro?: ReactNode;
  story?: ReactNode;
  /** The original one-screen finder (served at /find): the classic form, no public-site sections. */
  classic?: boolean;
}

export default function Home({ signedIn = false, header = null, hero = null, intro = null, story = null, classic = false }: FinderHomeProps) {
  const router = useRouter();
  const { data: session } = useSession();
  const { isSaved, get, save, prospects, settings, markOutreachSent, updateStage, incrementToday } = useProspects();
  const { triggerUpgrade } = useUpgrade();
  const canEmailBlast = useFeature('emailBlast');

  const [businesses, setBusinesses]   = useState<Business[]>([]);
  const [loading, setLoading]         = useState(false);
  const [error, setError]             = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [filters, setFilters] = useState<ResultFilters>(DEFAULT_FILTERS);
  const [page, setPage]               = useState(0);
  const [searchMeta, setSearchMeta]   = useState<SearchMeta | null>(null);
  const [lastSearch, setLastSearch]   = useState<{ industry: string; location: string } | null>(null);

  const [selectMode, setSelectMode]         = useState(false);
  const [selectedIds, setSelectedIds]       = useState<Set<string>>(new Set());
  const [resultsView, setResultsView]       = useState<'grid' | 'table'>('grid');
  const [bulkSending, setBulkSending]       = useState(false);
  const [bulkProgress, setBulkProgress]     = useState<{ done: number; total: number } | null>(null);

  const [selected, setSelected]             = useState<Business | null>(null);
  const [initialDrawerAction, setInitialDrawerAction] = useState<'outreach' | 'proposal' | 'weakness' | null>(null);
  const [detailLoading, setDetailLoading]   = useState(false);
  const [generatedPrompt, setGeneratedPrompt] = useState<string | null>(null);
  const [generating, setGenerating]         = useState(false);
  const [showQuickFire, setShowQuickFire]   = useState(false);
  const [showBulkEmail, setShowBulkEmail]   = useState(false);
  const [bulkEmailTargets, setBulkEmailTargets] = useState<Business[]>([]);
  const [guestGate, setGuestGate]           = useState(false);
  const [guestStats, setGuestStats]         = useState({ total: 0, noWebsite: 0, location: '' });
  const [generateError, setGenerateError]   = useState<string | null>(null);

  const [cacheInfo, setCacheInfo] = useState<{ cachedAt: string } | null>(null);
  const [lastSearchData, setLastSearchData] = useState<SearchFormData | null>(null);

  // Signed-out visitors see the public site around the workspace until they run a search;
  // then the results take over the page, exactly as before.
  const isGuest = !signedIn && !session?.user;
  const showMarketing = !classic && isGuest && !hasSearched;

  // Load-more context: tracks the base centre + direction for grid-shift searches
  const [loadMoreCtx, setLoadMoreCtx] = useState<{
    baseLat: number; baseLng: number; radius: number;
    query: string; location: string; country?: string;
    direction: number;  // 0–7, cycles through N NE E SE S SW W NW
  } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [seenIds, setSeenIds] = useState<Set<string>>(new Set());

  // Track whether this guest has used their one free search
  const [guestExhausted, setGuestExhausted] = useState(false);
  useEffect(() => {
    try {
      if (session) {
        localStorage.removeItem('aip_guest_used');
        setGuestExhausted(false);
      } else {
        setGuestExhausted(!!localStorage.getItem('aip_guest_used'));
      }
    } catch { /* */ }
  }, [session]);

  // Restore last-used results view, and persist changes to it.
  useEffect(() => {
    const stored = localStorage.getItem('resultsView');
    if (stored === 'grid' || stored === 'table') setResultsView(stored);
  }, []);
  useEffect(() => { localStorage.setItem('resultsView', resultsView); }, [resultsView]);

  const timeStatus = getBestTimeStatus();

  // Restore search results when navigating back from another page.
  useEffect(() => {
    // Onboarding results take priority — check that key first.
    try {
      const raw = sessionStorage.getItem('aip_onboarding_results');
      if (raw) {
        sessionStorage.removeItem('aip_onboarding_results');
        const d = JSON.parse(raw) as {
          businesses: Business[]; meta: SearchMeta; unlimited: boolean;
          industry: string; location: string;
        };
        if (d.businesses?.length) {
          setBusinesses(d.businesses);
          setSearchMeta({ ...d.meta, resultsLimit: d.unlimited ? Infinity : (d.meta.resultsLimit ?? 20) });
          setLastSearch({ industry: d.industry, location: d.location });
          setHasSearched(true);
          return;
        }
      }
    } catch { /* */ }

    // Restore previous search state (set by the save effect below).
    try {
      const raw = sessionStorage.getItem('aip_search_state');
      if (!raw) return;
      const d = JSON.parse(raw) as {
        businesses: Business[]; hasSearched: boolean;
        searchQuery?: string; page: number;
        searchMeta: (SearchMeta & { unlimited?: boolean }) | null;
        lastSearch: { industry: string; location: string } | null;
      };
      if (!d.businesses?.length) return;
      setBusinesses(d.businesses);
      setHasSearched(d.hasSearched ?? true);
      setSearchQuery(d.searchQuery ?? '');
      setPage(d.page ?? 0);
      if (d.searchMeta) {
        setSearchMeta({
          ...d.searchMeta,
          resultsLimit: d.searchMeta.unlimited ? Infinity : (d.searchMeta.resultsLimit ?? 20),
        });
      }
      setLastSearch(d.lastSearch ?? null);
    } catch { /* */ }
  }, []);

  // Persist search state whenever results or view options change.
  useEffect(() => {
    if (!hasSearched || businesses.length === 0) return;
    try {
      sessionStorage.setItem('aip_search_state', JSON.stringify({
        businesses,
        hasSearched,
        searchQuery,
        page,
        searchMeta: searchMeta
          ? { ...searchMeta, unlimited: searchMeta.resultsLimit === Infinity, resultsLimit: searchMeta.resultsLimit === Infinity ? null : searchMeta.resultsLimit }
          : null,
        lastSearch,
      }));
    } catch { /* storage full */ }
  }, [businesses, hasSearched, searchQuery, page, searchMeta, lastSearch]);

  const handleSearch = async (data: SearchFormData, forceRefresh = false) => {
    setLastSearchData(data);
    // Only block the API call for guests who already used their free search.
    // Never block logged-in users, even if localStorage has the old guest flag.
    if (!session && guestExhausted && businesses.length > 0) {
      setGuestGate(true);
      return;
    }

    if (showMarketing) requestAnimationFrame(() => window.scrollTo({ top: 0 }));
    setLoading(true);
    setError(null);
    setBusinesses([]);
    setLoadMoreCtx(null);
    setSeenIds(new Set());
    setGuestGate(false);  // always reset gate on a fresh search
    setHasSearched(true);
    setSelected(null);
    setGeneratedPrompt(null);
    setCacheInfo(null);
    setPage(0);
    setSearchQuery('');

    try {
      const res = await fetch('/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...data, forceRefresh: forceRefresh || undefined }),
      });
      const json = await res.json();

      if (res.status === 402 && json.code === 'SEARCH_LIMIT') {
        triggerUpgrade('ai_limit');
        setError(json.error || 'Daily search limit reached. Upgrade for more searches.');
        return;
      }
      if (res.status === 403 && (
        json.code === 'LOCATION_BLOCKED' || json.code === 'LOCATION_NOT_ALLOWED' ||
        json.code === 'COUNTRY_BLOCKED' || json.code === 'COUNTRY_NOT_ALLOWED'
      )) {
        setError(json.error || 'This search is not available on your account.');
        return;
      }
      if (!res.ok) throw new Error(json.error || 'Search failed');

      const results: Business[] = json.businesses || [];
      setBusinesses(results);
      setSeenIds(new Set(results.map((b) => b.id)));

      // Compute centroid from returned results so Load More works even without GPS input
      const withLocation = results.filter((b) => b.location);
      if (withLocation.length > 0) {
        const avgLat = withLocation.reduce((s, b) => s + b.location!.latitude, 0) / withLocation.length;
        const avgLng = withLocation.reduce((s, b) => s + b.location!.longitude, 0) / withLocation.length;
        setLoadMoreCtx({
          baseLat: data.lat ?? avgLat,
          baseLng: data.lng ?? avgLng,
          radius: data.radius ?? 5,
          query: data.query,
          location: data.location ?? '',
          country: data.country,
          direction: 0,
        });
      }

      if (json.isGuest) {
        // Show results blurred behind signup gate
        const noWebsite = results.filter((b: Business) => !b.hasWebsite).length;
        setGuestStats({ total: results.length, noWebsite, location: data.location || 'your area' });
        setGuestGate(true);
        // Mark this guest's free attempt as used
        try { localStorage.setItem('aip_guest_used', '1'); setGuestExhausted(true); } catch { /* */ }
        return; // skip search history + meta for guests
      }

      if (json.cached) {
        setCacheInfo({ cachedAt: json.cachedAt });
      } else {
        setCacheInfo(null);
        setSearchMeta({
          searchesRemaining: json.searchesRemaining ?? null,
          searchesUsed:      json.searchesUsed      ?? null,
          searchesLimit:     json.searchesLimit     ?? null,
          plan:              json.plan              ?? 'free',
          resultsLimit:      json.unlimitedResults ? Infinity : (json.resultsLimit ?? 20),
        });
      }

      setLastSearch({ industry: data.industry, location: data.location || 'this area' });

      void saveToHistory({
        industry: data.industry,
        location: data.location || 'GPS',
        totalCount: results.length,
        noWebsiteCount: results.filter((b) => !b.hasWebsite).length,
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setLoading(false);
    }
  };

  // 8 compass directions: N NE E SE S SW W NW (repeated for 3 rings)
  const DIRECTIONS = [
    [1, 0], [0.707, 0.707], [0, 1], [-0.707, 0.707],
    [-1, 0], [-0.707, -0.707], [0, -1], [0.707, -0.707],
  ] as const;
  // Ring offsets: inner 0.5×, middle 1.0×, outer 1.5× — 24 total load-mores
  const RING_OFFSETS = [0.5, 1.0, 1.5] as const;

  const handleLoadMore = async () => {
    if (!loadMoreCtx || loadingMore) return;
    setLoadingMore(true);

    const { baseLat, baseLng, radius, query, location, country, direction } = loadMoreCtx;
    const ring = Math.floor(direction / 8);
    const offsetKm = radius * RING_OFFSETS[Math.min(ring, 2)];
    const latPerKm = 1 / 111;
    const lngPerKm = 1 / (111 * Math.cos(baseLat * Math.PI / 180));
    const [dLat, dLng] = DIRECTIONS[direction % 8];
    const newLat = baseLat + dLat * offsetKm * latPerKm;
    const newLng = baseLng + dLng * offsetKm * lngPerKm;

    try {
      const res = await fetch('/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, lat: newLat, lng: newLng, radius, location, country }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Load more failed');

      const fresh: Business[] = (json.businesses || []).filter(
        (b: Business) => !seenIds.has(b.id)
      );

      if (fresh.length > 0) {
        setBusinesses((prev) => [...prev, ...fresh]);
        setSeenIds((prev) => { const s = new Set(prev); fresh.forEach((b) => s.add(b.id)); return s; });
      }

      setLoadMoreCtx((prev) => prev ? { ...prev, direction: direction + 1 } : null);
    } catch { /* silently fail — show button again */ }
    finally { setLoadingMore(false); }
  };

  // Opening a prospect needs a verified email. Searching and browsing the list stay open to everyone.
  const [verifyPrompt, setVerifyPrompt] = useState<null | 'verify' | 'signup'>(null);

  const handleSelect = async (business: Business, action?: 'outreach' | 'proposal' | 'weakness') => {
    if (!session?.user) { setVerifyPrompt('signup'); return; }
    if (!(session.user as { emailVerified?: unknown }).emailVerified) { setVerifyPrompt('verify'); return; }
    setSelected(business);
    setInitialDrawerAction(action ?? null);
    setGeneratedPrompt(null);
    // OSM businesses have no Google placeId — skip the details fetch
    if (business.id.startsWith('osm_')) return;
    setDetailLoading(true);
    try {
      const res = await fetch(`/api/details?id=${business.id}`);
      const json = await res.json();
      if (res.ok && json.details) {
        setSelected(json.details);
        // Patch the businesses array so cards re-render with enriched fields (e.g. facebookPage)
        setBusinesses(prev => prev.map(b => b.id === json.details.id ? { ...b, ...json.details } : b));
      }
    } catch { /* keep basic data */ }
    finally { setDetailLoading(false); }
  };

  const handleGenerate = async () => {
    if (!selected) return;
    setGenerating(true);
    setGenerateError(null);
    try {
      const res = await fetch('/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ business: selected }),
      });
      if (res.status === 401) { router.push('/auth/signup'); return; }
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Generation failed');
      setGeneratedPrompt(json.prompt);
    } catch (err: unknown) {
      setGenerateError(err instanceof Error ? err.message : 'Failed to generate prompt');
    } finally { setGenerating(false); }
  };

  // Score map: computed once per businesses change, reused everywhere
  const scoreMap = useMemo(
    () => new Map(businesses.map((b) => [b.id, scoreProspect(b)])),
    [businesses],
  );

  const noWebsiteCount = useMemo(() => businesses.filter((b) => !b.hasWebsite).length, [businesses]);
  const hotCount       = useMemo(() => businesses.filter((b) => (scoreMap.get(b.id) ?? 0) >= 8).length, [businesses, scoreMap]);

  // Opportunity density — % of the returned set that has no website
  const noWebsiteRate = businesses.length > 0 ? Math.round((noWebsiteCount / businesses.length) * 100) : 0;
  const density =
    noWebsiteRate >= 60 ? { label: '🔥 High opportunity density', cls: 'bg-orange-500/15 border-orange-500/30 text-orange-400' } :
    noWebsiteRate >= 35 ? { label: '✅ Good opportunity density',  cls: 'bg-green-500/15 border-green-500/25 text-green-400' } :
                          { label: 'Lower density here',           cls: 'bg-white/5 border-white/10 text-gray-400' };

  // Hottest leads always sort to the top — the list itself is the "hottest leads" view.
  const sorted = useMemo(
    () => [...businesses].sort((a, b) => (scoreMap.get(b.id) ?? 0) - (scoreMap.get(a.id) ?? 0)),
    [businesses, scoreMap],
  );

  // AI-system fit per business, from the same detector the outreach modal uses.
  const aiFits = useMemo(() => {
    const m = new Map<string, AiFit>();
    for (const b of businesses) {
      const o = detectOpportunities(b, 'ai_system').all.find((x) => x.type === 'ai_system');
      if (o) m.set(b.id, { score: o.score, band: o.band });
    }
    return m;
  }, [businesses]);

  const afterFilters = useMemo(() => applyFilters(sorted, filters, aiFits), [sorted, filters, aiFits]);

  // Global search — matches name, category, address, phone, or website host.
  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return afterFilters;
    return afterFilters.filter((b) => {
      let host = '';
      if (b.website) { try { host = new URL(b.website).hostname; } catch { host = b.website; } }
      return (
        b.name.toLowerCase().includes(q) ||
        (b.category ?? '').toLowerCase().includes(q) ||
        (b.address ?? '').toLowerCase().includes(q) ||
        (b.phone ?? '').toLowerCase().includes(q) ||
        host.toLowerCase().includes(q)
      );
    });
  }, [afterFilters, searchQuery]);

  const totalPages = Math.ceil(filtered.length / PER_PAGE);
  const paginated  = useMemo(() => filtered.slice(page * PER_PAGE, (page + 1) * PER_PAGE), [filtered, page]);

  // Is Next locked? Free plan gets only 1 page (20 results)
  const resultsLimit    = searchMeta?.resultsLimit ?? Infinity;
  const maxAllowedPages = resultsLimit === Infinity ? totalPages : Math.ceil(resultsLimit / PER_PAGE);
  const nextLocked      = page >= maxAllowedPages - 1 && totalPages > maxAllowedPages;

  // ── Export ──
  const exportRows = () => filtered.map((b) => {
    const stage = get(b.id)?.stage ?? '';
    return {
      Name: b.name, Category: b.category, Address: b.address,
      Phone: b.phone ?? '', Website: b.website ?? '',
      Rating: b.rating ?? '', Reviews: b.reviewCount ?? '',
      Score: scoreProspect(b), Stage: stage,
    };
  });
  const exportFilename = (ext: string) => `prospects-${lastSearch?.location ?? 'export'}.${ext}`;

  const exportCSV = () => {
    const headers = ['Name', 'Category', 'Address', 'Phone', 'Website', 'Rating', 'Reviews', 'Score', 'Stage'];
    const rows = exportRows().map((r) =>
      Object.values(r).map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','));
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = exportFilename('csv');
    a.click(); URL.revokeObjectURL(url);
  };

  const exportExcel = async () => {
    const XLSX = await import('xlsx');
    const ws = XLSX.utils.json_to_sheet(exportRows());
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Prospects');
    XLSX.writeFile(wb, exportFilename('xlsx'));
  };

  const exportPDF = async () => {
    const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
      import('jspdf'), import('jspdf-autotable'),
    ]);
    const doc = new jsPDF({ orientation: 'landscape' });
    const rows = exportRows();
    autoTable(doc, {
      head: [['Name', 'Category', 'Address', 'Phone', 'Website', 'Rating', 'Reviews', 'Score', 'Stage']],
      body: rows.map((r) => Object.values(r).map((v) => String(v))),
      styles: { fontSize: 7 },
      headStyles: { fillColor: [124, 58, 237] },
    });
    doc.save(exportFilename('pdf'));
  };

  // Bulk send
  const waApiConnected = !!(settings.waPhoneNumberId && settings.waTemplateStatus === 'APPROVED');
  const toggleSelect = (id: string) => setSelectedIds((prev) => {
    const next = new Set(prev); next.has(id) ? next.delete(id) : next.add(id); return next;
  });
  const selectAll = () => setSelectedIds(new Set(filtered.map((b) => b.id)));
  const openBulkEmail = (targets: Business[]) => {
    if (!canEmailBlast) { triggerUpgrade('feature', 'Email Blast'); return; }
    setBulkEmailTargets(targets);
    setShowBulkEmail(true);
  };
  const handleBulkSend = async () => {
    const targets = filtered.filter((b) => selectedIds.has(b.id) && b.phone);
    if (!targets.length) return;
    setBulkSending(true);
    setBulkProgress({ done: 0, total: targets.length });
    let result;
    try {
      result = await sendWhatsAppBulk(targets.map((b) => ({ name: b.name, phone: b.phone as string })), { onProgress: (done, total) => setBulkProgress({ done, total }) });
    } finally {
      setBulkSending(false);
      setBulkProgress(null);
    }
    window.alert(summarizeBulk(targets.length, result));
    if (result.sent > 0) { setSelectMode(false); setSelectedIds(new Set()); }
  };

  // Free decision-maker lookup for the checked rows; results land on each card as they arrive.
  const [dmFinding, setDmFinding] = useState<{ done: number; total: number } | null>(null);
  const handleBulkFindDM = async () => {
    if (dmFinding) return;
    const chosen = filtered.filter((b) => selectedIds.has(b.id));
    const targets = pendingForLookup(chosen);
    if (!targets.length) { window.alert('Every selected business has already been checked for a decision-maker.'); return; }
    setDmFinding({ done: 0, total: targets.length });
    let result;
    try {
      result = await bulkFindDecisionMakers(targets, {
        onResult: (id, update) => setBusinesses((prev) => prev.map((b) => (b.id === id ? { ...b, ...update } : b))),
        onProgress: (done, total) => setDmFinding({ done, total }),
      });
    } finally {
      setDmFinding(null);
    }
    const skipped = chosen.length - targets.length;
    const lines = [`Found a named decision-maker for ${result.found} of ${result.checked} businesses checked.`];
    if (result.stopped === 'auth') lines.push('Sign in to look up decision-makers.');
    if (result.stopped === 'rate') lines.push('Paused at the per-minute limit. Wait a minute and run it again to continue.');
    if (skipped > 0 && !result.stopped) lines.push(`${skipped} skipped (already checked, or over the ${BULK_DM_MAX}-per-run limit).`);
    if (result.found < result.checked) lines.push('No one found usually means the website and public listings don\'t name the owner. You can add a name yourself in the outreach window.');
    window.alert(lines.join('\n\n'));
  };

  // Fallback for accounts without the official WhatsApp Business API connected —
  // opens a wa.me tab per selected business, same pattern as Quick-Fire and the
  // pipeline's bulk outreach modal, and logs each as contacted.
  const bulkOpenBusy = useRef(false); // ignore repeated clicks while the server check is in flight
  const handleBulkWhatsAppOpen = async () => {
    if (bulkOpenBusy.current) return;
    bulkOpenBusy.current = true;
    try {
    const targets = filtered.filter((b) => selectedIds.has(b.id) && b.phone);
    if (!targets.length) return;
    const items = targets
      .map((b) => { const msg = buildQuickWAMessage(b); return { b, msg, link: whatsappLink(b, msg) }; })
      .filter((i): i is { b: Business; msg: string; link: string } => !!i.link);
    // One server check for the whole selection: acquisition clinics, suppressed contacts and
    // stale selections are refused individually, and only the allowed ones are opened and logged.
    const { opened, blocked } = await openOutreachBatch(items.map((i) => ({ url: i.link, target: { businessId: i.b.id, phone: i.b.phone } })));
    for (const idx of opened) {
      const { b, msg } = items[idx];
      if (!isSaved(b.id)) await save(b);
      await markOutreachSent(b.id, msg, 'whatsapp');
      await updateStage(b.id, 'contacted');
      void incrementToday();
    }
    reportBlocked(blocked);
    setSelectMode(false);
    setSelectedIds(new Set());
    } finally { bulkOpenBusy.current = false; }
  };

  // ── Scroll tracking for collapsible header ──
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 220);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // ── Pull-to-refresh ──
  const [pullY, setPullY] = useState(0);
  const pullStartY = useRef<number | null>(null);
  const pullThreshold = 72;

  const onPullStart = (e: React.TouchEvent) => {
    if (window.scrollY === 0) pullStartY.current = e.touches[0].clientY;
  };
  const onPullMove = (e: React.TouchEvent) => {
    if (pullStartY.current === null) return;
    const dy = e.touches[0].clientY - pullStartY.current;
    if (dy > 0) setPullY(Math.min(dy, pullThreshold + 20));
  };
  const onPullEnd = () => {
    if (pullY >= pullThreshold && lastSearchData) {
      handleSearch(lastSearchData, true);
    }
    setPullY(0);
    pullStartY.current = null;
  };

  const handleSearchQueryChange = (q: string) => { setSearchQuery(q); setPage(0); };
  const handleFiltersChange = (f: ResultFilters) => { setFilters(f); setPage(0); };
  const scrollToTop = () => window.scrollTo({ top: 0, behavior: 'smooth' });
  const goNext = () => {
    if (nextLocked) { triggerUpgrade('feature'); return; }
    setPage((p) => Math.min(p + 1, totalPages - 1));
    scrollToTop();
  };
  const goPrev = () => { setPage((p) => Math.max(p - 1, 0)); scrollToTop(); };

  const quickFireTargets  = businesses.filter((b) => !b.hasWebsite && b.phone);
  const isSocialOnly      = (b: typeof businesses[0]) =>
    !!b.website && /instagram\.com|facebook\.com|tiktok\.com|twitter\.com|x\.com/.test(b.website);
  const emailBlastTargets = businesses.filter((b) => !b.hasWebsite || isSocialOnly(b));

  // Real competitor names from the same search — businesses that have genuine websites
  const competitorNames = businesses
    .filter((b) => b.hasWebsite && !isSocialOnly(b))
    .slice(0, 3)
    .map((b) => b.name);

  // Searches remaining badge color
  const remainingColor =
    searchMeta?.searchesRemaining == null ? '' :
    searchMeta.searchesRemaining <= 1     ? 'text-red-400 bg-red-500/10 border-red-500/20' :
    searchMeta.searchesRemaining <= 3     ? 'text-orange-400 bg-orange-500/10 border-orange-500/20' :
                                            'text-green-400 bg-green-500/10 border-green-500/20';

  return (
    <div className="min-h-dvh bg-gray-950 text-white" data-rvx-public={isGuest && !classic ? '' : undefined}>
      {header}
      {showMarketing ? hero : null}

      {/* The workspace keeps the same place in the tree whether or not the public site is around it,
          so its state survives the switch from landing to results. */}
      <section id="discover" className={classic ? undefined : showMarketing ? 'rvx rvx-discover' : isGuest ? 'rvx-guest-pad' : undefined}>
        {showMarketing ? intro : null}
        {classic ? (
          <SearchFormClassic onSearch={handleSearch} loading={loading} landing={!hasSearched} businesses={businesses} />
        ) : (
        <SearchForm
          onSearch={handleSearch}
          loading={loading}
          landing={!hasSearched}
          businesses={businesses}
          variant={showMarketing ? 'home' : 'app'}
          signedIn={!isGuest}
        />
        )}
      </section>

      {/* ── Mobile compact sticky bar (shows when scrolled past form) ── */}
      {scrolled && hasSearched && lastSearch && (
        <div
          className="sm:hidden fixed inset-x-0 z-30 bg-gray-900/96 backdrop-blur-md border-b border-white/8 px-4 py-2.5 flex items-center gap-3"
          style={{ top: 'calc(env(safe-area-inset-top) + 3.5rem)' }}
        >
          <div className="flex-1 min-w-0">
            <p className="text-white text-sm font-semibold truncate leading-tight">{lastSearch.industry}</p>
            <p className="text-gray-500 text-xs">{lastSearch.location.split(',')[0]} · {filtered.length} results</p>
          </div>
          <button
            onClick={scrollToTop}
            className="flex-shrink-0 flex items-center gap-1.5 px-3 py-1.5 bg-purple-600/20 text-purple-400 border border-purple-500/30 rounded-xl text-xs font-bold"
          >
            <Search className="w-3 h-3" /> Edit
          </button>
        </div>
      )}

      {hasSearched && (
        <main
          className="max-w-7xl mx-auto px-4 py-4 sm:py-8"
          onTouchStart={onPullStart}
          onTouchMove={onPullMove}
          onTouchEnd={onPullEnd}
        >

          {/* Pull-to-refresh indicator */}
          {pullY > 0 && (
            <div
              className="sm:hidden flex items-center justify-center gap-2 text-purple-400 text-sm font-semibold overflow-hidden transition-all"
              style={{ height: Math.min(pullY, pullThreshold), opacity: pullY / pullThreshold }}
            >
              <RefreshCw className={`w-4 h-4 ${pullY >= pullThreshold ? 'animate-spin text-green-400' : ''}`} />
              <span>{pullY >= pullThreshold ? 'Release to refresh' : 'Pull to refresh'}</span>
            </div>
          )}

          {/* Guest signup gate — overlays blurred results */}
          {guestGate && (
            <div className="relative">
              {/* Blurred results behind gate */}
              <div className="pointer-events-none select-none blur-sm opacity-40 -mt-2">
                <BusinessGrid businesses={businesses.slice(0, 6)} loading={false} error={null} onSelect={() => {}} />
              </div>

              {/* Overlay gate */}
              <div className="absolute inset-0 flex items-start justify-center pt-10 px-4 z-10">
                <div className="bg-gray-900 border border-white/10 rounded-2xl shadow-2xl shadow-black/60 max-w-md w-full p-5 sm:p-8 text-center">
                  <div className="w-16 h-16 bg-gradient-to-br from-purple-600 to-orange-500 rounded-2xl flex items-center justify-center mx-auto mb-5 shadow-xl shadow-purple-900/30">
                    <img src="/logo-icon.png" alt="" className="object-contain w-10 h-10" />
                  </div>

                  {guestStats.noWebsite > 0 ? (
                    <>
                      <div className="inline-flex items-center gap-1.5 bg-orange-500/15 border border-orange-500/25 text-orange-400 text-xs font-bold px-3 py-1.5 rounded-full mb-4">
                        🎯 {guestStats.noWebsite} businesses with no website found
                      </div>
                      <h2 className="text-xl font-black text-white mb-2">
                        Your prospects are ready
                      </h2>
                      <p className="text-gray-400 text-sm mb-6 leading-relaxed">
                        You found <strong className="text-white">{guestStats.total} businesses</strong> in {guestStats.location} —{' '}
                        <strong className="text-orange-400">{guestStats.noWebsite} have no website</strong> and could be your next paying clients.
                        Sign up free to access their details, phone numbers, and AI outreach messages.
                      </p>
                    </>
                  ) : (
                    <>
                      <h2 className="text-xl font-black text-white mb-2">
                        {guestStats.total} businesses found
                      </h2>
                      <p className="text-gray-400 text-sm mb-6 leading-relaxed">
                        Sign up free to access contact details, save prospects, and generate AI outreach messages.
                      </p>
                    </>
                  )}

                  <div className="space-y-3">
                    <button
                      onClick={() => router.push('/auth/signup')}
                      className="w-full bg-gradient-to-r from-purple-600 to-orange-500 hover:from-purple-500 hover:to-orange-400 text-white font-black py-3.5 rounded-xl text-sm transition-all shadow-lg shadow-purple-900/30"
                    >
                      Sign up free — takes 30 seconds
                    </button>
                    <button
                      onClick={() => router.push('/auth/signin')}
                      className="w-full bg-white/5 hover:bg-white/10 border border-white/10 text-gray-400 hover:text-white font-semibold py-3 rounded-xl text-sm transition-colors"
                    >
                      Already have an account? Sign in
                    </button>
                  </div>

                  <p className="text-gray-700 text-xs mt-4">Free plan · No credit card needed</p>
                </div>
              </div>
            </div>
          )}

          {/* Search quota badge */}
          {!guestGate && searchMeta && searchMeta.searchesLimit !== null && (
            <div className={`inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-full border mb-4 ${remainingColor}`}>
              {searchMeta.searchesRemaining === 0
                ? '🔒 No searches left today — upgrade to continue'
                : `🔍 ${searchMeta.searchesRemaining} of ${searchMeta.searchesLimit} searches left today`}
            </div>
          )}

          {/* Opportunity density banner */}
          {!guestGate && !loading && !error && businesses.length > 0 && lastSearch && (
            <div className="mb-5 flex items-center gap-3 bg-gray-800/60 border border-white/8 rounded-2xl px-4 py-3">
              <span className="text-2xl leading-none flex-shrink-0">🎯</span>
              <p className="hidden sm:block text-sm text-gray-300 flex-1 min-w-0">
                Of the top <strong className="text-white">{businesses.length}</strong>{' '}
                <strong className="text-white">{lastSearch.industry.toLowerCase()}</strong> in{' '}
                <strong className="text-white">{lastSearch.location.split(',')[0]}</strong>,{' '}
                <strong className="text-orange-400">{noWebsiteRate}% have no website</strong>.
              </p>
              <p className="sm:hidden text-xs text-gray-300 flex-1 min-w-0">
                <strong className="text-orange-400">{noWebsiteRate}%</strong> no website in{' '}
                <strong className="text-white">{lastSearch.location.split(',')[0]}</strong>
              </p>
              <span className={`flex-shrink-0 text-xs font-bold px-3 py-1.5 rounded-full border whitespace-nowrap ${density.cls}`}>
                {density.label}
              </span>
            </div>
          )}

          {!guestGate && !loading && !error && businesses.length > 0 && (
            <>
              {/* Mobile toolbar — search + actions */}
              <div className="sm:hidden mb-4 space-y-2">
                <div className="flex items-center gap-2">
                  <div className="relative flex-1 min-w-0">
                    <Search className="w-3.5 h-3.5 text-gray-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => handleSearchQueryChange(e.target.value)}
                      placeholder="Search name, category, phone, website…"
                      className="w-full bg-white/5 border border-white/10 rounded-full pl-8 pr-3 py-1.5 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-purple-500/50"
                    />
                  </div>
                  <div className={`flex-shrink-0 flex items-center gap-1 text-[10px] px-2 py-1 rounded-full border ${
                    timeStatus.level === 'low' ? 'bg-red-500/10 border-red-500/30'
                    : timeStatus.level === 'good' ? 'bg-green-500/10 border-green-500/25'
                    : 'bg-amber-500/10 border-amber-500/30'}`}>
                    <span className={`w-1.5 h-1.5 rounded-full ${timeStatus.dot} ${timeStatus.level === 'low' ? 'animate-ping' : 'animate-pulse'}`} />
                    <span className={`font-semibold ${timeStatus.color}`}>{timeStatus.label}</span>
                  </div>
                </div>
                <div className="flex items-center gap-2 overflow-x-auto pb-1 [&::-webkit-scrollbar]:hidden [scrollbar-width:none]">
                  {hotCount > 0 && (
                    <span className="flex-shrink-0 flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-red-500/10 text-red-400 border border-red-500/25">
                      🔥 {hotCount} hot
                    </span>
                  )}
                  <ExportMenu onCSV={exportCSV} onExcel={exportExcel} onPDF={exportPDF} />
                  {quickFireTargets.length > 0 && (
                    <button onClick={() => setShowQuickFire(true)}
                      className="flex-shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs font-bold bg-yellow-500/15 text-yellow-400 border border-yellow-500/25">
                      <Zap className="w-3 h-3" /> {quickFireTargets.length}
                    </button>
                  )}
                  <button
                    onClick={() => openBulkEmail(emailBlastTargets)}
                    className="flex-shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs font-bold bg-blue-500/15 text-blue-400 border border-blue-500/25">
                    {canEmailBlast ? <Mail className="w-3 h-3" /> : <Lock className="w-3 h-3" />} {emailBlastTargets.length}
                  </button>
                  <div className="flex-shrink-0 flex items-center gap-0.5 bg-white/8 border border-white/10 rounded-full p-0.5">
                    <button
                      onClick={() => setResultsView('grid')}
                      title="Grid view"
                      className={`p-1.5 rounded-full transition-colors ${resultsView === 'grid' ? 'bg-white/15 text-white' : 'text-gray-500'}`}>
                      <LayoutGrid className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => setResultsView('table')}
                      title="Table view"
                      className={`p-1.5 rounded-full transition-colors ${resultsView === 'table' ? 'bg-white/15 text-white' : 'text-gray-500'}`}>
                      <List className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <button
                    onClick={() => { setSelectMode((v) => !v); setSelectedIds(new Set()); }}
                    title="Select businesses for bulk WhatsApp or email"
                    className={`flex-shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs font-semibold border transition-colors ${selectMode ? 'bg-green-600/30 text-green-300 border-green-500/40' : 'bg-white/8 text-gray-400 border-white/10'}`}>
                    <CheckSquare className="w-3 h-3" />
                  </button>
                </div>
              </div>

              {/* Desktop toolbar — search + actions */}
              <div className="hidden sm:flex items-center gap-3 mb-6 flex-wrap">

                <div className="relative w-72 flex-shrink-0">
                  <Search className="w-4 h-4 text-gray-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => handleSearchQueryChange(e.target.value)}
                    placeholder="Search name, category, phone, website…"
                    className="w-full bg-white/5 border border-white/10 rounded-full pl-10 pr-3 py-2 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-purple-500/50"
                  />
                </div>

                {hotCount > 0 && (
                  <span className="flex-shrink-0 flex items-center gap-1 px-3 py-1.5 rounded-full text-sm font-semibold bg-red-500/10 text-red-400 border border-red-500/25">
                    🔥 {hotCount} hot leads
                  </span>
                )}

                {/* Time indicator */}
                <div className={`flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full border ${
                  timeStatus.level === 'low'
                    ? 'bg-red-500/10 border-red-500/30'
                    : timeStatus.level === 'good'
                    ? 'bg-green-500/10 border-green-500/25'
                    : 'bg-amber-500/10 border-amber-500/30'
                }`}>
                  <span className="relative flex w-1.5 h-1.5">
                    <span className={`absolute inline-flex h-full w-full rounded-full opacity-75 ${timeStatus.dot} ${
                      timeStatus.level === 'low' ? 'animate-ping' : 'animate-pulse'
                    }`} />
                    <span className={`relative inline-flex w-1.5 h-1.5 rounded-full ${timeStatus.dot}`} />
                  </span>
                  <span className={`font-semibold ${timeStatus.color}`}>{timeStatus.label}</span>
                </div>

                <div className="flex items-center gap-2 ml-auto flex-wrap">
                  {quickFireTargets.length > 0 && (
                    <button
                      onClick={() => setShowQuickFire(true)}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-bold bg-yellow-500/15 text-yellow-400 border border-yellow-500/25 hover:bg-yellow-500/25 transition-colors"
                    >
                      <Zap className="w-3.5 h-3.5" /> Quick-Fire ({quickFireTargets.length})
                    </button>
                  )}
                  <button
                    onClick={() => openBulkEmail(emailBlastTargets)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-bold bg-blue-500/15 text-blue-400 border border-blue-500/25 hover:bg-blue-500/25 transition-colors"
                  >
                    {canEmailBlast ? <Mail className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />} Email Blast ({emailBlastTargets.length})
                  </button>
                  <span className="text-gray-700 text-xs hidden sm:inline">|</span>
                  <div className="flex items-center gap-0.5 bg-white/8 border border-white/10 rounded-full p-0.5">
                    <button
                      onClick={() => setResultsView('grid')}
                      title="Grid view"
                      className={`p-1.5 rounded-full transition-colors ${resultsView === 'grid' ? 'bg-white/15 text-white' : 'text-gray-500 hover:text-gray-300'}`}>
                      <LayoutGrid className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => setResultsView('table')}
                      title="Table view"
                      className={`p-1.5 rounded-full transition-colors ${resultsView === 'table' ? 'bg-white/15 text-white' : 'text-gray-500 hover:text-gray-300'}`}>
                      <List className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <ExportMenu onCSV={exportCSV} onExcel={exportExcel} onPDF={exportPDF} />
                  <button
                    onClick={() => { setSelectMode((v) => !v); setSelectedIds(new Set()); }}
                    title="Select businesses for bulk WhatsApp or email"
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-semibold border transition-colors ${
                      selectMode ? 'bg-green-600/30 text-green-300 border-green-500/40' : 'bg-white/8 text-gray-400 hover:bg-white/15 border-white/10'}`}>
                    <CheckSquare className="w-3.5 h-3.5" /> {selectMode ? 'Cancel select' : 'Select'}
                  </button>
                </div>
              </div>
            </>
          )}

          {/* Filters — presets for common targets plus fine control. Works on the results already loaded. */}
          {!guestGate && !loading && !error && businesses.length > 0 && (
            <ResultFilterBar filters={filters} onChange={handleFiltersChange} shown={afterFilters.length} total={businesses.length} />
          )}

          {/* Auto-prospect queue banner */}
          {(() => {
            const queued = prospects.filter(
              (p) => p.source === 'auto-prospect' && p.stage === 'found' && !p.outreachSentAt
            );
            if (queued.length === 0) return null;
            return (
              <div className="mb-6 bg-purple-900/20 border border-purple-500/25 rounded-2xl px-5 py-4 flex items-start gap-4">
                <div className="w-8 h-8 bg-purple-600/30 rounded-xl flex items-center justify-center flex-shrink-0 mt-0.5">
                  <span className="text-base">🤖</span>
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-bold text-white">
                    Auto Prospecting Agent found {queued.length} new prospect{queued.length !== 1 ? 's' : ''} for you
                  </p>
                  <p className="text-xs text-gray-400 mt-0.5">
                    These are in your Pipeline → review and contact them when ready. Nothing was sent automatically.
                  </p>
                </div>
                <a
                  href="/pipeline"
                  className="flex-shrink-0 text-xs font-bold px-3 py-1.5 bg-purple-600 hover:bg-purple-500 text-white rounded-xl transition-colors"
                >
                  View in Pipeline
                </a>
              </div>
            );
          })()}

          {selectMode && !guestGate && (
            <div className="flex items-center justify-between gap-3 mb-3 px-1">
              <span className="text-sm text-gray-400">
                {selectedIds.size} selected · {filtered.filter((b) => b.phone).length} with phone
              </span>
              <div className="flex items-center gap-2">
                <button onClick={selectAll} className="text-xs text-green-400 hover:text-green-300 font-bold underline underline-offset-2 transition-colors">
                  Select all
                </button>
                <button onClick={() => setSelectedIds(new Set())} className="text-xs text-gray-600 hover:text-gray-400 transition-colors">Clear</button>
              </div>
            </div>
          )}

          {!guestGate && resultsView === 'table' && !loading && !error ? (
            <BusinessTable businesses={paginated} onSelect={handleSelect} selectMode={selectMode} selectedIds={selectedIds} onToggleSelect={toggleSelect} />
          ) : !guestGate && (
            <BusinessGrid businesses={paginated} loading={loading} error={error} onSelect={handleSelect} competitors={competitorNames} selectMode={selectMode} selectedIds={selectedIds} onToggleSelect={toggleSelect} hasSearched={hasSearched} />
          )}

          {/* Bulk action bar — WhatsApp and/or Email for the checked rows */}
          {selectMode && selectedIds.size > 0 && (
            <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 bg-gray-900 border border-white/10 shadow-2xl rounded-2xl px-5 py-3">
              {dmFinding ? (
                <>
                  <div className="w-32 h-1.5 bg-gray-700 rounded-full overflow-hidden">
                    <div className="h-full bg-purple-500 rounded-full transition-all" style={{ width: `${(dmFinding.done / dmFinding.total) * 100}%` }} />
                  </div>
                  <span className="text-sm text-purple-300 font-bold">Finding decision-makers {dmFinding.done}/{dmFinding.total}…</span>
                </>
              ) : bulkSending && bulkProgress ? (
                <>
                  <div className="w-32 h-1.5 bg-gray-700 rounded-full overflow-hidden">
                    <div className="h-full bg-green-500 rounded-full transition-all" style={{ width: `${(bulkProgress.done / bulkProgress.total) * 100}%` }} />
                  </div>
                  <span className="text-sm text-green-400 font-bold">{bulkProgress.done}/{bulkProgress.total} processed…</span>
                </>
              ) : (
                <>
                  <span className="text-sm text-white font-semibold">{selectedIds.size} selected</span>
                  <button
                    onClick={waApiConnected ? handleBulkSend : handleBulkWhatsAppOpen}
                    disabled={bulkSending}
                    title={waApiConnected ? 'Send via the connected WhatsApp Business API' : 'Opens a WhatsApp chat tab for each selected business'}
                    className="flex items-center gap-1.5 text-sm font-bold px-4 py-2 bg-green-600 hover:bg-green-500 text-white rounded-xl transition-colors disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" /> WhatsApp
                  </button>
                  <button
                    onClick={() => openBulkEmail(filtered.filter((b) => selectedIds.has(b.id)))}
                    className="flex items-center gap-1.5 text-sm font-bold px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl transition-colors"
                  >
                    {canEmailBlast ? <Mail className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />} Email
                  </button>
                  <button
                    onClick={handleBulkFindDM}
                    title={`Look up the owner or decision-maker from each business's website and public listings (free, up to ${BULK_DM_MAX} per run)`}
                    className="flex items-center gap-1.5 text-sm font-bold px-4 py-2 bg-purple-600 hover:bg-purple-500 text-white rounded-xl transition-colors"
                  >
                    <UserSearch className="w-3.5 h-3.5" /> Find decision-makers
                  </button>
                  <button onClick={() => { setSelectMode(false); setSelectedIds(new Set()); }} className="text-gray-500 hover:text-gray-300 transition-colors">
                    <X className="w-4 h-4" />
                  </button>
                </>
              )}
            </div>
          )}

          {/* Pagination */}
          {!guestGate && !loading && !error && totalPages > 1 && (
            <div className="mt-8 flex items-center justify-center gap-3">
              <button onClick={goPrev} disabled={page === 0}
                className="flex items-center gap-2 px-4 py-2.5 bg-white/8 hover:bg-white/15 border border-white/10 rounded-xl text-sm font-semibold text-gray-300 disabled:opacity-30 disabled:cursor-not-allowed transition-colors">
                <ChevronLeft className="w-4 h-4" /> Previous
              </button>

              <div className="flex items-center gap-1.5">
                {Array.from({ length: totalPages }).map((_, i) => {
                  const locked = i >= maxAllowedPages;
                  return (
                    <button key={i}
                      onClick={() => {
                        if (locked) { triggerUpgrade('feature'); return; }
                        setPage(i); scrollToTop();
                      }}
                      className={`w-9 h-9 rounded-xl text-sm font-bold transition-colors flex items-center justify-center ${
                        locked
                          ? 'bg-white/5 text-gray-700 border border-white/8 cursor-not-allowed'
                          : i === page
                          ? 'bg-purple-600 text-white'
                          : 'bg-white/8 text-gray-500 hover:bg-white/15 hover:text-white border border-white/10'
                      }`}
                    >
                      {locked ? <Lock className="w-3 h-3" /> : i + 1}
                    </button>
                  );
                })}
              </div>

              <button onClick={goNext}
                disabled={page >= maxAllowedPages - 1 && !nextLocked}
                className={`flex items-center gap-2 px-4 py-2.5 border rounded-xl text-sm font-semibold transition-colors ${
                  nextLocked
                    ? 'bg-orange-500/10 border-orange-500/25 text-orange-400 hover:bg-orange-500/20 cursor-pointer'
                    : page === totalPages - 1
                    ? 'bg-white/8 border-white/10 text-gray-300 opacity-30 cursor-not-allowed'
                    : 'bg-white/8 hover:bg-white/15 border-white/10 text-gray-300'
                }`}
              >
                {nextLocked
                  ? <><Lock className="w-4 h-4" /> Upgrade for More</>
                  : <>Next <ChevronRight className="w-4 h-4" /></>}
              </button>
            </div>
          )}

          {/* Results cap notice for limited plans */}
          {!guestGate && !loading && !error && filtered.length > 0 && (
            <div className="text-center mt-3 space-y-1">
              <p className="text-xs text-gray-600">
                Showing {page * PER_PAGE + 1}–{Math.min((page + 1) * PER_PAGE, filtered.length)} of{' '}
                {filtered.length} businesses
              </p>
              {maxAllowedPages < totalPages && (
                <p className="text-xs text-orange-400/70">
                  Your plan shows {resultsLimit} results per search —{' '}
                  <button onClick={() => triggerUpgrade('feature')} className="underline hover:text-orange-400">
                    upgrade to unlock all {filtered.length}
                  </button>
                </p>
              )}
            </div>
          )}

          {/* Load more from area — 3-ring grid-shift search (24 total directions) */}
          {!guestGate && !loading && !error && session && loadMoreCtx && loadMoreCtx.direction < 24 && (
            <div className="mt-6 flex flex-col items-center gap-2">
              <div className="flex items-center gap-3">
                <div className="h-px w-16 bg-white/8" />
                <span className="text-xs text-gray-600">
                  {businesses.length} businesses found · want more?
                </span>
                <div className="h-px w-16 bg-white/8" />
              </div>
              <button
                onClick={handleLoadMore}
                disabled={loadingMore}
                className="flex items-center gap-2 px-5 py-2.5 bg-purple-600/15 hover:bg-purple-600/25 border border-purple-500/25 hover:border-purple-500/40 text-purple-300 font-bold text-sm rounded-xl transition-all disabled:opacity-60"
              >
                {loadingMore ? (
                  <>
                    <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                    </svg>
                    Searching nearby area…
                  </>
                ) : (
                  <>
                    ＋ Load more from this area
                    <span className="text-[10px] text-purple-400/60 font-normal">
                      ({24 - loadMoreCtx.direction} searches left · ring {Math.floor(loadMoreCtx.direction / 8) + 1}/3)
                    </span>
                  </>
                )}
              </button>
              <p className="text-[11px] text-gray-700">
                {['inner', 'middle', 'outer'][Math.min(Math.floor(loadMoreCtx.direction / 8), 2)]} ring ·{' '}
                {['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][loadMoreCtx.direction % 8]}
              </p>
            </div>
          )}
        </main>
      )}

      {selected && (
        <BusinessDrawer
          business={selected}
          onClose={() => { setSelected(null); setGeneratedPrompt(null); setGenerateError(null); setInitialDrawerAction(null); }}
          onGenerate={handleGenerate}
          generating={generating || detailLoading}
          generateError={generateError}
          initialAction={initialDrawerAction}
        />
      )}
      {generatedPrompt && selected && (
        <PromptModal
          prompt={generatedPrompt}
          businessName={selected.name}
          onClose={() => setGeneratedPrompt(null)}
          onRegenerate={handleGenerate}
          generating={generating}
        />
      )}
      {verifyPrompt && <VerifyEmailModal mode={verifyPrompt} onClose={() => setVerifyPrompt(null)} />}

      {showQuickFire && (
        <QuickFireModal businesses={businesses} onClose={() => setShowQuickFire(false)} />
      )}
      {showBulkEmail && (
        <BulkEmailModal businesses={bulkEmailTargets} onClose={() => setShowBulkEmail(false)} />
      )}

      {showMarketing ? story : null}
    </div>
  );
}
