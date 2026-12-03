#!/usr/bin/env node
/**
 * BTİK Planlama Platformu seed dosyasını (js/seed.js) GRC planlama modeline normalize eder.
 * Dosya ÇALIŞTIRILMAZ: `window.BTIK_SEED = {...};` metni JSON olarak ayrıştırılır.
 *
 * Kullanım: node scripts/btik/normalize-seed.js <seed.js> <çıktı.json> [--calc-only]
 *   --calc-only: yalnız hesap testine gereken alanlar (kontrol tanımı/mehaz metni yok) — repo fixture'ı.
 */
'use strict';
const fs = require('fs');

const FREQ = { GUNLUK: 'DAILY', HAFTALIK: 'WEEKLY', AYLIK: 'MONTHLY', '2AYLIK': 'BIMONTHLY', '3AYLIK': 'QUARTERLY', '4AYLIK': 'FOUR_MONTHLY', '6AYLIK': 'SEMI_ANNUAL', YILLIK: 'ANNUAL' };
const NATURE = { NIT01: 'PREVENTIVE', NIT02: 'DETECTIVE', NIT03: 'CORRECTIVE' };

function parseSeed(file) {
    const txt = fs.readFileSync(file, 'utf8');
    const start = txt.indexOf('{');
    const end = txt.lastIndexOf('}');
    if (start < 0 || end < start) throw new Error('Seed dosyası beklenen biçimde değil');
    return JSON.parse(txt.slice(start, end + 1));
}

function normalize(D, calcOnly) {
    const params = [];
    for (const p of D.parameters) {
        if (['GMY', 'DIR', 'BIRIM', 'AKTIFLIK'].includes(p.group)) continue; // organizasyon → Gmy/Directorate/OrgUnit; aktiflik → Control.status
        let code = p.code;
        if (p.group === 'SIKLIK') code = FREQ[p.code] || p.code;
        if (p.group === 'NITELIK') code = NATURE[p.code] || p.code;
        params.push({ group: p.group, code: String(code), name: p.name, description: p.description || null, parentCode: p.parent || null, value: p.value === undefined ? null : p.value, isActive: p.active !== false, sortOrder: p.order || 0, isSystem: p.group === 'SYS' });
    }
    // GRC'de bulunan ek sıklık: Arızi (AD_HOC) — seçilen ayda tek uygulama, yıllık çarpanı.
    params.push({ group: 'SIKLIK', code: 'AD_HOC', name: 'Arızi', description: 'Tekil tarihli / ihtiyaç halinde kontrol', parentCode: null, value: { tip: 'Arızi', aralik: 12, carpan: 1, ikinci: true, donemSonu: 12 }, isActive: true, sortOrder: 99, isSystem: false });
    const orgs = calcOnly ? undefined : {
        gmy: D.parameters.filter((p) => p.group === 'GMY').map((p) => ({ code: p.code, name: p.name })),
        directorates: D.parameters.filter((p) => p.group === 'DIR').map((p) => ({ code: p.code, name: p.name, gmy: p.parent })),
        units: D.parameters.filter((p) => p.group === 'BIRIM').map((p) => ({ code: p.code, name: p.name, dir: p.parent })),
    };
    const items = D.planItems.map((it) => {
        const a = it.auto || {};
        const base = {
            planItemId: it.id, controlId: it.controlId, year: it.year, controlNo: it.controlNo, prevControlNo: it.prevControlNo || null, active: it.active !== false,
            frequency: FREQ[it.siklik] || it.siklik, months: (it.months || []).map(Number), gmy: it.gmy, dir: it.dir, birim: it.birim || null,
            areaCode: it.alan || null, subAreaCode: it.altalan || null, kindCode: it.tur || null, nature: NATURE[it.nitelik] || null, methodCode: it.yontem || null,
            priorityCode: it.oncelik || null, technicalDepth: it.derinlik ? Number(it.derinlik) : null,
            prepHours: it.hz, execHours: it.uyg, evalHours: it.deg, secondReviewHours: it.ik, secondReviewRequired: it.ikinciGerekli,
            assignee: it.k1, secondController: it.k2, automationPotential: a.potansiyel || null, automationType: a.otoTur || null,
            automationDetail: { zorluk: a.zorluk || null, veriErisim: a.veriErisim || null, kazanimOrani: a.kazanimOrani ?? null, gelistirme: a.gelistirme ?? null, senaryoC: a.senaryoC ?? null,
                ...(calcOnly ? {} : { veriKaynagi: a.veriKaynagi || '', arac: a.arac || '', erisim: a.erisim || '', bagimlilik: a.bagimlilik || '' }) },
            optGroup: it.optGroup || null, hasMehaz: !!String(it.mehaz || '').trim(),
            regulationIds: D.links.filter((l) => l.planItemId === it.id && l.kind === 'Mevzuat').map((l) => l.refId),
        };
        if (!calcOnly) Object.assign(base, { definition: it.definition, mehaz: it.mehaz || '', note: it.note || '', gerekce: it.gerekce || '' });
        return base;
    });
    return {
        source: D.meta && D.meta.source, params, orgs,
        holidays: D.holidays.map((h) => ({ date: h.date, description: h.desc, halfDay: !!h.half })),
        staff: D.staff.map((s) => ({ id: s.id, code: s.code, name: s.name, role: s.role, uzmanlik: s.uzmanlik, areaCodes: s.uzmanlikAlanlari || [], isActive: s.active !== false,
            dailyHours: s.gunlukSaat, leaveDays: s.izin, trainingDays: s.egitim, meetingRate: s.toplanti, adminRate: s.idari, otherRate: s.diger, reserveRate: s.rezerv })),
        optGroups: D.optGroups.map((o) => ({ id: o.id, code: o.code, name: o.name, synergyRate: Number(o.sinerji || 0), isActive: o.active !== false, difficulty: o.zorluk || null,
            ...(calcOnly ? {} : { currentState: o.mevcut || '', opportunity: o.firsat || '', proposal: o.oneri || '', dependency: o.bagimlilik || '' }) })),
        regulations: D.regulations.map((r) => ({ id: r.id, group: r.grup, name: r.ad, article: r.madde, subArticle: r.altMadde })),
        years: D.years.map((y) => ({ year: y.id, status: y.status, copiedFrom: y.copiedFrom, note: y.note })),
        items,
    };
}

if (require.main === module) {
    const [, , input, output, flag] = process.argv;
    if (!input || !output) { console.error('Kullanım: node normalize-seed.js <seed.js> <çıktı.json> [--calc-only]'); process.exit(2); }
    const out = normalize(parseSeed(input), flag === '--calc-only');
    fs.writeFileSync(output, JSON.stringify(out));
    console.log(`${out.items.length} plan kalemi, ${out.params.length} parametre → ${output}`);
}
module.exports = { parseSeed, normalize, FREQ, NATURE };
