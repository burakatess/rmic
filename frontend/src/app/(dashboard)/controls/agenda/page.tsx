import { redirect } from 'next/navigation';

export default async function LegacyControlList({ searchParams }: {
    searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
    const query = new URLSearchParams({ view: 'periods' });
    for (const [key, values] of Object.entries(await searchParams)) {
        if (key === 'view') continue;
        for (const value of Array.isArray(values) ? values : values === undefined ? [] : [values]) query.append(key, value);
    }
    redirect(`/controls/annual-plan?${query}`);
}
