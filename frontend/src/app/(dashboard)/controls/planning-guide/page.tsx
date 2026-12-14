'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { PermissionGate } from '@/components/auth';
import { Button, EmptyState, ErrorState, LoadingState, PageHeader, PageShell, Tabs } from '@/components/ui';
import planningApi from '@/lib/planning-api';
import { downloadDictionary } from '@/lib/planning-excel';
import type { FieldMeta } from '@/types/planning';

/** Rehber metinleri uygulamanın gerçek çalışma mantığını anlatır (backend: controls/planning, annual-plan, control-scope). */
const GUIDE: { id: string; title: string; body: React.ReactNode }[] = [
    { id: 'envanter', title: 'Kontrol envanteri nasıl oluşturulur, yeni kontrol nasıl eklenir?', body: <>
        <p>Kontrolün <b>ana kimliği</b> (BTK-XXXX) yıllar arasında korunur. Kontrol Envanteri, seçili yılın tanımını ve özelliklerini gösterir. “Yeni Kontrol” formunda tanım, direktörlük/birim, sınıflandırma (kategori, alt kategori, tür, nitelik, yöntem), varsayılan periyot ve planlama varsayılanları (teknik derinlik, süreler, ikinci kontrolcü ihtiyacı) girilir.</p>
        <p>Toplu ekleme için Import ve Export Merkezi’nden şablon indirilir, “EKLE” satırları doldurulur. Sınıflandırma alanlarında yalnız Parametre Yönetimi’ndeki değerler kabul edilir. Birinci ve İkinci Kontrolcü isteğe bağlıdır; doluysa kontrol seçili yılın plan taslağına bu kontrolcülerle eklenir.</p>
        <p>Her değişiklik kontrolün yeni <b>sürümünü</b> oluşturur (Kontrol detayı › Sürüm geçmişi). Planı uygulanmış yıllar kendi donmuş sürümünü kullanır; “Yeni sürüm var” göstergesiyle açıkça güncellenir. Kontrol silinmez; pasife alınır, geçmişi korunur.</p></> },
    { id: 'plan', title: 'Yıllık plan nasıl hazırlanır?', body: <>
        <p>Yıllık Plan ekranında yıl seçilir. Plan, mevcut kayıtları değiştirmeyen bir <b>taslak</b> üzerinde hazırlanır: kontroller kapsama alınır/çıkarılır, yıla özel periyot ve uygulama ayı, birinci ve ikinci kontrolcü, yıla özel süre ve teknik derinlik ve planlanan başlangıç/bitiş tarihleri girilir.</p>
        <p>Durumlar: <b>Taslak → İncelemede → Onay Bekliyor → Onaylandı → Uygulandı</b>; değişiklik talebinde “Revize Ediliyor”. Onaya gönderen kişi planı onaylayamaz (görevler ayrılığı). Onay anında planın değişmez bir <b>revizyon kaydı</b> (parametreler, tatiller, ekip, kalemler, toplamlar) saklanır. “Uygula” adımı Dönem Kontrollerini ve dönem görevlerini tek işlemde oluşturur/günceller.</p></> },
    { id: 'gecis', title: 'Önceki yıldan yeni yıla nasıl geçilir?', body: <>
        <ol className="ml-5 list-decimal space-y-1"><li>Parametre Yönetimi › Planlama yılları’ndan yeni yıl oluşturulur; parametre seti (ve isteğe bağlı ekip kapasite profilleri) önceki yıldan kopyalanır.</li>
            <li>Resmî tatiller yeni yıl için girilir (dini bayramlar otomatik hesaplanmaz).</li>
            <li>Yıllık Plan’da “Önceki yıldan kopyala” ile kapsam, takvim ve (isteğe bağlı) atamalar alınır. Pasif kullanıcıların atamaları kopyalanmaz.</li>
            <li>Yeni, pasife alınmış ve revize edilmiş kontroller Yıllar Arası Karşılaştırma ve Ana Sayfa’daki “önceki yıla göre değişim” ile incelenir.</li>
            <li>Dengeli dağıtım, ekip ve kapasite kontrol edilir, plan onaya sunulur ve uygulanır.</li></ol>
        <p>Önceki yılın kontrolleri, testleri, bulguları, aksiyonları ve ilişkileri değişmez; karşılaştırma kalıcı kontrol kimliği üzerinden yapılır.</p></> },
    { id: 'otomatik', title: 'Otomatik planlama nasıl yapılır?', body: <>
        <p><b>Dengeli dağıtım</b> (Periyodik Dağılım ekranı): her 2/3/4/6 aylık ve yıllık kontrol için tüm başlangıç ayları denenir; aylık iş yükü/kapasite oranlarının kareleri toplamını en küçük yapan ay grubu seçilir. Sonuç deterministiktir, tekrar çalıştırılabilir; önce ön izleme gösterilir, onayla taslağa yazılır.</p>
        <p><b>Otomatik atama</b> (Ekip ve Kapasite ekranı): kontroller iş yüküne göre büyükten küçüğe sıralanır; kontrol alanı tercihi eşleşen ve yük/kapasite oranı en düşük ekip üyesi önerilir. İkinci kontrolcü birinciden farklıdır; uygunluk ve kayıt kapsamı sunucuda doğrulanır.</p>
        <p>Plan yeniden uygulandığında mükerrer görev oluşmaz (dönem anahtarı tekil); tamamlanmış/onaylanmış görevler değiştirilmez, yalnız bekleyen görevler güncellenir.</p></> },
    { id: 'kapasite', title: 'Kapasite nasıl hesaplanır?', body: <>
        <p><code>Kapasite = (hafta içi gün − resmî tatil kaybı − yıllık izin − eğitim) × günlük saat × (1 − toplantı − idari − diğer planlı faaliyet − rezerv)</code></p>
        <p>Yarım gün tatil 0,5 gün düşer. Kişisel değer girilmeyen alanlarda yılın sistem parametreleri kullanılır. Aylık kapasite, yıllık kapasitenin ayın net iş günü payıdır. Ekip, mevcut kullanıcılardan oluşturulur; ayrı personel kaydı yoktur.</p></> },
    { id: 'periyot', title: 'Kontrol periyotları nasıl çalışır?', body: <>
        <ul className="ml-5 list-disc space-y-1"><li><b>Günlük</b>: ayın iş günü sayısı kadar uygulama (parametreyle takvim günü). Görev üretilmez; iş yüküne yansır.</li>
            <li><b>Haftalık</b>: ayda haftalık kontrol gününe denk gelen gün sayısı; tam gün tatile denk gelen atlanır.</li>
            <li><b>Aylık</b>: her ay bir uygulama.</li>
            <li><b>2/3/4/6 aylık ve yıllık</b>: her periyot penceresinde tek uygulama; ilk uygulama ayı seçilir, diğer aylar eşit aralıkla belirlenir.</li>
            <li><b>Arızi</b>: seçilen ayda/tarihte tek uygulama.</li></ul>
        <p>Kontrol silinene kadar envanterde kalır; hangi yıl uygulanacağı Yıllık Plan'da belirlenir. Yıllık planda kontrole yıla özel planlanan başlangıç/bitiş verilirse bu aralık dışındaki dönemler planlanmaz. Görev hedef tarihi ayın son iş günüdür; hafta sonu ve tam gün tatil atlanır. Süre girilmezse <code>teknik derinlik süresi × periyot çarpanı</code> kullanılır.</p></> },
    { id: 'excel', title: 'Excel import ve export nasıl yapılır?', body: <>
        <p>Import adımları: dosya yükleme → dosya ve alan doğrulama → referans değer kontrolü → mükerrer kontrolü → yeni/güncelleme ayrımı → hatalı satırlar → değişiklik ön izlemesi (planlama etkisiyle) → onay → kayıt → sonuç raporu.</p>
        <p>Yalnız .xlsx kabul edilir; formül içeren hücreler reddedilir. “Tümü ya da hiçbiri” modunda tek hatalı satır tüm aktarımı durdurur. Aktarım tek işlemde yapılır: beklenmeyen hata olursa hiçbir kayıt yazılmaz. Aynı dosyanın tekrar yüklenmesi mükerrer kontrol oluşturmaz. Onaylanmış geçmiş yıl planlarına import yapılamaz.</p></> },
    { id: 'parametre', title: 'Parametreler nasıl yönetilir?', body: <>
        <p>Parametreler <b>yıl bazlıdır</b>: her planlama yılının kendi seti vardır. Bu sayede bir parametre değişikliği geçmiş yılların hesaplarını değiştirmez. Planı incelemede/onay sürecinde/onaylı veya arşivlenmiş yılın parametreleri ve tatilleri değiştirilemez. Kullanımdaki değer silinemez, pasifleştirilir. Tüm değişiklikler yetki kontrolüne ve denetim izine tabidir.</p></> },
    { id: 'onay', title: 'Onay ve revizyon süreçleri nasıl çalışır?', body: <>
        <p>Onaylanmış plan düzenlenemez; değişiklik için “Değişiklik talep et” kullanılır veya uygulanmış planın taslağı düzenlenir (durum Taslak’a döner, yeniden onay gerekir). Her onay yeni bir revizyon numarası alır; önceki revizyonlar silinmez. “Son onaylı revizyon” veri kaynağı seçilerek donmuş plan görüntülenebilir.</p></> },
    { id: 'gosterge', title: 'Dashboard göstergeleri nasıl hesaplanır?', body: <>
        <ul className="ml-5 list-disc space-y-1"><li><b>Planlanan kontrol</b>: yılın etkin planında kapsamda olan benzersiz kontrol sayısı. <b>Kontrol tekrarı</b>: bu kontrollerin yıl içindeki toplam uygulama sayısı.</li>
            <li><b>İş yükü</b>: Σ(yıllık tekrar × birim süre); birinci kontrolcü (hazırlık + uygulama + değerlendirme) ve ikinci kontrolcü (inceleme) ayrı.</li>
            <li><b>Adam/gün</b>: iş yükü / günlük çalışma saati. <b>Kapasite kullanımı</b>: iş yükü / ekip kapasitesi; renkler sistem parametrelerindeki eşiklerdir.</li>
            <li><b>Risk / mevzuat kapsaması</b>: plandaki kontrollerden en az bir risk / mevzuat maddesiyle eşleşenlerin oranı.</li></ul>
        <p>Tüm ekranlar aynı sunucu hesap motorunu kullanır; aynı veriyle aynı sonucu üretir.</p></> },
];

export default function PlanningGuidePage() {
    const [tab, setTab] = useState('guide');
    const [dict, setDict] = useState<{ fields: FieldMeta[]; paramGroups: any[]; planStatuses: Record<string, string>; frequencies: Record<string, string>; templateVersion: string } | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [q, setQ] = useState('');
    useEffect(() => { planningApi.dictionary().then(setDict).catch((e) => setError(e?.message || 'Veri sözlüğü yüklenemedi')); }, []);
    const fields = useMemo(() => (dict?.fields ?? []).filter((f) => !q || `${f.label} ${f.template} ${f.description}`.toLocaleLowerCase('tr-TR').includes(q.toLocaleLowerCase('tr-TR'))), [dict, q]);

    return (
        <PermissionGate permission="control:view" fallback={<PageShell><EmptyState title="Bu ekran için yetkiniz yok" description="Kontrol Yönetimi görüntüleme yetkisi gerekir." /></PageShell>}>
            <PageShell>
                <PageHeader title="Kullanım Rehberi ve Veri Sözlüğü" description="Kontrol Yönetimi yıllık planlama, kapasite ve analiz işlevlerinin çalışma mantığı ve alan tanımları"
                    breadcrumbs={[{ label: 'Kontrol Yönetimi', href: '/controls' }, { label: 'Rehber' }]}
                    actions={dict ? <Button variant="outline" size="sm" onClick={() => downloadDictionary(dict.fields, dict.paramGroups)}>Veri sözlüğünü indir</Button> : undefined} />
                <Tabs activeTab={tab} onChange={setTab} className="mb-5" tabs={[{ key: 'guide', label: 'Kullanım rehberi' }, { key: 'dict', label: 'Veri sözlüğü' }, { key: 'params', label: 'Parametre grupları ve durumlar' }]} />
                {tab === 'guide' && (
                    <div className="grid gap-5 lg:grid-cols-4">
                        <nav aria-label="Rehber başlıkları" className="rounded-xl border border-slate-200 bg-white p-3 text-sm shadow-sm lg:sticky lg:top-20 lg:self-start">
                            <ul className="space-y-1">{GUIDE.map((g) => <li key={g.id}><a href={`#${g.id}`} className="block rounded px-2 py-1 text-slate-600 hover:bg-slate-100">{g.title}</a></li>)}</ul>
                            <p className="mt-3 border-t border-slate-100 pt-2 text-xs text-slate-500">Planlama ekranları: <Link className="text-blue-700 underline" href="/controls/planning">Planlama Ana Sayfası</Link></p>
                        </nav>
                        <div className="space-y-4 lg:col-span-3">
                            {GUIDE.map((g) => (
                                <section key={g.id} id={g.id} className="scroll-mt-24 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                                    <h2 className="mb-2 text-base font-semibold text-slate-800">{g.title}</h2>
                                    <div className="space-y-2 text-sm leading-relaxed text-slate-700">{g.body}</div>
                                </section>
                            ))}
                        </div>
                    </div>
                )}
                {tab !== 'guide' && !dict && !error && <LoadingState />}
                {error && <ErrorState description={error} />}
                {tab === 'dict' && dict && (
                    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                        <div className="mb-3 flex items-center gap-3"><input aria-label="Alan ara" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Alan ara…" className="w-64 rounded-md border border-slate-300 px-2 py-1.5 text-sm" /><span className="text-xs text-slate-500">Şablon sürümü {dict.templateVersion} · {fields.length} alan</span></div>
                        <div className="overflow-auto">
                            <table className="min-w-full text-sm">
                                <thead className="bg-slate-50"><tr>{['Alan', 'Excel sütunu', 'Açıklama', 'Veri tipi', 'Zorunlu', 'Kabul edilen değerler', 'Örnek', 'Boş bırakılırsa', 'İlgili ekranlar'].map((h) => <th key={h} scope="col" className="border-b border-slate-200 px-3 py-2 text-left text-xs font-semibold text-slate-600">{h}</th>)}</tr></thead>
                                <tbody>{fields.map((f) => (
                                    <tr key={f.key} className="border-b border-slate-100 align-top">
                                        <td className="px-3 py-2 font-medium text-slate-800">{f.label}<span className="block text-[11px] text-slate-400">{f.section}</span></td><td className="px-3 py-2 text-slate-600">{f.template}</td>
                                        <td className="max-w-md px-3 py-2 text-slate-700">{f.description}</td><td className="px-3 py-2">{f.type}{f.max ? <span className="block text-[11px] text-slate-400">en fazla {f.max}</span> : null}</td>
                                        <td className="px-3 py-2">{f.required}</td><td className="max-w-xs px-3 py-2 text-slate-600">{f.values}</td><td className="px-3 py-2 text-slate-600">{f.example || '—'}</td>
                                        <td className="max-w-xs px-3 py-2 text-slate-600">{f.whenEmpty}</td><td className="px-3 py-2 text-slate-600">{f.screens}</td>
                                    </tr>
                                ))}</tbody>
                            </table>
                        </div>
                    </section>
                )}
                {tab === 'params' && dict && (
                    <div className="grid gap-5 lg:grid-cols-2">
                        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                            <h2 className="mb-2 text-sm font-semibold">Parametre grupları</h2>
                            <ul className="space-y-2 text-sm">{dict.paramGroups.map((g) => <li key={g.code}><b>{g.name}</b> <span className="text-xs text-slate-400">({g.category})</span><p className="text-slate-600">{g.description}</p></li>)}</ul>
                        </section>
                        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                            <h2 className="mb-2 text-sm font-semibold">Plan durumları</h2>
                            <ul className="mb-4 space-y-1 text-sm">{Object.entries(dict.planStatuses).map(([k, v]) => <li key={k}><code className="text-xs">{k}</code> — {v}</li>)}</ul>
                            <h2 className="mb-2 text-sm font-semibold">Kontrol periyotları</h2>
                            <ul className="space-y-1 text-sm">{Object.entries(dict.frequencies).map(([k, v]) => <li key={k}><code className="text-xs">{k}</code> — {v}</li>)}</ul>
                        </section>
                    </div>
                )}
            </PageShell>
        </PermissionGate>
    );
}
