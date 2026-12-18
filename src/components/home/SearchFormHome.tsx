'use client';

import { useState, useRef, useEffect, useMemo } from 'react';
import Link from 'next/link';
import {
  Search, MapPin, Loader2, Clock, Sparkles, ChevronDown, X, ArrowLeft, Navigation, Map as MapIcon,
  Radar, SlidersHorizontal, Globe2, Building2, Check, ArrowRight,
} from 'lucide-react';
import { SearchFormData, Business } from '@/types';
import { getSearchHistory, getBestTimeStatus, SearchHistoryEntry } from '@/lib/searchHistory';
import { AREAS, STATES, TIER_CONFIG, Area } from '@/lib/areas';
import SearchMap from '@/components/SearchMap';
import { PREFILL_EVENT, FOCUS_EVENT, type DiscoveryPrefill } from '@/components/home/discoveryEvents';
import '@/components/home/home.css';

const INDUSTRIES = [
  'Restaurants & Eateries', 'Beauty Salons & Spas', 'Barbers & Hair Salons',
  'Schools & Private Tutors', 'Clinics & Hospitals', 'Dental Clinics', 'Pharmacies & Chemists', 'Pharmaceutical Companies',
  'Real Estate Agencies', 'Hotels & Guesthouses', 'Event Centers & Halls',
  'Law Firms', 'Auto Workshops & Mechanics', 'Fashion & Boutiques',
  'Photography Studios', 'Gyms & Fitness Centers', 'Construction & Contractors',
  'Catering Services', 'Churches & Ministries', 'Travel & Tour Agencies',
  'Supermarkets & Stores', 'Laundry & Dry Cleaning', 'Printing & Design Shops',
  'Accounting & Tax Firms',
];

const COUNTRIES = [
  { code: 'NG', name: 'Nigeria',        flag: '🇳🇬' },
  { code: 'GH', name: 'Ghana',          flag: '🇬🇭' },
  { code: 'KE', name: 'Kenya',          flag: '🇰🇪' },
  { code: 'ZA', name: 'South Africa',   flag: '🇿🇦' },
  { code: 'UG', name: 'Uganda',         flag: '🇺🇬' },
  { code: 'TZ', name: 'Tanzania',       flag: '🇹🇿' },
  { code: 'RW', name: 'Rwanda',         flag: '🇷🇼' },
  { code: 'SN', name: 'Senegal',        flag: '🇸🇳' },
  { code: 'CM', name: 'Cameroon',       flag: '🇨🇲' },
  { code: 'US', name: 'United States',  flag: '🇺🇸' },
  { code: 'GB', name: 'United Kingdom', flag: '🇬🇧' },
  { code: 'CA', name: 'Canada',         flag: '🇨🇦' },
  { code: 'OTHER', name: 'Other',       flag: '🌍' },
];

// Inline map preview is built but paused until the Maps API key is set up — flip to true to bring it back.
const SHOW_MAP_PREVIEW = false;

/** Search radius choices. The API applies the radius only around a GPS position (Google location bias). */
const RADII = [2, 5, 10, 25] as const;

// Popular countries first: Nigeria, then alphabetical, Other last
const COUNTRIES_SORTED = [
  COUNTRIES.find((c) => c.code === 'NG')!,
  ...COUNTRIES.filter((c) => c.code !== 'NG' && c.code !== 'OTHER').sort((a, b) => a.name.localeCompare(b.name)),
  COUNTRIES.find((c) => c.code === 'OTHER')!,
];

type CountryOpt = { code: string; name: string; flag: string; popular?: boolean };

/** The flag emoji for a two-letter country code. */
const flagOf = (code: string) =>
  /^[A-Z]{2}$/.test(code) ? String.fromCodePoint(0x1f1e6 + code.charCodeAt(0) - 65, 0x1f1e6 + code.charCodeAt(1) - 65) : '🌍';

/** Popular countries first, then every other country in the world alphabetically, Other last. */
function mergeCountries(all: Array<{ code: string; name: string }>): CountryOpt[] {
  const popular = COUNTRIES_SORTED.filter((c) => c.code !== 'OTHER').map((c) => ({ ...c, popular: true }));
  const rest = all
    .filter((c) => !popular.some((p) => p.code === c.code))
    .map((c) => ({ code: c.code, name: c.name, flag: flagOf(c.code) }));
  return [...popular, ...rest, COUNTRIES.find((c) => c.code === 'OTHER')!];
}

/** What the search is doing, in order. Timed, because the API answers once at the end. */
const STAGES = [
  'Searching business listings',
  'Reading websites, phones and reviews',
  'Ranking the best opportunities',
];

interface SearchFormProps {
  onSearch: (data: SearchFormData, forceRefresh?: boolean) => void;
  loading: boolean;
  landing?: boolean;
  businesses?: Business[];
  /** 'home' sits inside the public site; 'app' is the signed-in workspace. */
  variant?: 'home' | 'app';
  signedIn?: boolean;
}

export default function SearchForm({ onSearch, loading, landing = true, businesses = [], variant = 'app', signedIn = false }: SearchFormProps) {
  const [industry, setIndustry]           = useState('');
  const [country, setCountry]             = useState('NG');
  const [allCountries, setAllCountries]   = useState<CountryOpt[]>(() => mergeCountries([]));
  const [selectedState, setSelectedState] = useState<string | null>(null);
  const [location, setLocation]           = useState('');
  const [selectedTier, setSelectedTier]   = useState<'high' | 'mid' | 'budget' | null>(null);
  const [lat, setLat]                     = useState<number | undefined>();
  const [lng, setLng]                     = useState<number | undefined>();
  const [radius, setRadius]               = useState<number>(5);
  const [fresh, setFresh]                 = useState(false);
  const [advOpen, setAdvOpen]             = useState(false);
  const [geoLoading, setGeoLoading]       = useState(false);
  const [showIndSug, setShowIndSug]       = useState(false);
  const [indActive, setIndActive]         = useState(-1);
  const [showLocSug, setShowLocSug]       = useState(false);
  const [history, setHistory]             = useState<SearchHistoryEntry[]>([]);
  const [timeStatus, setTimeStatus]       = useState<ReturnType<typeof getBestTimeStatus>>({
    label: 'Checking…', color: 'text-gray-500', dot: 'bg-gray-500', level: 'decent',
  });
  const [industryError, setIndustryError] = useState('');
  const [locationError, setLocationError] = useState('');
  const [geoError, setGeoError]           = useState('');
  const [countrySearch, setCountrySearch]         = useState('');
  const [showCountryDd, setShowCountryDd]         = useState(false);
  const [showMobileLocPicker, setShowMobileLocPicker] = useState(false);
  const [mobileLocSearch, setMobileLocSearch]     = useState('');
  const [mobileExpanded, setMobileExpanded]       = useState(false);
  const [elapsed, setElapsed]                     = useState(0);

  // Inline map preview — opens while picking a location, tucks away once you move on
  const [mapOpen, setMapOpen]             = useState(false);
  const mapManuallyClosed                 = useRef(false);
  const openMap = (force = false) => {
    if (force) mapManuallyClosed.current = false;
    if (!mapManuallyClosed.current) setMapOpen(true);
  };
  const closeMapIfAuto = () => { if (!mapManuallyClosed.current) setMapOpen(false); };
  const toggleMap = () => { mapManuallyClosed.current = mapOpen; setMapOpen((v) => !v); };

  const locationRef      = useRef<HTMLInputElement>(null);
  const industryRef      = useRef<HTMLInputElement>(null);
  const mobileLocRef     = useRef<HTMLInputElement>(null);
  const countryDdRef     = useRef<HTMLDivElement>(null);
  const stateSelectRef   = useRef<HTMLSelectElement>(null);
  const submitRef        = useRef<HTMLButtonElement>(null);
  const formRef          = useRef<HTMLFormElement>(null);

  // Search history belongs to a signed-in account; signed-out visitors made a request that could only answer 401.
  useEffect(() => { if (signedIn) getSearchHistory().then(setHistory); }, [signedIn]);
  useEffect(() => { setTimeStatus(getBestTimeStatus(country)); }, [country]);

  // Every country in the world, loaded once (the popular ones show straight away).
  useEffect(() => {
    let live = true;
    fetch('/api/finder/geo')
      .then((r) => r.json())
      .then((j: { countries?: Array<{ code: string; name: string }> }) => { if (live && j.countries?.length) setAllCountries(mergeCountries(j.countries)); })
      .catch(() => { /* popular list stays */ });
    return () => { live = false; };
  }, []);

  useEffect(() => {
    if (!showCountryDd) return;
    const handle = (e: MouseEvent) => {
      if (countryDdRef.current && !countryDdRef.current.contains(e.target as Node)) {
        setShowCountryDd(false);
        setCountrySearch('');
      }
    };
    document.addEventListener('mousedown', handle);
    return () => document.removeEventListener('mousedown', handle);
  }, [showCountryDd]);

  // Progress while a search runs.
  useEffect(() => {
    if (!loading) { setElapsed(0); return; }
    const t0 = Date.now();
    const id = setInterval(() => setElapsed((Date.now() - t0) / 1000), 250);
    return () => clearInterval(id);
  }, [loading]);

  // The public site can fill the form (an example search) or ask for focus (the hero's main button).
  useEffect(() => {
    const onPrefill = (e: Event) => {
      const d = (e as CustomEvent<DiscoveryPrefill>).detail;
      if (!d) return;
      if (d.country) { setCountry(d.country); setSelectedState(null); }
      if (d.industry && INDUSTRIES.includes(d.industry)) setIndustry(d.industry);
      setLocation(d.location ?? '');
      setSelectedTier(null); setLat(undefined); setLng(undefined);
      setIndustryError(''); setLocationError('');
      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => submitRef.current?.focus({ preventScroll: true }), 500);
    };
    const onFocus = () => setTimeout(() => industryRef.current?.focus({ preventScroll: true }), 450);
    window.addEventListener(PREFILL_EVENT, onPrefill);
    window.addEventListener(FOCUS_EVENT, onFocus);
    return () => { window.removeEventListener(PREFILL_EVENT, onPrefill); window.removeEventListener(FOCUS_EVENT, onFocus); };
  }, []);

  const selectedCountry = allCountries.find((c) => c.code === country) ?? COUNTRIES[0];

  // States/regions for this country
  const countryStates = STATES.filter((s) => s.country === country);
  const stateName = selectedState ? STATES.find((s) => s.code === selectedState)?.name ?? null : null;

  // All areas for this country, optionally filtered by selected state
  const stateCities = selectedState
    ? (STATES.find((s) => s.code === selectedState)?.cities ?? [])
    : null;

  const countryAreas = AREAS.filter((a) => {
    if (a.country !== country) return false;
    if (stateCities) return stateCities.includes(a.city);
    return true;
  });

  const filteredCountries = countrySearch.trim()
    ? allCountries.filter((c) =>
        c.name.toLowerCase().includes(countrySearch.toLowerCase()) ||
        c.code.toLowerCase().includes(countrySearch.toLowerCase()),
      )
    : allCountries;

  const indSuggestions = useMemo(() => (industry.trim()
    ? INDUSTRIES.filter((s) => s.toLowerCase().includes(industry.toLowerCase()))
    : INDUSTRIES), [industry]);

  const query = location.toLowerCase().trim();
  const matchedAreas = query
    ? countryAreas.filter((a) =>
        a.name.toLowerCase().includes(query) ||
        a.city.toLowerCase().includes(query) ||
        a.note.toLowerCase().includes(query),
      )
    : countryAreas;

  // Browse mode (no query): group by LGA if areas have lga field, otherwise by city
  const cityGroups: { label: string; areas: Area[] }[] = [];
  if (!query) {
    const groupMap = new Map<string, Area[]>();
    matchedAreas.forEach((a) => {
      const key = a.lga ?? a.city;
      if (!groupMap.has(key)) groupMap.set(key, []);
      groupMap.get(key)!.push(a);
    });
    groupMap.forEach((areas, label) => cityGroups.push({ label, areas }));
  }

  // ── Mobile picker computed values ──
  const mobileLocQuery = mobileLocSearch.toLowerCase().trim();
  const mobileMatchedAreas = mobileLocQuery
    ? countryAreas.filter((a) =>
        a.name.toLowerCase().includes(mobileLocQuery) ||
        a.city.toLowerCase().includes(mobileLocQuery) ||
        a.note.toLowerCase().includes(mobileLocQuery),
      )
    : countryAreas;
  const mobileBrowseGroups: { label: string; areas: Area[] }[] = [];
  if (!mobileLocQuery) {
    const mobileGroupMap = new Map<string, Area[]>();
    mobileMatchedAreas.forEach((a) => {
      const key = a.lga ?? a.city;
      if (!mobileGroupMap.has(key)) mobileGroupMap.set(key, []);
      mobileGroupMap.get(key)!.push(a);
    });
    mobileGroupMap.forEach((areas, label) => mobileBrowseGroups.push({ label, areas }));
  }

  const openMobilePicker = () => {
    setMobileLocSearch(location);
    setShowMobileLocPicker(true);
    setTimeout(() => mobileLocRef.current?.focus(), 80);
  };

  const closeMobilePicker = () => {
    setShowMobileLocPicker(false);
    setMobileLocSearch('');
  };

  const pickLocationMobile = (area: Area) => {
    setLocation(area.name);
    setSelectedTier(area.tier);
    setLat(undefined); setLng(undefined);
    setLocationError('');
    closeMobilePicker();
    if (industry.trim()) runSearch(industry, area.name);
  };

  const showFullForm = landing || mobileExpanded;

  const runSearch = (ind: string, loc: string, lt?: number, ln?: number) => {
    if (!ind.trim() || (!loc.trim() && !lt)) return;
    setMobileExpanded(false);
    const q = lt ? `${ind} near me` : `${ind} in ${loc}`;
    onSearch({ industry: ind, location: loc, country, lat: lt, lng: ln, radius, query: q }, signedIn && fresh ? true : undefined);
  };

  const handleCountryChange = (code: string) => {
    setCountry(code);
    setSelectedState(null);
    setLocation('');
    setSelectedTier(null);
    setLat(undefined);
    setLng(undefined);
    setLocationError('');
    setShowCountryDd(false);
    setCountrySearch('');
    openMap();
    // Auto-focus state if country has states, otherwise focus location
    setTimeout(() => {
      if (stateSelectRef.current) stateSelectRef.current.focus();
      else locationRef.current?.focus();
    }, 80);
  };

  const handleStateChange = (stateCode: string | null) => {
    setSelectedState(stateCode);
    setLocation('');
    setSelectedTier(null);
    setLat(undefined);
    setLng(undefined);
    setLocationError('');
    openMap();
    setTimeout(() => locationRef.current?.focus(), 50);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setIndustryError('');
    setLocationError('');
    if (!industry.trim()) { setIndustryError('Please select a business category.'); return; }
    const isValidCategory = INDUSTRIES.some(
      (s) => s.toLowerCase() === industry.toLowerCase()
    );
    if (!isValidCategory) {
      setIndustryError('Please pick a category from the list — use Google to search for a specific business name.');
      return;
    }
    if (!location.trim() && !lat) { setLocationError('Please enter a location or use your GPS.'); return; }
    setMobileExpanded(false);
    openMap(true);
    runSearch(industry, location, lat, lng);
  };

  const pickIndustry = (s: string) => {
    setIndustry(s); setShowIndSug(false); setIndActive(-1); setIndustryError('');
    if (location.trim() || lat) runSearch(s, location, lat, lng);
    else setTimeout(() => locationRef.current?.focus(), 50);
  };

  const onIndustryKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setShowIndSug(true); setIndActive((i) => Math.min(i + 1, indSuggestions.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setIndActive((i) => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter' && showIndSug && indSuggestions.length > 0) {
      e.preventDefault();
      pickIndustry(indSuggestions[Math.max(indActive, 0)]);
    } else if (e.key === 'Escape') { setShowIndSug(false); }
  };

  const pickLocation = (area: Area) => {
    setLocation(area.name);
    setSelectedTier(area.tier);
    setLat(undefined); setLng(undefined);
    setShowLocSug(false);
    if (industry.trim()) runSearch(industry, area.name);
  };

  const pickHistory = (h: SearchHistoryEntry) => {
    setIndustry(h.industry); setLocation(h.location);
    setLat(undefined); setLng(undefined);
    runSearch(h.industry, h.location);
  };

  const handleGeolocate = () => {
    setGeoError('');
    if (!navigator.geolocation) { setGeoError('Geolocation not supported by your browser.'); return; }
    setGeoLoading(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(pos.coords.latitude); setLng(pos.coords.longitude);
        setLocation('My current location'); setSelectedTier(null);
        setGeoLoading(false); setLocationError('');
        setAdvOpen(true);
      },
      () => { setGeoError('Could not get your location — please type it manually.'); setGeoLoading(false); }
    );
  };

  const clearLocation = () => {
    setLocation(''); setSelectedTier(null); setLat(undefined); setLng(undefined);
    setTimeout(() => locationRef.current?.focus(), 30);
  };

  function timeAgoShort(iso: string) {
    const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    return `${Math.floor(hrs / 24)}d ago`;
  }

  // Progress estimate: approaches 92% over ~20s, the API's usual worst case.
  const pct = loading ? Math.min(92, Math.round(100 * (1 - Math.exp(-elapsed / 7)))) : 0;
  const stage = elapsed < 3 ? 0 : elapsed < 8 ? 1 : 2;

  const Heading = variant === 'home' ? 'h2' : 'h1';
  const hasStates = country !== 'OTHER' && countryStates.length > 0;
  const whereParts = [location || null, stateName, country === 'OTHER' ? null : selectedCountry.name].filter(Boolean) as string[];

  const areaPlaceholder = stateName
    ? `Type an area in ${stateName}…`
    : country === 'OTHER' ? 'Type any city or area…' : `City or area in ${selectedCountry.name}…`;

  return (
    <div className="rvx rvx-ws-shell" data-variant={variant}>
    {/* Mobile compact bar — replaces full form on mobile after first search */}
    {!showFullForm && (
      <div className="sm:hidden"><div className="rvx-ws-compact">
        <button type="button" onClick={() => setMobileExpanded(true)}>
          <Search className="w-4 h-4 flex-shrink-0" style={{ color: 'var(--accent)' }} />
          <div className="min-w-0 flex-1">
            <p className="truncate" style={{ fontSize: '0.88rem', fontWeight: 650, color: 'var(--text)' }}>{industry || 'Search prospects'}</p>
            <p className="truncate" style={{ fontSize: '0.75rem', color: 'var(--text-3)' }}>
              {location || 'Any location'} · {selectedCountry.flag} {selectedCountry.name}
            </p>
          </div>
          <ChevronDown className="w-4 h-4 flex-shrink-0" style={{ color: 'var(--text-3)' }} />
        </button>
      </div></div>
    )}

    <div className={`${variant === 'home' ? 'rvx-wrap-n rvx-discover-stage' : 'rvx-wrap-n'} ${!showFullForm ? 'hidden sm:block' : ''}`} style={variant === 'app' ? { paddingTop: 8, paddingBottom: 8 } : undefined}>
      <form ref={formRef} onSubmit={handleSubmit} className="rvx-ws" id="rvx-discover-form" aria-label="Discover potential clients" data-rvx-ws>
        {/* Window bar */}
        <div className="rvx-ws-top">
          <div className="rvx-ws-title">
            <span className="rvx-ws-title-ico"><Radar className="w-[18px] h-[18px]" /></span>
            <div className="min-w-0">
              <Heading>Discover potential clients</Heading>
              <p>Real businesses from live listings. Pick what they do and where they are.</p>
            </div>
          </div>
          <div className="rvx-ws-meta">
            <span className="rvx-pill" data-level={timeStatus.level} title="How good a moment it is to contact businesses in this country">
              <span className="rvx-pill-dot" /> {timeStatus.label}
            </span>
            {signedIn && (
              <Link href="/market-brief" className="rvx-pill">
                <Sparkles className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} /> Market brief
              </Link>
            )}
          </div>
        </div>

        <div className="rvx-ws-body">
          {/* ── Industry ── */}
          <div className="rvx-field">
            <label className="rvx-label" htmlFor="rvx-industry">
              <span>What kind of business do you want as a client?</span>
            </label>
            <div className="relative">
              <div className="rvx-control rvx-control-lg" data-error={!!industryError} data-open={showIndSug}>
                <Building2 className="w-[18px] h-[18px]" />
                <input
                  id="rvx-industry"
                  ref={industryRef}
                  type="text"
                  role="combobox"
                  aria-expanded={showIndSug}
                  aria-controls="rvx-industry-list"
                  aria-autocomplete="list"
                  autoComplete="off"
                  value={industry}
                  onChange={(e) => { setIndustry(e.target.value); setShowIndSug(true); setIndActive(0); setIndustryError(''); }}
                  onFocus={() => { setShowIndSug(true); closeMapIfAuto(); }}
                  onKeyDown={onIndustryKey}
                  onBlur={() => setTimeout(() => {
                    setShowIndSug(false);
                    // Clear if typed text doesn't match any category
                    setIndustry((cur) => (cur.trim() && !INDUSTRIES.some((s) => s.toLowerCase() === cur.toLowerCase()) ? '' : cur));
                  }, 200)}
                  placeholder="Search categories: dental clinics, law firms, hotels…"
                />
                <div className="rvx-control-end">
                  {industry && (
                    <button type="button" className="rvx-icon-btn" aria-label="Clear category"
                      onMouseDown={(e) => { e.preventDefault(); setIndustry(''); setShowIndSug(true); }}>
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <ChevronDown className={`w-4 h-4 transition-transform ${showIndSug ? 'rotate-180' : ''}`} />
                </div>
              </div>
              {showIndSug && indSuggestions.length > 0 && (
                <div className="rvx-pop">
                  <div className="rvx-pop-list" id="rvx-industry-list" role="listbox">
                    {!industry.trim() && <div className="rvx-pop-group"><span>All categories</span><span>{INDUSTRIES.length}</span></div>}
                    {indSuggestions.map((s, i) => (
                      <button key={s} type="button" role="option" aria-selected={industry === s} data-active={i === indActive}
                        onMouseDown={() => pickIndustry(s)} onMouseEnter={() => setIndActive(i)} className="rvx-opt">
                        <span className="rvx-opt-main">{s}</span>
                        {industry === s && <Check className="w-4 h-4" />}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
            {industryError && <p className="rvx-err" role="alert">{industryError}</p>}
          </div>

          {/* ── Location: country · state · area ── */}
          <div className="rvx-field">
            <span className="rvx-label"><span>Where are they?</span>{selectedTier && <em>{TIER_CONFIG[selectedTier].label} area</em>}</span>
            <div className="rvx-ws-grid rvx-ws-grid-loc">
              {/* Country: one searchable picker for every country */}
              <div className="relative" ref={countryDdRef}>
                <button
                  type="button"
                  className="rvx-control"
                  aria-haspopup="listbox"
                  aria-expanded={showCountryDd}
                  aria-label={`Country: ${selectedCountry.name}`}
                  data-open={showCountryDd}
                  onClick={() => setShowCountryDd((v) => !v)}
                >
                  <span className="rvx-opt-flag">{selectedCountry.flag}</span>
                  <span className="rvx-control-value">{selectedCountry.name}</span>
                  <ChevronDown className={`w-4 h-4 transition-transform ${showCountryDd ? 'rotate-180' : ''}`} />
                </button>
                {showCountryDd && (
                  <div className="rvx-pop" style={{ minWidth: 280 }}>
                    <div className="rvx-pop-search">
                      <div className="rvx-control">
                        <Search className="w-4 h-4" />
                        <input
                          type="text"
                          value={countrySearch}
                          onChange={(e) => setCountrySearch(e.target.value)}
                          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (filteredCountries[0]) handleCountryChange(filteredCountries[0].code); } if (e.key === 'Escape') setShowCountryDd(false); }}
                          placeholder={`Search ${Math.max(allCountries.length - 1, 0)} countries…`}
                          aria-label="Search countries"
                          autoFocus
                        />
                      </div>
                    </div>
                    <div className="rvx-pop-list" role="listbox">
                      {filteredCountries.length === 0 && <p className="rvx-pop-empty">No match</p>}
                      {filteredCountries.map((c, i) => (
                        <div key={c.code}>
                          {!countrySearch && i === 0 && c.popular && <div className="rvx-pop-group">Popular</div>}
                          {!countrySearch && !c.popular && c.code !== 'OTHER' && i > 0 && filteredCountries[i - 1]?.popular && <div className="rvx-pop-group">All countries</div>}
                          <button type="button" role="option" aria-selected={country === c.code} className="rvx-opt"
                            onMouseDown={() => handleCountryChange(c.code)}>
                            <span className="rvx-opt-flag">{c.flag}</span>
                            <span className="rvx-opt-main">{c.name}</span>
                            {country === c.code && <Check className="w-4 h-4" />}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* State / region */}
              <div className="rvx-control" style={!hasStates ? { opacity: 0.55 } : undefined}>
                <Globe2 className="w-4 h-4" />
                <select
                  ref={hasStates ? stateSelectRef : undefined}
                  value={selectedState ?? ''}
                  onChange={(e) => handleStateChange(e.target.value || null)}
                  disabled={!hasStates}
                  aria-label="State or region"
                >
                  <option value="">{hasStates ? 'All states and regions' : 'No regions listed'}</option>
                  {countryStates.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
                </select>
                <ChevronDown className="w-4 h-4 absolute right-3 pointer-events-none" />
              </div>

              {/* Area */}
              <div className="relative">
                {/* Mobile: tapping opens the full-screen picker */}
                <div className="sm:hidden">
                  <button type="button" onClick={openMobilePicker} className="rvx-control" data-error={!!locationError}>
                    <MapPin className="w-4 h-4" />
                    <span className="rvx-control-value" data-empty={!location}>{location || areaPlaceholder}</span>
                  </button>
                </div>
                {/* Desktop: text input with suggestions */}
                <div className="hidden sm:block">
                <div className="rvx-control" data-error={!!locationError} data-open={showLocSug}>
                  <MapPin className="w-4 h-4" />
                  <input
                    ref={locationRef}
                    type="text"
                    value={location}
                    autoComplete="off"
                    aria-label="City or area"
                    onChange={(e) => {
                      setLocation(e.target.value);
                      setSelectedTier(null);
                      setLat(undefined); setLng(undefined);
                      setShowLocSug(true);
                      setLocationError('');
                    }}
                    onFocus={() => setShowLocSug(true)}
                    onBlur={() => setTimeout(() => setShowLocSug(false), 200)}
                    onKeyDown={(e) => { if (e.key === 'Escape') setShowLocSug(false); }}
                    placeholder={areaPlaceholder}
                  />
                  <button type="button" onClick={handleGeolocate} disabled={geoLoading} className="rvx-gps" title="Use my current location">
                    {geoLoading ? <Loader2 className="w-3.5 h-3.5 rvx-spin" /> : <Navigation className="w-3.5 h-3.5" />}
                    <span className="hidden lg:inline">Near me</span>
                  </button>
                </div>
                </div>

                {/* Area suggestions — desktop only */}
                {showLocSug && (query ? matchedAreas.length > 0 : cityGroups.length > 0) && (
                  <div className="hidden sm:block"><div className="rvx-pop">
                    <div className="rvx-pop-list" style={{ maxHeight: 320 }}>
                      {query && matchedAreas.map((area) => (
                        <button key={`${area.lga ?? area.city}-${area.name}`} type="button" onMouseDown={() => pickLocation(area)} className="rvx-opt">
                          <span className="rvx-opt-main">{area.name}<small>{area.lga ? `${area.lga} · ` : ''}{area.note}</small></span>
                          <span className="rvx-tier" data-tier={area.tier}><i />{TIER_CONFIG[area.tier].label}</span>
                        </button>
                      ))}
                      {!query && cityGroups.map(({ label, areas }) => (
                        <div key={label}>
                          <div className="rvx-pop-group"><span>{label}</span><span>{areas.length}</span></div>
                          {areas.map((area) => (
                            <button key={`${area.lga ?? area.city}-${area.name}`} type="button" onMouseDown={() => pickLocation(area)} className="rvx-opt">
                              <span className="rvx-opt-main">{area.name}<small>{area.note}</small></span>
                              <span className="rvx-tier" data-tier={area.tier}><i />{TIER_CONFIG[area.tier].label}</span>
                            </button>
                          ))}
                        </div>
                      ))}
                    </div>
                    {!query && !selectedState && <div className="rvx-pop-foot">Pick a state to narrow down, or type any place in {selectedCountry.name}.</div>}
                  </div></div>
                )}
              </div>
            </div>
            {locationError && <p className="rvx-err" role="alert">{locationError}</p>}
            {geoError && <p className="rvx-err" role="alert">{geoError}</p>}

            {/* Selected location, in words */}
            <div className="rvx-where" aria-live="polite">
              {whereParts.length > 0 && location ? (
                <span className="rvx-where-chip">
                  <MapPin className="w-3.5 h-3.5" /> {whereParts.join(' · ')}
                  <button type="button" aria-label="Clear location" onClick={clearLocation}><X className="w-3 h-3" /></button>
                </span>
              ) : (
                <small>Searching in {stateName ? `${stateName}, ` : ''}{country === 'OTHER' ? 'any country' : selectedCountry.name}. Add a city or area, or use your location.</small>
              )}
            </div>
          </div>

          {/* ── Inline map preview (paused until the Maps key is ready) ── */}
          {SHOW_MAP_PREVIEW && (
            <div>
              <div className="grid overflow-hidden rounded-xl transition-[grid-template-rows] duration-300 ease-out" style={{ gridTemplateRows: mapOpen ? '1fr' : '0fr', border: '1px solid var(--line)' }}>
                <div className="min-h-0 overflow-hidden">
                  <div className="h-[190px]">
                    <SearchMap
                      countryName={country === 'OTHER' ? null : selectedCountry.name}
                      stateName={stateName}
                      areaName={location || null}
                      radiusKm={radius}
                      businesses={businesses}
                      searching={loading}
                    />
                  </div>
                </div>
              </div>
              <button type="button" onClick={toggleMap} className="rvx-adv-toggle" style={{ marginTop: 6 }}>
                <MapIcon className="w-3 h-3" /> {mapOpen ? 'Hide map' : 'Show map'}
              </button>
            </div>
          )}

          {/* ── Advanced filters: only what the search API really takes ── */}
          <div>
            <button type="button" className="rvx-adv-toggle" aria-expanded={advOpen} aria-controls="rvx-adv" onClick={() => setAdvOpen((v) => !v)}>
              <SlidersHorizontal className="w-4 h-4" /> Advanced options
              <ChevronDown className="w-4 h-4 rvx-chev" />
            </button>
            <div className="rvx-adv" data-open={advOpen} id="rvx-adv">
              <div>
                <div className="rvx-adv-in">
                  <div className="rvx-field">
                    <span className="rvx-label"><span>Search radius</span><em>{lat ? 'around your location' : 'used with “Near me”'}</em></span>
                    <div className="rvx-seg" role="group" aria-label="Search radius">
                      {RADII.map((r) => (
                        <button key={r} type="button" aria-pressed={radius === r} disabled={!lat} onClick={() => setRadius(r)}>{r} km</button>
                      ))}
                    </div>
                  </div>
                  {signedIn ? (
                    <label className="rvx-check">
                      <input type="checkbox" checked={fresh} onChange={(e) => setFresh(e.target.checked)} />
                      <span>Fresh results<small>Skip saved results from the last 7 days and search the listings again. Uses one search.</small></span>
                    </label>
                  ) : (
                    <p className="rvx-small" style={{ margin: 0, alignSelf: 'center' }}>
                      After the search you can filter by website, phone, email, named owner, rating, reviews and AI fit.
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* ── Action ── */}
          {loading ? (
            <div className="rvx-progress" role="status" aria-live="polite">
              <div className="flex items-center justify-between gap-3" style={{ fontSize: '0.86rem', fontWeight: 650, color: 'var(--text)' }}>
                <span className="inline-flex items-center gap-2"><Loader2 className="w-4 h-4 rvx-spin" style={{ color: 'var(--accent)' }} /> Discovering {industry ? industry.toLowerCase() : 'businesses'}{location ? ` in ${location}` : ''}…</span>
                <span className="rvx-mono" style={{ color: 'var(--text-3)' }}>{pct}%</span>
              </div>
              <div className="rvx-progress-bar"><i style={{ width: `${pct}%` }} /></div>
              <ul className="rvx-steps">
                {STAGES.map((s, i) => (
                  <li key={s} data-state={i < stage ? 'done' : i === stage ? 'active' : 'todo'}>
                    {i < stage ? <Check className="w-3.5 h-3.5" /> : i === stage ? <Loader2 className="w-3.5 h-3.5 rvx-spin" /> : <span style={{ width: 14 }} />}
                    {s}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="rvx-ws-action">
            <span className="rvx-small hidden md:inline">
              {signedIn ? 'Results are ranked by opportunity. Save the best ones to a lead list.' : 'Try it free. No card needed. Sign up to open full profiles and reach out.'}
            </span>
            <button ref={submitRef} type="submit" disabled={loading} className="rvx-btn rvx-btn-primary">
              {loading
                ? <><Loader2 className="w-5 h-5 rvx-spin" /> Discovering…</>
                : <><Search className="w-5 h-5" /> Discover Potential Clients <ArrowRight className="w-4 h-4 rvx-arrow" /></>}
            </button>
          </div>

          {/* ── Recent searches ── */}
          {landing && history.length > 0 && (
            <div className="rvx-recent">
              <span>Recent</span>
              {history.slice(0, 5).map((h, i) => (
                <button key={i} type="button" onClick={() => pickHistory(h)} disabled={loading}>
                  <Clock className="w-3 h-3" />
                  <b>{h.industry}</b> · {h.location.split(',')[0]}
                  {h.noWebsiteCount > 0 && <em style={{ fontStyle: 'normal', color: '#F97316', fontWeight: 700 }}>{h.noWebsiteCount} no site</em>}
                  <span style={{ color: 'var(--text-3)' }}>{timeAgoShort(h.timestamp)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </form>
    </div>

    {/* ── Mobile full-screen location picker ── */}
    {showMobileLocPicker && (
      <div className="rvx-sheet" role="dialog" aria-modal="true" aria-label="Choose area">
        <div className="rvx-sheet-head">
          <div className="flex items-center gap-3">
            <button type="button" onClick={closeMobilePicker} className="rvx-icon-btn" style={{ width: 36, height: 36 }} aria-label="Back">
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="flex-1 min-w-0">
              <p style={{ margin: 0, fontWeight: 700, fontSize: '0.92rem', color: 'var(--text)' }}>Choose area</p>
              <p className="truncate" style={{ margin: 0, fontSize: '0.75rem', color: 'var(--text-3)' }}>{selectedCountry.flag} {selectedCountry.name}{stateName ? ` · ${stateName}` : ''}</p>
            </div>
            {mobileLocSearch && (
              <button type="button" onClick={() => setMobileLocSearch('')} className="rvx-icon-btn" aria-label="Clear search"><X className="w-4 h-4" /></button>
            )}
          </div>
          <div className="rvx-control">
            <Search className="w-4 h-4" />
            <input
              ref={mobileLocRef}
              type="text"
              value={mobileLocSearch}
              onChange={(e) => setMobileLocSearch(e.target.value)}
              onKeyDown={(e) => {
                // A place that isn't in the list can still be searched: Enter uses what was typed.
                if (e.key === 'Enter' && mobileLocSearch.trim()) {
                  e.preventDefault();
                  setLocation(mobileLocSearch.trim()); setSelectedTier(null); setLat(undefined); setLng(undefined); setLocationError('');
                  closeMobilePicker();
                }
              }}
              placeholder={stateName ? `Search in ${stateName}…` : `Search areas in ${selectedCountry.name}…`}
              aria-label="Search areas"
            />
          </div>
        </div>

        <div className="rvx-sheet-list">
          <button type="button" className="rvx-sheet-row" onClick={() => { handleGeolocate(); closeMobilePicker(); }}>
            <span className="flex items-center gap-3">
              <span className="rvx-ws-title-ico" style={{ width: 36, height: 36 }}><Navigation className="w-4 h-4" /></span>
              <span><b style={{ display: 'block', fontSize: '0.9rem' }}>Use my current location</b><small style={{ color: 'var(--text-3)' }}>GPS</small></span>
            </span>
          </button>

          {mobileLocSearch.trim() && !mobileMatchedAreas.some((a) => a.name.toLowerCase() === mobileLocQuery) && (
            <button type="button" className="rvx-sheet-row" onClick={() => {
              setLocation(mobileLocSearch.trim()); setSelectedTier(null); setLat(undefined); setLng(undefined); setLocationError(''); closeMobilePicker();
            }}>
              <span><b style={{ fontSize: '0.9rem' }}>Search “{mobileLocSearch.trim()}”</b><small style={{ display: 'block', color: 'var(--text-3)' }}>Use this place as typed</small></span>
              <ArrowRight className="w-4 h-4" style={{ color: 'var(--accent)' }} />
            </button>
          )}

          {mobileLocQuery ? (
            mobileMatchedAreas.map((area) => (
              <button key={`${area.lga ?? area.city}-${area.name}`} type="button" className="rvx-sheet-row" data-on={location === area.name} onClick={() => pickLocationMobile(area)}>
                <span className="min-w-0"><span style={{ display: 'block', fontSize: '0.9rem', fontWeight: 600 }}>{area.name}</span><small style={{ color: 'var(--text-3)' }}>{area.lga ? `${area.lga} · ` : ''}{area.note}</small></span>
                <span className="rvx-tier" data-tier={area.tier}><i />{TIER_CONFIG[area.tier].label}</span>
              </button>
            ))
          ) : mobileBrowseGroups.length === 0 ? (
            <p className="rvx-pop-empty">Type any city or area above.</p>
          ) : (
            mobileBrowseGroups.map(({ label, areas }) => (
              <div key={label}>
                <div className="rvx-sheet-group">{label} · {areas.length}</div>
                {areas.map((area) => (
                  <button key={`${area.lga ?? area.city}-${area.name}`} type="button" className="rvx-sheet-row" data-on={location === area.name} onClick={() => pickLocationMobile(area)}>
                    <span className="min-w-0"><span style={{ display: 'block', fontSize: '0.9rem', fontWeight: 600 }}>{area.name}</span><small style={{ color: 'var(--text-3)' }}>{area.note}</small></span>
                    <span className="flex items-center gap-2">
                      {location === area.name && <Check className="w-4 h-4" style={{ color: 'var(--accent)' }} />}
                      <span className="rvx-tier" data-tier={area.tier}><i />{TIER_CONFIG[area.tier].label}</span>
                    </span>
                  </button>
                ))}
              </div>
            ))
          )}
        </div>
      </div>
    )}
    </div>
  );
}
