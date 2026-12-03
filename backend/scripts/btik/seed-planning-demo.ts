/**
 * BTİK planlama TEST/DEMO verisi — YALNIZ izole test veritabanları içindir (grc_planlama*, grc_verify*, *_test).
 * Canlı veritabanında (grc_db) ÇALIŞMAZ: betik veritabanı adını doğrular.
 *
 * Kaynak: BT İç Kontrol Planlama Platformu seed'i (normalize-seed.js çıktısı, tam sürüm).
 * Gerçek uygulama servisleriyle (Nest application context) çalışır — aynı doğrulama, denetim izi ve görev üretimi:
 *  1) planlama yılları 2026/2027 + parametre seti (kaynak uygulamanınki) + resmî tatiller
 *  2) GMY/direktörlük (kaynak organizasyon) + iki örnek birim + 6 kişilik iç kontrol ekibi (kullanıcı + kapasite profili)
 *  3) mevzuat/madde kayıtları, 128 kontrol (ControlsService.create → sürüm 1), mevzuat eşleştirmeleri, örnek risk eşleştirmeleri
 *  4) 2026 planı: taslak → onaya gönder → farklı kişi onaylar → uygula (görevler üretilir), örnek tamamlanmış görevler
 *  5) 2027 planı: taslak (kaynak 2027 planı; atamalar, aylar) — onay akışı inceleme için açık bırakılır
 *
 * Kullanım: DATABASE_URL=postgresql://grc_test:grc_test@127.0.0.1:55432/grc_planlama \
 *   npx ts-node -r tsconfig-paths/register scripts/btik/seed-planning-demo.ts <normalize-seed çıktısı.json>
 * Test hesaplarının parolası ortamdan okunur: BTIK_SEED_PASSWORD (yoksa repo seed'iyle aynı test parolası).
 */
import 'reflect-metadata';
import * as fs from 'fs';
import * as bcrypt from 'bcrypt';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/prisma';
import { ControlsService } from '../../src/modules/controls/controls.service';
import { AnnualPlanService } from '../../src/modules/controls/annual-plan.service';
import { PlanningParamService } from '../../src/modules/controls/planning/planning-param.service';
import { computeMonthGroup, usesReferenceMonth } from '../../src/modules/controls/control-period.util';

const SAFE_DB = /(planlama|verify|_test)/i;

async function main() {
    const file = process.argv[2];
    if (!file) throw new Error('Kullanım: seed-planning-demo.ts <normalize çıktısı.json>');
    const url = new URL(process.env.DATABASE_URL || '');
    const dbName = url.pathname.replace(/^\//, '');
    if (!SAFE_DB.test(dbName) || dbName === 'grc_db') throw new Error(`Güvenlik: “${dbName}” izole test veritabanı değil; betik durduruldu.`);
    const N = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!N.items?.[0]?.definition) throw new Error('Tam normalize çıktısı gerekli (--calc-only olmadan)');

    const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
    const prisma = app.get(PrismaService);
    const controls = app.get(ControlsService);
    const plan = app.get(AnnualPlanService);
    const params = app.get(PlanningParamService);

    const admin = await prisma.user.findFirstOrThrow({ where: { email: 'burak@rmic.com' } });
    const approver = await prisma.user.findFirstOrThrow({ where: { email: 'mgr1@rmic.com' } });

    // ── 1. yıllar, parametreler, tatiller
    for (const year of [2026, 2027]) {
        if (await prisma.planningYear.findUnique({ where: { year } })) continue;
        await prisma.$transaction(async (tx) => {
            await tx.planningYear.create({ data: { year, status: 'ACTIVE', note: 'BTİK test verisi', createdById: admin.id, copiedFromYear: year === 2027 ? 2026 : null } });
            await tx.planningParameter.createMany({
                data: N.params.map((p: any) => ({ year, group: p.group, code: p.code, name: p.name, description: p.description, parentCode: p.parentCode,
                    value: p.value === null ? undefined : p.value, isActive: p.isActive, isSystem: p.isSystem, sortOrder: p.sortOrder })),
            });
            await tx.auditLog.create({ data: { userId: admin.id, action: 'PLANNING_YEAR_CREATE', entityType: 'PlanningYear', entityId: String(year), newValue: { year, source: 'BTİK test verisi' } } });
        });
    }
    for (const h of N.holidays) {
        await prisma.holiday.upsert({ where: { date: new Date(`${h.date}T00:00:00.000Z`) }, update: {}, create: { date: new Date(`${h.date}T00:00:00.000Z`), description: h.description, halfDay: h.halfDay } });
    }

    // ── 2. organizasyon ve ekip
    const gmyId: Record<string, string> = {};
    for (const g of N.orgs.gmy) gmyId[g.code] = (await prisma.gmy.upsert({ where: { name: g.name }, update: {}, create: { name: g.name, code: g.code } })).id;
    const dirId: Record<string, string> = {};
    for (const d of N.orgs.directorates) {
        dirId[d.code] = (await prisma.directorate.upsert({ where: { name: d.name }, update: { gmyId: gmyId[d.gmy] }, create: { name: d.name, code: d.code, gmyId: gmyId[d.gmy], gmy: N.orgs.gmy.find((g: any) => g.code === d.gmy)?.name } })).id;
    }
    const units = [['SOC Birimi', 'BGD'], ['Ağ Güvenliği Birimi', 'AGD']];
    for (const [name, dir] of units) if (dirId[dir]) await prisma.orgUnit.upsert({ where: { directorateId_name: { directorateId: dirId[dir], name } }, update: {}, create: { name, directorateId: dirId[dir] } });

    let role = await prisma.role.findUnique({ where: { name: 'BT_IC_KONTROL_UZMANI' } });
    if (!role) role = await prisma.role.create({ data: { name: 'BT_IC_KONTROL_UZMANI', description: 'BT iç kontrol uzmanı (test verisi)', baseRole: 'AUDITOR',
        permissions: ['dashboard:view', 'control:view', 'control:test', 'control:approve', 'finding:view', 'finding:create', 'action:view'] } });
    const pw = await bcrypt.hash(process.env.BTIK_SEED_PASSWORD || 'Test1234!', 10);
    const staffUser: Record<string, string> = {};
    const firstNames = ['Deniz', 'Ece', 'Kaan', 'Selin', 'Mert', 'Nazlı'];
    for (const [i, s] of N.staff.entries()) {
        const email = `${s.code.toLowerCase()}@btik.test`;
        const u = await prisma.user.upsert({ where: { email }, update: {}, create: { email, passwordHash: pw, firstName: firstNames[i] ?? 'Kontrolcü', lastName: s.code, department: 'BT İç Kontrol', roleId: role.id, isActive: true } });
        staffUser[s.id] = u.id;
        for (const d of Object.values(dirId)) await prisma.directorateMembership.upsert({ where: { userId_directorateId: { userId: u.id, directorateId: d } }, update: {}, create: { userId: u.id, directorateId: d, createdById: admin.id } });
        for (const year of [2026, 2027]) {
            await prisma.planningTeamMember.upsert({ where: { year_userId: { year, userId: u.id } }, update: {},
                create: { year, userId: u.id, roleTitle: s.role, expertiseCodes: s.uzmanlik ? [s.uzmanlik] : [], areaCodes: s.areaCodes, isActive: true } });
        }
    }

    // ── 3. mevzuat, kontroller, eşleştirmeler
    const articleId: Record<string, string> = {};
    const regByName: Record<string, string> = {};
    for (const [i, name] of [...new Set<string>(N.regulations.map((r: any) => r.name))].entries()) {
        const grp = N.regulations.find((r: any) => r.name === name).group;
        regByName[name] = (await prisma.regulation.upsert({ where: { code: `BTIK-MEV-${String(i + 1).padStart(2, '0')}` }, update: {}, create: { code: `BTIK-MEV-${String(i + 1).padStart(2, '0')}`, name, issuer: grp } })).id;
    }
    for (const r of N.regulations) {
        const existing = await prisma.regulationArticle.findFirst({ where: { regulationId: regByName[r.name], articleCode: r.subArticle } });
        articleId[r.id] = existing?.id ?? (await prisma.regulationArticle.create({ data: { regulationId: regByName[r.name], articleCode: r.subArticle, title: `Madde ${r.article}`, description: `${r.name} — ${r.subArticle}` } })).id;
    }
    const optId: Record<string, string> = {};
    for (const o of N.optGroups) optId[o.code] = (await prisma.controlOptimizationGroup.upsert({ where: { code: o.code }, update: {}, create: { code: o.code, name: o.name, synergyRate: o.synergyRate, difficulty: o.difficulty, currentState: o.currentState, opportunity: o.opportunity, proposal: o.proposal, dependency: o.dependency, isActive: o.isActive } })).id;

    const items27 = N.items.filter((x: any) => x.year === 2027);
    const items26 = N.items.filter((x: any) => x.year === 2026);
    const ctlByKey: Record<string, string> = {};
    const risks = await prisma.risk.findMany({ where: { deletedAt: null }, select: { id: true }, take: 10 });
    for (const [i, it] of items27.entries()) {
        const existing = await prisma.control.findFirst({ where: { notes: `BTIK:${it.controlId}` } });
        if (existing) { ctlByKey[it.controlId] = existing.id; continue; }
        const c = await controls.create({
            name: it.definition.slice(0, 120), description: it.definition, type: 'BT', nature: it.nature ?? 'PREVENTIVE', automation: 'MANUAL', frequency: it.frequency,
            directorateId: dirId[it.dir], mehaz: it.mehaz, notes: `BTIK:${it.controlId}`, areaCode: it.areaCode, subAreaCode: it.subAreaCode, kindCode: it.kindCode,
            methodCode: it.methodCode, priorityCode: it.priorityCode, technicalDepth: it.technicalDepth, automationPotential: it.automationPotential, automationType: it.automationType,
            automationDetail: it.automationDetail, optimizationGroupId: it.optGroup ? optId[it.optGroup] : null, changeNote: 'BTİK test verisi',
        }, admin.id);
        ctlByKey[it.controlId] = c.id;
        const links = [...new Set<string>(it.regulationIds.map((r: string) => articleId[r]).filter(Boolean))].map((a) => ({ controlId: c.id, articleId: a }));
        if (links.length) await prisma.controlRegulation.createMany({ data: links, skipDuplicates: true });
        if (risks.length && i % 3 === 0) await controls.mapRisk(c.id, risks[i % risks.length].id, 'PRIMARY', admin.id);
    }

    const draftItems = (items: any[], withAssign: boolean) => items.map((it) => {
        const ref = usesReferenceMonth(it.frequency) && it.months?.length ? it.months[0] : undefined;
        if (ref && computeMonthGroup(it.frequency, ref).join(',') !== it.months.join(',')) throw new Error(`Eşit aralıklı olmayan ay listesi: ${it.controlNo}`);
        const k = items27.find((x: any) => x.controlId === it.controlId);
        return { controlId: ctlByKey[it.controlId], inScope: it.active !== false, frequency: it.frequency, ...(ref ? { referenceMonth: ref } : {}),
            ...(withAssign ? { assigneeId: staffUser[k.assignee], secondControllerId: staffUser[k.secondController] } : {}) };
    });

    // ── 4. 2026 planı: onay döngüsü + uygulama
    const d26 = await plan.getOrCreateDraft(2026, admin.id);
    if (d26.status !== 'APPLIED') {
        const saved = await plan.saveDraftItems(2026, admin.id, ['*'], { expectedRevision: d26.revision, items: draftItems(items26, true) as any }, { scope: 'ORG' });
        const sub = await plan.submitForApproval(2026, admin.id, ['*'], { expectedRevision: saved.revision } as any);
        await plan.approve(2026, approver.id, { expectedRevision: sub.revision } as any);
        const r = await plan.applyPlan(2026, admin.id, ['*'], { expectedRevision: sub.revision } as any);
        console.log('2026 uygulandı', r);
    }
    // Örnek tamamlanmış görevler (yeniden dağıtımda korunmaları test edilir)
    const done = await prisma.controlTest.findMany({ where: { year: 2026, status: 'BEKLIYOR' }, take: 5, orderBy: { testNo: 'asc' } });
    for (const t of done) await prisma.controlTest.update({ where: { id: t.id }, data: { status: 'ONAYLANDI', completedAt: new Date(), approvedAt: new Date(), approvedById: t.secondControllerId, resultText: 'Test verisi — onaylı örnek', findingStatus: 'BULGUSU_YOK' } });

    // ── 5. 2027 planı: taslak
    const d27 = await plan.getOrCreateDraft(2027, admin.id);
    if (d27.status === 'OPEN' && d27.revision === 0) {
        await plan.saveDraftItems(2027, admin.id, ['*'], { expectedRevision: d27.revision, items: draftItems(items27, true) as any }, { scope: 'ORG' });
    }
    await params.listYears();
    const counts = { controls: await prisma.control.count(), versions: await prisma.controlVersion.count(), scopes2026: await prisma.controlYearScope.count({ where: { year: 2026 } }), tests2026: await prisma.controlTest.count({ where: { year: 2026 } }) };
    console.log('Tamamlandı', counts);
    await app.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
