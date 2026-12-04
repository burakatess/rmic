'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import planningApi from '@/lib/planning-api';
import type { PlanningAnalysis, PlanningYearRow } from '@/types/planning';
import { namers } from './planning-format';

const YEAR_KEY = 'rmic.planning.year';

/** Kontrol Yönetimi'nin ortak planlama yılı: URL (?year=) > son seçim (tarayıcı) > takvim yılı. */
export function readPlanningYear(search: URLSearchParams | null): number {
    const q = Number(search?.get('year'));
    if (Number.isInteger(q) && q >= 2000 && q <= 2100) return q;
    try {
        const s = Number(typeof window !== 'undefined' ? window.localStorage.getItem(YEAR_KEY) : null);
        if (Number.isInteger(s) && s >= 2000 && s <= 2100) return s;
    } catch { /* tarayıcı depolaması kapalı olabilir */ }
    return new Date().getFullYear();
}

export function rememberPlanningYear(year: number) {
    try { window.localStorage.setItem(YEAR_KEY, String(year)); } catch { /* yok say */ }
}

type Mode = 'plan' | 'actual' | 'approved';

interface Ctx {
    year: number;
    setYear: (y: number) => void;
    mode: Mode;
    setMode: (m: Mode) => void;
    years: PlanningYearRow[];
    data: PlanningAnalysis | null;
    loading: boolean;
    error: string | null;
    reload: () => Promise<void>;
    reloadYears: () => Promise<void>;
    names: ReturnType<typeof namers>;
}

const PlanningCtx = createContext<Ctx | null>(null);

export function PlanningProvider({ children }: { children: React.ReactNode }) {
    const search = useSearchParams();
    const router = useRouter();
    const pathname = usePathname();
    const [year, setYearState] = useState<number>(() => readPlanningYear(search));
    const [mode, setMode] = useState<Mode>((search?.get('mode') as Mode) || 'plan');
    const [years, setYears] = useState<PlanningYearRow[]>([]);
    const [data, setData] = useState<PlanningAnalysis | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const requestId = useRef(0);

    const setYear = useCallback((y: number) => {
        setYearState(y);
        rememberPlanningYear(y);
        const p = new URLSearchParams(search?.toString());
        p.set('year', String(y));
        router.replace(`${pathname}?${p.toString()}`, { scroll: false });
    }, [pathname, router, search]);

    useEffect(() => {
        const q = Number(search?.get('year'));
        if (Number.isInteger(q) && q >= 2000 && q <= 2100) setYearState(q);
    }, [search]);

    const reload = useCallback(async () => {
        const id = ++requestId.current;
        setData(previous => previous?.year === year && previous.mode === mode ? previous : null);
        setLoading(true);
        setError(null);
        try {
            const analysis = await planningApi.analysis(year, mode);
            if (id === requestId.current) setData(analysis);
        } catch (err) {
            if (id !== requestId.current) return;
            setData(null);
            setError(err instanceof Error ? err.message : 'Planlama verisi yüklenemedi');
        } finally {
            if (id === requestId.current) setLoading(false);
        }
    }, [year, mode]);

    const reloadYears = useCallback(async () => {
        try { setYears(await planningApi.years()); } catch { setYears([]); }
    }, []);

    useEffect(() => { void reload(); }, [reload]);
    useEffect(() => { void reloadYears(); }, [reloadYears]);
    useEffect(() => { rememberPlanningYear(year); }, [year]);

    const value = useMemo<Ctx>(() => ({ year, setYear, mode, setMode, years, data, loading, error, reload, reloadYears, names: namers(data) }),
        [year, setYear, mode, years, data, loading, error, reload, reloadYears]);
    return <PlanningCtx.Provider value={value}>{children}</PlanningCtx.Provider>;
}

export function usePlanning(): Ctx {
    const c = useContext(PlanningCtx);
    if (!c) throw new Error('usePlanning, PlanningProvider içinde kullanılmalıdır');
    return c;
}
