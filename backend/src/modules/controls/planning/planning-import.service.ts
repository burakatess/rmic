import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma';
import { CONTROL_CODE_FORMAT_MESSAGE, generateControlCode, isControlCode, reserveControlCode } from '../control-code.util';
import { computeMonthGroup, monthNumbersToLabels, usesReferenceMonth, TURKISH_MONTH_INDEX } from '../control-period.util';
import { computePeriodCode } from '../period-code.util';
import { controllerIneligibility } from '../../../common/services/controller-eligibility';
import { AnnualPlanService } from '../annual-plan.service';
import { isCurrentPlanningParam, CONTROL_CODE_FIELDS, CURRENT_FIELDS, FIELDS, FREQUENCY_LABELS, LINK_COLUMNS, INVENTORY_IMPORT_OPS, IMPORT_OPS, ImportOp, NATURE_LABELS, CURRENT_PARAM_GROUPS, TEMPLATE_VERSION } from './planning-meta';
import { loadOrganization } from './planning-organization';
import { PlanningParamService } from './planning-param.service';
import { PlanningService } from './planning.service';
import { inventoryDefinition, SNAPSHOT_CONTROL_INCLUDE, versionSnapshot } from './planning-snapshot';
import { ImportRowsDto, SaveScenarioDto } from './dto/planning.dto';

export type Level = 'Kritik' | 'Uyarı' | 'Bilgi';
export interface Issue { level: Level; field: string; msg: string }
export type Action = 'add' | 'update' | 'nochange' | 'deactivate' | 'activate' | 'include' | 'exclude' | 'error';
export interface RowResult {
    rowNo: number; op: string; action: Action; controlCode: string | null; controlId: string | null; issues: Issue[];
    extendsToYear?: boolean;
    changes: { field: string; label: string; old: unknown; new: unknown }[];
    data?: Record<string, unknown>; // yazılacak alanlar (yalnız sunucu içinde)
    plan?: PlanAssignment; // envanter importunda kontrolcü ataması (yalnız sunucu içinde)
}

class RollbackForPreview extends Error { constructor(public payload: unknown) { super('preview-rollback'); } }

const norm = (s: unknown) => String(s ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr-TR');
const LABEL: Record<string, string> = Object.fromEntries(FIELDS.map((f) => [f.key, f.label]));
const COL: Record<string, string> = Object.fromEntries(FIELDS.map((f) => [f.key, f.template]));
const MAX: Record<string, number | undefined> = Object.fromEntries(FIELDS.map((f) => [f.key, f.max]));
const CHANGE_LABEL: Record<string, string> = {
    directorateId: 'Direktörlük', contactPersonId: 'İletişim Kişisi', orgUnitId: 'Birim', selectedMonths: 'Planlanan Aylar', referenceMonth: 'İlk uygulama ayı', inScope: 'Plan kapsamı',
    assigneeId: 'Birinci Kontrolcü', secondControllerId: 'İkinci Kontrolcü',
};

const INVENTORY_KEYS = ['op', 'controlCode', 'name', 'description', 'gmy', 'directorate', 'orgUnit', 'areaCode', 'subAreaCode', 'kindCode', 'nature', 'methodCode',
    'frequency', 'priorityCode', 'technicalDepth', 'prepHours', 'execHours', 'evalHours', 'secondReviewHours', 'mehaz',
    'secondReviewRequired', 'months', 'assignee', 'secondController', 'planningNote', 'testSteps', 'contactPerson', 'notes'];
// Geçerlilik başlangıcı/bitişi sütunları kaldırıldı (kullanıcı kararı 2026-12-05) — eski şablonlarda gelirse yok sayılır.
const PLAN_KEYS = ['op', 'controlCode', 'frequency', 'months', 'priorityCode', 'technicalDepth', 'prepHours', 'execHours', 'evalHours', 'secondReviewHours',
    'secondReviewRequired', 'assignee', 'secondController', 'planningNote'];
/** Plan taslağının import sırasında değiştirilemeyeceği durumlar (onay süreci). */
const LOCKED_DRAFT_STATUSES = ['IN_REVIEW', 'PENDING_APPROVAL', 'APPROVED'];

/** Envanter satırındaki kontrolcü ataması — kontrole değil, seçili yılın plan taslağı kalemine yazılır. */
interface PlanAssignment { assigneeId?: string; secondControllerId?: string; frequency?: string; referenceMonth?: number; selectedMonths?: string[] }

/**
 * Excel import (Kontrol Envanteri / Yıllık Plan) ve dışa aktarım verisi.
 * Aşamalar: dosya (tarayıcı: .xlsx imzası, boyut/satır sınırı, formül ve köprü reddi) → şablon doğrulama → veri ve
 * referans doğrulaması → mükerrer kontrolü → yeni/güncelleme ayrımı → ön izleme (+ planlama etkisi) → onay →
 * TEK transaction'da kayıt (hata olursa hiçbir satır yazılmaz) → sonuç raporu (PlanningImportJob).
 * Onaylanmış geçmiş yıl planları import ile değiştirilemez.
 */
@Injectable()
export class PlanningImportService {
    private readonly logger = new Logger(PlanningImportService.name);

    constructor(
        private prisma: PrismaService,
        private params: PlanningParamService,
        private planning: PlanningService,
        private annualPlan: AnnualPlanService,
    ) { }

    // ─────────────────────────────── çalıştır

    async run(dto: ImportRowsDto, userId: string, _permissions: string[]) {
        const year = dto.kind === 'ANNUAL_PLAN' ? dto.year : (dto.year ?? new Date().getFullYear());
        if (!year) throw new BadRequestException('Yıllık plan importu için planlama yılı zorunludur.');
        const sys = await this.sysParams(year);
        const maxRows = Number(sys.MAX_IMPORT_ROWS || 3000);
        if (dto.rows.length === 0) throw new BadRequestException('Dosyada işlenecek satır yok.');
        if (dto.rows.length > maxRows) throw new BadRequestException(`Satır sınırı aşıldı (${dto.rows.length} > ${maxRows}).`);
        if (dto.templateVersion && dto.templateVersion !== TEMPLATE_VERSION) {
            throw new BadRequestException(`Şablon sürümü uyumsuz (${dto.templateVersion}); güncel şablonu (${TEMPLATE_VERSION}) indirip kullanınız.`);
        }
        const headerIssues = this.checkHeaders(dto);
        if (headerIssues.some((i) => i.level === 'Kritik')) {
            return { dryRun: true, applied: false, templateIssues: headerIssues, rows: [], summary: null };
        }
        if (dto.kind === 'ANNUAL_PLAN') await this.assertPlanImportAllowed(year);

        const ctx = await this.loadContext(year);
        const rows = dto.kind === 'CONTROL_INVENTORY' ? this.analyzeInventory(dto.rows, ctx) : this.analyzePlan(dto.rows, ctx);
        const linkRows = dto.kind === 'CONTROL_INVENTORY' ? this.analyzeLinks(dto.links ?? [], rows, ctx) : [];
        const previousJob = await this.prisma.planningImportJob.findFirst({ where: { fileHash: dto.fileHash, kind: dto.kind, year, status: 'APPLIED' }, orderBy: { createdAt: 'desc' }, select: { id: true, createdAt: true } });
        const summary = this.summarize(rows, linkRows);
        const mode = dto.mode ?? 'all';
        const blocked = mode === 'all' && (rows.some((r) => r.action === 'error') || linkRows.some((l) => l.error));
        const toWrite = rows.filter((r) => r.action !== 'error' && r.action !== 'nochange');

        const base = { kind: dto.kind, year, templateIssues: headerIssues, rows: rows.map(({ data: _d, plan: _p, ...r }) => r), links: linkRows, summary,
            previousImport: previousJob, mode, blocked };

        if (dto.dryRun !== false) {
            // Planlama etkisi: aynı yazma yolu, geri alınan transaction içinde → gerçek motorla önce/sonra.
            let impact: unknown = null;
            if (!blocked && toWrite.length) {
                try {
                    await this.prisma.$transaction(async (tx) => {
                        await this.write(tx, dto, year, rows, linkRows, userId, mode);
                        const after = await this.planning.computeYear(year, 'plan', tx);
                        throw new RollbackForPreview(after.res.totals);
                    }, { timeout: 120000, maxWait: 20000 });
                } catch (e) {
                    if (e instanceof RollbackForPreview) {
                        const before = (await this.planning.computeYear(year, 'plan')).res.totals;
                        impact = { before, after: e.payload };
                    } else impact = { error: this.safeMessage(e) };
                }
            }
            return { dryRun: true, applied: false, ...base, impact };
        }

        if (blocked) throw new BadRequestException({ code: 'IMPORT_BLOCKED', message: 'Kritik hata içeren satırlar varken “tümü ya da hiçbiri” modunda aktarım yapılamaz.', ...base });
        if (!toWrite.length && !linkRows.some((l) => !l.error && !l.exists)) {
            return { dryRun: false, applied: false, ...base, message: 'Yazılacak değişiklik yok (tüm satırlar değişmemiş veya hatalı).' };
        }
        try {
            const job = await this.prisma.$transaction(async (tx) => {
                const written = await this.write(tx, dto, year, rows, linkRows, userId, mode);
                const j = await tx.planningImportJob.create({
                    data: { kind: dto.kind, year, fileName: dto.fileName, fileHash: dto.fileHash, status: 'APPLIED', summary: { ...summary, written } as any,
                        rows: rows.map(({ data: _d, plan: _p, ...r }) => ({ ...r, controlId: written.idsByRow[r.rowNo] ?? r.controlId, controlCode: written.codesByRow[r.rowNo] ?? r.controlCode })) as any,
                        createdById: userId },
                });
                await tx.auditLog.create({
                    data: { userId, action: 'PLANNING_IMPORT', entityType: 'PlanningImportJob', entityId: j.id,
                        newValue: { kind: dto.kind, year, fileName: dto.fileName, fileHash: dto.fileHash, mode, ...summary, written: { ...written, idsByRow: undefined, codesByRow: undefined } } },
                });
                return j;
            }, { timeout: 120000, maxWait: 20000 });
            return { dryRun: false, applied: true, jobId: job.id, ...base, result: job.summary };
        } catch (e) {
            // Ana işlem geri alındı; başarısız iş yalnız olay kaydı olarak ayrı yazılır (veri değişikliği yok).
            const message = this.safeMessage(e);
            this.logger.warn(`Import başarısız: ${message}`);
            const failed = await this.prisma.planningImportJob.create({
                data: { kind: dto.kind, year, fileName: dto.fileName, fileHash: dto.fileHash, status: 'FAILED', summary: summary as any, rows: [], error: message, createdById: userId },
            });
            await this.prisma.auditLog.create({ data: { userId, action: 'PLANNING_IMPORT_FAILED', entityType: 'PlanningImportJob', entityId: failed.id, newValue: { kind: dto.kind, year, fileName: dto.fileName, error: message } } });
            if (e instanceof BadRequestException) throw e;
            throw new BadRequestException({ code: 'IMPORT_FAILED', message: `Aktarım tamamlanamadı, hiçbir kayıt değiştirilmedi: ${message}`, jobId: failed.id });
        }
    }

    private safeMessage(e: unknown): string {
        if (e instanceof BadRequestException) {
            const r = e.getResponse() as any;
            return typeof r === 'string' ? r : r?.message ?? 'Geçersiz veri';
        }
        if (e && typeof e === 'object' && 'code' in e && String((e as any).code).startsWith('P')) return 'Veritabanı kısıtı ihlali (mükerrer veya geçersiz ilişki)';
        return 'Beklenmeyen hata';
    }

    private async sysParams(year: number) {
        const set = await this.params.getParams(year);
        return Object.fromEntries(set.params.filter((p: any) => p.group === 'SYS').map((p: any) => [p.code, p.value]));
    }

    private checkHeaders(dto: ImportRowsDto): Issue[] {
        const keys = dto.kind === 'CONTROL_INVENTORY' ? INVENTORY_KEYS : PLAN_KEYS;
        const present = new Set(Object.keys(dto.rows[0] ?? {}).map(norm));
        const out: Issue[] = [];
        for (const k of ['op', 'controlCode']) if (!present.has(norm(COL[k]))) out.push({ level: 'Kritik', field: k, msg: `Zorunlu sütun eksik: “${COL[k]}”` });
        if (dto.kind === 'CONTROL_INVENTORY' && !present.has(norm(COL.description))) out.push({ level: 'Kritik', field: 'description', msg: `Zorunlu sütun eksik: “${COL.description}”` });
        const referenceHeaders = dto.kind === 'CONTROL_INVENTORY' ? ['Aktiflik Durumu', 'Envanter Durumu', 'Planlama Yılı', 'Kontrol No', 'Dönem Kontrol Numarası',
            'Otomasyon Durumu', 'Otomasyon Durumu (gerçekleşen)', 'Otomasyon Potansiyeli', 'Otomasyon Türü',
            'Uygulama Zorluğu', 'Veri Erişilebilirliği', 'Veri Kaynağı', 'Optimizasyon Grubu'] : [];
        // Kaldırılan geçerlilik sütunları eski şablonlarda gelebilir: uyarısız yok sayılır.
        referenceHeaders.push('Geçerlilik Başlangıcı', 'Geçerlilik Bitişi');
        const known = new Set([...keys.map(k => COL[k]), ...referenceHeaders].map(norm));
        for (const h of Object.keys(dto.rows[0] ?? {})) if (!known.has(norm(h)) && !h.startsWith('_')) out.push({ level: 'Uyarı', field: h, msg: `Tanınmayan sütun yok sayıldı: “${h}”` });
        return out;
    }

    private async assertPlanImportAllowed(year: number) {
        const lock = await this.params.lockState(year);
        if (lock.yearStatus === 'ARCHIVED') throw new BadRequestException(`${year} planlama yılı arşivlenmiştir; import yapılamaz.`);
        if (lock.planStatus && ['IN_REVIEW', 'PENDING_APPROVAL', 'APPROVED'].includes(lock.planStatus)) {
            throw new BadRequestException(`${year} planı inceleme/onay sürecinde; import yapılamaz. Önce değişiklik talep ediniz.`);
        }
        if (lock.planStatus === 'APPLIED' && year < new Date().getFullYear()) {
            throw new BadRequestException(`${year} geçmiş yılın onaylanmış planıdır; import ile değiştirilemez.`);
        }
    }

    // ─────────────────────────────── bağlam ve ayrıştırıcılar

    private async loadContext(year: number) {
        const [paramSet, organization, controls, users, team, regs, risks] = await Promise.all([
            this.params.getParams(year),
            loadOrganization(this.prisma, year),
            this.prisma.control.findMany({ where: { deletedAt: null }, include: { inventoryYears: { where: { year }, select: { definition: true } }, yearScopes: { where: { year }, select: { id: true, status: true, assigneeId: true, secondControllerId: true } }, ...SNAPSHOT_CONTROL_INCLUDE } }),
            this.prisma.user.findMany({ where: { deletedAt: null }, select: { id: true, email: true, firstName: true, lastName: true, isActive: true, role: { select: { permissions: true } } } }),
            this.prisma.planningTeamMember.findMany({ where: { year }, select: { userId: true, isActive: true } }),
            this.prisma.regulationArticle.findMany({ select: { id: true, articleCode: true, regulation: { select: { code: true, name: true } } } }),
            this.prisma.risk.findMany({ where: { deletedAt: null }, select: { id: true, riskId: true } }),
        ]);
        for (const control of controls) {
            const definition = control.inventoryYears[0]?.definition as Record<string, any> | undefined;
            if (!definition) continue;
            Object.assign(control, definition);
            control.regulations = (definition.regulationArticleIds ?? []).map((articleId: string) => ({ articleId }));
            control.risks = (definition.riskIds ?? []).map((riskId: string) => ({ riskId }));
        }
        const byGroup: Record<string, any[]> = {};
        for (const p of paramSet.params as any[]) (byGroup[p.group] = byGroup[p.group] || []).push(p);
        const draft = await this.prisma.annualPlanDraft.findUnique({ where: { year }, include: { items: true } });
        const gmyById = new Map(organization.gmys.map(row => [row.id, row]));
        const dirs = organization.directorates.map(dir => ({ ...dir, gmyUnit: dir.gmyId ? gmyById.get(dir.gmyId) : null }));
        return { year, byGroup, dirs, gmys: organization.gmys, units: organization.orgUnits, controls, users, team: new Set(team.filter((t) => t.isActive).map((t) => t.userId)), regs, risks, draft,
            controlByCode: new Map(controls.map((c) => [norm(c.controlId), c])) };
    }

    private findParam(ctx: any, group: string, text: string) {
        const t = norm(text);
        return (ctx.byGroup[group] || []).find((p: any) => norm(p.code) === t || norm(p.name) === t);
    }

    private parseNumber(v: string) {
        const n = Number(String(v).replace(/\s/g, '').replace(',', '.'));
        return Number.isFinite(n) ? n : NaN;
    }

    private parseMonths(v: string): number[] | null {
        const parts = String(v).split(/[,;]/).map((x) => x.trim()).filter(Boolean);
        const out: number[] = [];
        for (const p of parts) {
            const n = Number(p);
            if (Number.isInteger(n) && n >= 1 && n <= 12) { out.push(n); continue; }
            const idx = Object.keys(TURKISH_MONTH_INDEX).find((k) => norm(k) === norm(p) || norm(k).slice(0, 3) === norm(p).slice(0, 3));
            if (!idx) return null;
            out.push(TURKISH_MONTH_INDEX[idx] + 1);
        }
        return [...new Set(out)].sort((a, b) => a - b);
    }

    private enumFrom(labels: Record<string, string>, text: string) {
        const t = norm(text);
        return Object.keys(labels).find((k) => norm(k) === t || norm(labels[k]) === t) ?? null;
    }

    private cell(raw: Record<string, string>, key: string): string {
        const col = COL[key];
        const hit = Object.keys(raw).find(h => norm(h) === norm(col));
        const v = hit ? raw[hit] : '';
        return v === null || v === undefined ? '' : String(v).trim();
    }

    /** Ortak alan ayrıştırıcı: değerleri doğrular, hataları biriktirir, dolu alanları döndürür. */
    private parseFields(raw: Record<string, string>, keys: string[], ctx: any, issues: Issue[], existing?: Record<string, unknown>) {
        const out: Record<string, any> = {};
        const crit = (field: string, msg: string) => issues.push({ level: 'Kritik', field, msg });
        for (const key of keys) {
            if (key === 'op' || key === 'controlCode') continue;
            const v = this.cell(raw, key);
            if (!v) continue;
            const previous = existing?.[key];
            // Eski parametre kodları ve Excel'de metin olarak kaçışlanmış mevcut değerler korunur.
            if ((key !== 'directorate' || !existing?.directorateId) && typeof previous === 'string' && (previous.trim() === v || (/^[=+\-@\t\r]/.test(previous) && `'${previous}`.trim() === v))) continue;
            if (/^[=+@]/.test(v) && !/^[+-]?\d/.test(v)) { crit(key, `${LABEL[key]}: formül/komut içeren hücre kabul edilmez`); continue; }
            if (MAX[key] && v.length > MAX[key]!) { crit(key, `${LABEL[key]} ${MAX[key]} karakteri aşamaz`); continue; }
            switch (key) {
                case 'name': case 'description': case 'mehaz': case 'planningNote': case 'testSteps': case 'notes': out[key] = v; break;
                case 'directorate': {
                    const d = ctx.dirs.find((x: any) => norm(x.name) === norm(v) || (x.code && norm(x.code) === norm(v)));
                    if (!d) crit(key, `Geçersiz direktörlük: “${v}”`); else { out.directorateId = d.id; out._dir = d; if (!d.isActive) issues.push({ level: 'Uyarı', field: key, msg: `Direktörlük pasif: ${d.name}` }); }
                    break;
                }
                case 'gmy': {
                    const g = ctx.gmys.find((x: any) => norm(x.name) === norm(v) || (x.code && norm(x.code) === norm(v)));
                    if (!g) crit(key, `Geçersiz GMY: “${v}”`); else out._gmy = g;
                    break;
                }
                case 'orgUnit': {
                    const u = ctx.units.filter((x: any) => norm(x.name) === norm(v) || (x.code && norm(x.code) === norm(v)));
                    if (!u.length) crit(key, `Geçersiz birim: “${v}”`); else out._units = u;
                    break;
                }
                case 'frequency': {
                    const f = this.enumFrom(FREQUENCY_LABELS, v);
                    if (!f) crit(key, `Geçersiz kontrol sıklığı: “${v}”`); else out.frequency = f;
                    break;
                }
                case 'nature': { const n = this.enumFrom(NATURE_LABELS, v); if (!n) crit(key, `Geçersiz kontrol niteliği: “${v}”`); else out.nature = n; break; }
                case 'technicalDepth': {
                    const p = this.findParam(ctx, 'DERINLIK', v);
                    if (!p) crit(key, `Geçersiz teknik derinlik: “${v}”`); else out.technicalDepth = Number(p.code);
                    break;
                }
                case 'prepHours': case 'execHours': case 'evalHours': case 'secondReviewHours': {
                    const n = this.parseNumber(v);
                    if (Number.isNaN(n)) crit(key, `${LABEL[key]} sayısal olmalıdır: “${v}”`);
                    else if (n < 0) crit(key, `${LABEL[key]} negatif olamaz`);
                    else { if (n > 500) issues.push({ level: 'Uyarı', field: key, msg: `${LABEL[key]} olağan dışı yüksek (${n})` }); out[key] = n; }
                    break;
                }
                case 'secondReviewRequired': { const t = norm(v); if (t === 'evet') out[key] = true; else if (t === 'hayır' || t === 'hayir') out[key] = false; else crit(key, `Evet/Hayır olmalıdır: “${v}”`); break; }
                case 'months': { const m = this.parseMonths(v); if (!m) crit(key, `Geçersiz ay listesi: “${v}”`); else out.months = m; break; }
                case 'contactPerson': {
                    const user = ctx.users.find((candidate: any) => norm(candidate.email) === norm(v));
                    if (!user) crit(key, 'İletişim kişisi bulunamadı');
                    else if (!user.isActive && user.id !== existing?.contactPersonId) crit(key, 'İletişim kişisi pasif');
                    else out.contactPersonId = user.id;
                    break;
                }
                case 'assignee': case 'secondController': {
                    const u = ctx.users.find((x: any) => norm(x.email) === norm(v));
                    const ineligible = u && controllerIneligibility({ isActive: u.isActive, permissions: u.role?.permissions, directorateIds: [] }, key, null, false);
                    if (!u) crit(key, `Kullanıcı bulunamadı: “${v}”`);
                    else if (!u.isActive) crit(key, `Kullanıcı pasif: “${v}”`);
                    else if (ineligible) crit(key, `${u.firstName} ${u.lastName} ${LABEL[key].toLocaleLowerCase('tr-TR')} olamaz: ${ineligible}`);
                    else { out[key === 'assignee' ? 'assigneeId' : 'secondControllerId'] = u.id; if (!ctx.team.has(u.id)) issues.push({ level: 'Uyarı', field: key, msg: `${u.firstName} ${u.lastName} ${ctx.year} ekip/kapasite planında yok; kişi bazlı yükte görünmez` }); }
                    break;
                }
                default: {
                    const group = CONTROL_CODE_FIELDS[key];
                    if (group) {
                        const p = this.findParam(ctx, group, v);
                        if (!p) crit(key, `Geçersiz ${LABEL[key].toLocaleLowerCase('tr-TR')}: “${v}”`);
                        else { out[key] = p.code; if (p.isActive === false) issues.push({ level: 'Uyarı', field: key, msg: `${LABEL[key]} “${p.name}” pasif` }); }
                    }
                }
            }
        }
        // hiyerarşi kuralları
        if (out._units) {
            const dirId = out.directorateId ?? existing?.directorateId;
            const u = out._units.find((x: any) => !dirId || x.directorateId === dirId);
            if (!u) crit('orgUnit', 'Birim seçilen direktörlüğe ait değil'); else out.orgUnitId = u.id;
            delete out._units;
        }
        const directorate = out._dir ?? ctx.dirs.find((candidate: any) => candidate.id === existing?.directorateId);
        if (out._gmy && directorate?.gmyId && directorate.gmyId !== out._gmy.id) {
            crit('gmy', `“${directorate.name}” seçilen GMY altında tanımlı değil`);
        }
        if (out._dir || out._gmy) {
            const gmyName = directorate?.gmyUnit?.name ?? out._gmy?.name
                ?? (out.directorateId === existing?.directorateId ? existing?.gmy ?? null : null);
            if (out.directorateId !== undefined && out.directorateId !== existing?.directorateId
                || gmyName !== (directorate?.gmyUnit?.name ?? existing?.gmy ?? null)) out.gmy = gmyName;
        }
        if (out.directorateId && out.directorateId !== existing?.directorateId && existing?.orgUnitId && !out.orgUnitId) {
            out.orgUnitId = null;
        }
        delete out._gmy;
        delete out._dir;
        if (out.areaCode && out.subAreaCode) {
            const sub = this.findParam(ctx, 'ALTALAN', out.subAreaCode);
            if (sub?.parentCode && sub.parentCode !== out.areaCode) issues.push({ level: 'Uyarı', field: 'subAreaCode', msg: 'Alt alan seçilen kontrol alanına bağlı değil' });
        }
        if (out.assigneeId && out.assigneeId === out.secondControllerId) crit('secondController', 'Birinci ve ikinci kontrolcü aynı kişi olamaz (görevler ayrılığı)');
        return out;
    }

    /** Ay listesi → sıklık kuralı: referans ay grubu (eşit aralık) veya arızi tek ay. */
    private monthsToSchedule(freq: string, months: number[] | undefined, issues: Issue[]) {
        if (!months || !months.length) return {};
        if (freq === 'AD_HOC') {
            if (months.length > 1) issues.push({ level: 'Kritik', field: 'months', msg: 'Arızi kontrol için tek ay seçilmelidir' });
            return { selectedMonths: monthNumbersToLabels(months.slice(0, 1)) };
        }
        if (!usesReferenceMonth(freq)) { issues.push({ level: 'Uyarı', field: 'months', msg: `${FREQUENCY_LABELS[freq]} kontrolde planlanan aylar dikkate alınmaz` }); return {}; }
        const expected = computeMonthGroup(freq as any, months[0]);
        if (expected.join(',') !== months.join(',')) {
            issues.push({ level: 'Kritik', field: 'months', msg: `${FREQUENCY_LABELS[freq]} kontrolde her periyot penceresinde aynı sıradaki ay seçilmelidir (ör. ${expected.join(',')})` });
            return {};
        }
        return { referenceMonth: months[0], selectedMonths: monthNumbersToLabels(expected) };
    }

    private parseOp(raw: Record<string, string>, issues: Issue[]): ImportOp | null {
        const v = norm(this.cell(raw, 'op'));
        const op = IMPORT_OPS.find((o) => norm(o) === v || (v === 'pasif et' && o === 'PASİF ET') || (v === 'aktif et' && o === 'AKTİF ET') || (v === 'guncelle' && o === 'GÜNCELLE'));
        if (!op) issues.push({ level: 'Kritik', field: 'op', msg: `Geçersiz işlem türü: “${this.cell(raw, 'op')}” (EKLE, GÜNCELLE, PASİF ET, AKTİF ET)` });
        return op ?? null;
    }

    private diff(existing: any, data: Record<string, unknown>, ctx?: any) {
        const ch: RowResult['changes'] = [];
        for (const [k, v] of Object.entries(data)) {
            if (k.startsWith('_') || k === 'directorate') continue; // direktörlüğün metin kopyası ayrıca gösterilmez
            let old = existing?.[k];
            if (old instanceof Date) old = old.toISOString().slice(0, 10);
            const same = Array.isArray(v) ? JSON.stringify(old ?? []) === JSON.stringify(v) : (old ?? null) === (v ?? null);
            if (!same) ch.push({ field: k, label: CHANGE_LABEL[k] ?? LABEL[k] ?? k, old: this.display(k, old ?? null, ctx), new: this.display(k, v, ctx) });
        }
        return ch;
    }

    /** Ön izlemede kimlik/kod yerine okunur ad (kayda yazılan değer değişmez). */
    private display(field: string, v: unknown, ctx?: any): unknown {
        if (v === null || v === undefined || !ctx) return v;
        if (field === 'directorateId') return ctx.dirs.find((d: any) => d.id === v)?.name ?? v;
        if (field === 'orgUnitId') return ctx.units.find((u: any) => u.id === v)?.name ?? v;
        if (field === 'contactPersonId' || field === 'assigneeId' || field === 'secondControllerId') { const u = ctx.users.find((x: any) => x.id === v); return u ? `${u.firstName} ${u.lastName}` : v; }
        if (field === 'frequency') return FREQUENCY_LABELS[String(v)] ?? v;
        if (field === 'nature') return NATURE_LABELS[String(v)] ?? v;
        if (field === 'inScope') return v ? 'Kapsamda' : 'Kapsam dışı';
        const group = CONTROL_CODE_FIELDS[field] ?? (field === 'technicalDepth' ? 'DERINLIK' : null);
        if (group) return this.findParam(ctx, group, String(v))?.name ?? v;
        return v;
    }

    // ─────────────────────────────── envanter analizi

    private analyzeInventory(rawRows: Record<string, string>[], ctx: any): RowResult[] {
        const seenCodes = new Map<string, number>();
        const seenNew = new Map<string, number>();
        return rawRows.map((raw, i) => {
            const rowNo = i + 2; // başlık satırı 1
            const issues: Issue[] = [];
            const op = this.parseOp(raw, issues);
            const code = this.cell(raw, 'controlCode');
            const existing = code ? ctx.controlByCode.get(norm(code)) : null;
            const data = this.parseFields(raw, INVENTORY_KEYS, ctx, issues, existing);
            const res: RowResult = { rowNo, op: op ?? this.cell(raw, 'op'), action: 'error', controlCode: code || null, controlId: null, issues, changes: [] };
            if (code && !isControlCode(code)) {
                issues.push({ level: 'Kritik', field: 'controlCode', msg: CONTROL_CODE_FORMAT_MESSAGE });
                return res;
            }
            if (!op) return res;
            if (op === 'PASİF ET' || op === 'AKTİF ET') {
                issues.push({ level: 'Kritik', field: 'op', msg: 'Envanter için EKLE veya GÜNCELLE seçin. Kontrol kapsamı Yıllık Plan ekranından yönetilir.' });
                return res;
            }
            if (data.months) {
                const freq = data.frequency ?? existing?.frequency;
                const previousMonths = existing?.selectedMonths.length ? this.parseMonths(existing.selectedMonths.join(',')) : [];
                if (freq !== existing?.frequency || data.months.join(',') !== previousMonths?.join(',')) {
                    const sch = this.monthsToSchedule(freq ?? '', data.months, issues);
                    if (sch.selectedMonths) data.selectedMonths = sch.selectedMonths;
                }
                delete data.months;
            }
            const plan = this.inventoryAssignment(data, existing, ctx, issues);
            if (code) {
                const k = norm(code);
                if (seenCodes.has(k)) issues.push({ level: 'Kritik', field: 'controlCode', msg: `Kontrol kodu dosyada tekrar ediyor (satır ${seenCodes.get(k)})` });
                else seenCodes.set(k, rowNo);
            }
            if (op === 'EKLE' && existing) {
                if (existing.inventoryYears.length) {
                    issues.push({ level: 'Kritik', field: 'controlCode', msg: 'Bu kontrol seçili yılın envanterinde zaten var. GÜNCELLE kullanın.' });
                    return res;
                }
                res.extendsToYear = true;
            }
            if (op === 'EKLE' && !existing) {
                for (const k of ['description', 'directorateId', 'frequency', 'areaCode', 'kindCode']) {
                    if (data[k] === undefined && !issues.some((x) => x.field === (k === 'directorateId' ? 'directorate' : k))) {
                        issues.push({ level: 'Kritik', field: k, msg: `${LABEL[k === 'directorateId' ? 'directorate' : k]} zorunludur` });
                    }
                }
                if (data.technicalDepth === undefined && ['prepHours', 'execHours', 'evalHours'].some((k) => data[k] === undefined)) {
                    issues.push({ level: 'Uyarı', field: 'technicalDepth', msg: 'Teknik derinlik veya süreler girilmedi; iş yükü eksik hesaplanır' });
                }
                if (data.description && data.directorateId && data.frequency) {
                    const sig = `${norm(data.description)}|${data.directorateId}|${data.frequency}`;
                    const dupDb = ctx.controls.find((c: any) => c.status === 'ACTIVE' && `${norm(c.description)}|${c.directorateId}|${c.frequency}` === sig);
                    if (dupDb) issues.push({ level: 'Kritik', field: 'description', msg: `Aynı tanım, direktörlük ve sıklıkta aktif kontrol zaten var (${dupDb.controlId}) — muhtemel mükerrer; GÜNCELLE kullanınız` });
                    else if (seenNew.has(sig)) issues.push({ level: 'Kritik', field: 'description', msg: `Aynı kontrol dosyada tekrar ediyor (satır ${seenNew.get(sig)})` });
                    else seenNew.set(sig, rowNo);
                }
                if (!issues.some((x) => x.level === 'Kritik')) { res.action = 'add'; res.data = data; res.changes = [...this.diff({}, data, ctx), ...(plan?.changes ?? [])]; res.plan = plan?.assignment; }
                return res;
            }
            if (!code) { issues.push({ level: 'Kritik', field: 'controlCode', msg: `${op} için kontrol kodu zorunludur` }); return res; }
            if (!existing) { issues.push({ level: 'Kritik', field: 'controlCode', msg: `Kontrol bulunamadı: ${code}` }); return res; }
            res.controlId = existing.id; res.controlCode = existing.controlId;
            if (issues.some((x) => x.level === 'Kritik')) return res;
            res.changes = [...this.diff(existing, data, ctx), ...(plan?.changes ?? [])];
            res.action = res.changes.length || res.extendsToYear ? 'update' : 'nochange';
            res.data = data;
            res.plan = plan?.assignment;
            return res;
        });
    }

    /**
     * Envanter satırındaki Birinci/İkinci Kontrolcü (kullanıcı kararı 2026-12-05): ikisi de isteğe bağlıdır.
     * Doluysa kontrol seçili yılın plan TASLAĞINA bu kontrolcülerle eklenir (onay akışı değişmez); boşsa yalnız
     * envanter yazılır. Kontrolcüler kontrol kaydına yazılmaz — `data`'dan çıkarılıp ayrı döndürülür.
     */
    private inventoryAssignment(data: Record<string, any>, existing: any, ctx: any, issues: Issue[]) {
        if (data.assigneeId === undefined && data.secondControllerId === undefined) return null;
        const given: { assigneeId?: string; secondControllerId?: string } = {};
        if (data.assigneeId !== undefined) given.assigneeId = data.assigneeId;
        if (data.secondControllerId !== undefined) given.secondControllerId = data.secondControllerId;
        delete data.assigneeId;
        delete data.secondControllerId;
        const crit = (msg: string) => { issues.push({ level: 'Kritik', field: 'assignee', msg }); return null; };
        const status = ctx.draft?.status as string | undefined;
        if (status && LOCKED_DRAFT_STATUSES.includes(status)) {
            return crit(`${ctx.year} yıllık planı onay sürecinde; kontrolcü atanamaz. Kontrolcü sütunlarını boş bırakın veya önce plan için değişiklik talep edin.`);
        }
        if (status === 'APPLIED' && ctx.year < new Date().getFullYear()) {
            return crit(`${ctx.year} geçmiş yılın onaylanmış planıdır; kontrolcü ataması yapılamaz.`);
        }
        const item = existing ? (ctx.draft?.items ?? []).find((row: any) => row.controlId === existing.id) : null;
        const scope = existing?.yearScopes?.find((row: any) => row.status === 'ACTIVE');
        const current = { assigneeId: item ? item.assigneeId : scope?.assigneeId ?? null, secondControllerId: item ? item.secondControllerId : scope?.secondControllerId ?? null };
        const next = { assigneeId: given.assigneeId ?? current.assigneeId, secondControllerId: given.secondControllerId ?? current.secondControllerId };
        if (next.assigneeId && next.assigneeId === next.secondControllerId) {
            return crit('Birinci ve ikinci kontrolcü aynı kişi olamaz (görevler ayrılığı)');
        }
        const inScope = item ? item.inScope : !!scope;
        const changes = this.diff(current, given, ctx);
        if (existing && !inScope) {
            issues.push({ level: 'Uyarı', field: 'assignee', msg: `Kontrol ${ctx.year} planında değil; kontrolcü atandığı için plan taslağına eklenecek` });
            changes.push({ field: 'inScope', label: CHANGE_LABEL.inScope, old: this.display('inScope', false, ctx), new: this.display('inScope', true, ctx) });
        }
        if (!changes.length) return null;
        const assignment: PlanAssignment = { ...given };
        if (!item) {
            // Yeni taslak kalemi: sıklık ve aylar envanterdeki (veya bu satırdaki) değerden alınır.
            assignment.frequency = data.frequency ?? existing?.frequency;
            assignment.selectedMonths = data.selectedMonths ?? existing?.selectedMonths ?? [];
        }
        return { assignment, changes };
    }

    // ─────────────────────────────── yıllık plan analizi

    private analyzePlan(rawRows: Record<string, string>[], ctx: any): RowResult[] {
        const seen = new Map<string, number>();
        const draftByControl = new Map((ctx.draft?.items ?? []).map((i: any) => [i.controlId, i]));
        return rawRows.map((raw, i) => {
            const rowNo = i + 2;
            const issues: Issue[] = [];
            const op = this.parseOp(raw, issues);
            const code = this.cell(raw, 'controlCode');
            const data = this.parseFields(raw, PLAN_KEYS, ctx, issues);
            const res: RowResult = { rowNo, op: op ?? this.cell(raw, 'op'), action: 'error', controlCode: code || null, controlId: null, issues, changes: [] };
            if (!op) return res;
            if (!code) { issues.push({ level: 'Kritik', field: 'controlCode', msg: 'Kontrol kodu zorunludur (yıllık plan yalnız envanterdeki kontrollerle çalışır)' }); return res; }
            const match = /^(\d{4})-(BTK-\d{4,})$/.exec(code);
            if (match && Number(match[1]) !== ctx.year) {
                issues.push({ level: 'Kritik', field: 'controlCode', msg: `Planlama kodu ${ctx.year} yılına ait olmalıdır.` });
                return res;
            }
            const baseCode = match?.[2] ?? code;
            if (!isControlCode(baseCode)) {
                issues.push({ level: 'Kritik', field: 'controlCode', msg: 'Geçersiz planlama kodu.' });
                return res;
            }
            const k = norm(baseCode);
            if (seen.has(k)) { issues.push({ level: 'Kritik', field: 'controlCode', msg: `Kontrol dosyada tekrar ediyor (satır ${seen.get(k)})` }); return res; }
            seen.set(k, rowNo);
            const c = ctx.controlByCode.get(k);
            if (!c) { issues.push({ level: 'Kritik', field: 'controlCode', msg: `Kontrol bulunamadı: ${code}` }); return res; }
            res.controlId = c.id; res.controlCode = computePeriodCode(c.controlId, ctx.year);
            const inScopeNow = (draftByControl.get(c.id) as any)?.inScope ?? c.yearScopes.some((s: any) => s.status === 'ACTIVE');
            const include = op !== 'PASİF ET';
            const freq = data.frequency ?? (draftByControl.get(c.id) as any)?.frequency ?? c.frequency;
            const sch = this.monthsToSchedule(freq, data.months, issues);
            delete data.months;
            if (issues.some((x) => x.level === 'Kritik')) return res;
            const patch: Record<string, unknown> = { inScope: include, ...data, ...sch };
            if (data.frequency && !sch.referenceMonth && usesReferenceMonth(data.frequency)) issues.push({ level: 'Uyarı', field: 'months', msg: 'Planlanan aylar boş; dönem sonu ayları kullanılır (Yıllık Plan › dengeli ay önerisiyle değiştirilebilir)' });
            const existing: any = draftByControl.get(c.id) ?? c.yearScopes[0] ?? {};
            res.changes = this.diff({ inScope: inScopeNow, ...existing }, patch, ctx);
            res.action = !include ? (inScopeNow ? 'exclude' : 'nochange') : !inScopeNow ? 'include' : res.changes.length ? 'update' : 'nochange';
            res.data = patch;
            return res;
        });
    }

    // ─────────────────────────────── mevzuat / risk eşleştirmeleri

    private analyzeLinks(rawLinks: Record<string, string>[], rows: RowResult[], ctx: any) {
        const get = (raw: Record<string, string>, col: string) => String(Object.entries(raw).find(([h]) => norm(h) === norm(col))?.[1] ?? '').trim();
        return rawLinks.map((raw, i) => {
            const rowNo = i + 2;
            const ref = get(raw, 'Kontrol Kodu');
            const kind = norm(get(raw, 'İlişki Türü'));
            const refCode = get(raw, 'Mevzuat Kodu veya Risk Kodu');
            const article = get(raw, 'Madde No');
            const mappingType = get(raw, 'Risk Eşleştirme Türü').toUpperCase() || 'PRIMARY';
            let controlId: string | null = null, rowRef: number | null = null, targetId: string | null = null, error: string | null = null, exists = false;
            const m = /^satır\s*(\d+)$/i.exec(ref) || /^satir\s*(\d+)$/i.exec(ref);
            if (m) {
                rowRef = Number(m[1]);
                const r = rows.find((x) => x.rowNo === rowRef);
                if (!r || r.action === 'error') error = `Satır ${rowRef} geçerli bir kontrol satırı değil`;
            } else {
                const c = ctx.controlByCode.get(norm(ref));
                if (!c) error = `Kontrol bulunamadı: ${ref}`; else controlId = c.id;
            }
            if (!error) {
                if (kind === 'mevzuat') {
                    const a = ctx.regs.find((x: any) => (norm(x.regulation.code) === norm(refCode) || norm(x.regulation.name) === norm(refCode)) && norm(x.articleCode) === norm(article));
                    if (!a) error = `Mevzuat maddesi bulunamadı: ${refCode} / ${article}`;
                    else { targetId = a.id; exists = !!controlId && ctx.controls.find((c: any) => c.id === controlId)?.regulations.some((x: any) => x.articleId === a.id); }
                } else if (kind === 'risk') {
                    const r = ctx.risks.find((x: any) => norm(x.riskId) === norm(refCode));
                    if (!['PRIMARY', 'SECONDARY'].includes(mappingType)) error = 'Risk eşleştirme türü PRIMARY veya SECONDARY olmalıdır';
                    else if (!r) error = `Risk bulunamadı: ${refCode}`;
                    else { targetId = r.id; exists = !!controlId && ctx.controls.find((c: any) => c.id === controlId)?.risks.some((x: any) => x.riskId === r.id); }
                } else error = 'İlişki türü Mevzuat veya Risk olmalıdır';
            }
            return { rowNo, kind: kind === 'risk' ? 'Risk' : 'Mevzuat', controlRef: ref, controlId, rowRef, targetId, refCode, article, mappingType, error, exists };
        });
    }

    private summarize(rows: RowResult[], links: any[]) {
        const c = (a: Action) => rows.filter((r) => r.action === a).length;
        return {
            total: rows.length, add: c('add'), update: c('update'), nochange: c('nochange'), deactivate: c('deactivate'), activate: c('activate'),
            include: c('include'), exclude: c('exclude'), error: c('error'),
            warnings: rows.reduce((a, r) => a + r.issues.filter((x) => x.level === 'Uyarı').length, 0),
            links: { total: links.length, error: links.filter((l) => l.error).length, existing: links.filter((l) => l.exists).length, add: links.filter((l) => !l.error && !l.exists).length },
        };
    }

    // ─────────────────────────────── yazma (tek transaction)

    private async write(tx: Prisma.TransactionClient, dto: ImportRowsDto, year: number, rows: RowResult[], links: any[], userId: string, mode: 'all' | 'valid') {
        const idsByRow: Record<number, string> = {}, codesByRow: Record<number, string> = {};
        let created = 0, updated = 0, statusChanged = 0, planItems = 0, linksAdded = 0;
        const source = `Import ${dto.fileName}`;
        if (dto.kind === 'CONTROL_INVENTORY') {
            if ((await this.params.lockState(year, tx)).yearStatus === 'ARCHIVED') {
                throw new BadRequestException('Arşivlenmiş yılın kontrol envanteri düzenlenemez.');
            }
            for (const r of rows) {
                if (r.action === 'error' || r.action === 'nochange' || !r.data) continue;
                const data = { ...r.data } as Record<string, any>;
                if (r.action === 'add') {
                    const controlId = r.controlCode ?? await generateControlCode(tx);
                    if (r.controlCode) {
                        const alias = await tx.codeAlias.findUnique({
                            where: { entityType_oldCode: { entityType: 'CONTROL', oldCode: controlId } }, select: { id: true },
                        });
                        if (alias) throw new BadRequestException(`${controlId} geçmişte kullanılmış bir kontrol kodudur.`);
                        await reserveControlCode(tx, controlId);
                    }
                    const c = await tx.control.create({
                        data: {
                            ...data, controlId, name: data.name || data.description?.slice(0, 500) || controlId, description: data.description, type: 'BT', nature: data.nature || 'PREVENTIVE',
                            automation: 'MANUAL', frequency: data.frequency, selectedMonths: data.selectedMonths ?? [],
                            ownerId: userId, directorate: (await tx.directorate.findUnique({ where: { id: data.directorateId }, select: { name: true } }))?.name ?? null,
                        } as any,
                    });
                    const snapshot = await tx.control.findUniqueOrThrow({ where: { id: c.id }, include: SNAPSHOT_CONTROL_INCLUDE });
                    await tx.controlInventoryYear.create({
                        data: { controlId: c.id, year, definition: inventoryDefinition(snapshot) as Prisma.InputJsonObject },
                    });
                    await tx.controlVersion.create({ data: { controlId: c.id, version: 1, snapshot: versionSnapshot(c) as any, changeNote: source, changedKeys: [], createdById: userId } });
                    await tx.auditLog.create({ data: { userId, action: 'CREATE', entityType: 'Control', entityId: c.id, newValue: { ...c, source } as any } });
                    idsByRow[r.rowNo] = c.id; codesByRow[r.rowNo] = c.controlId; created++;
                } else {
                    const old = await tx.control.findUniqueOrThrow({ where: { id: r.controlId! }, include: SNAPSHOT_CONTROL_INCLUDE });
                    const where = { controlId_year: { controlId: old.id, year } };
                    const annual = await tx.controlInventoryYear.findUnique({ where });
                    if (r.extendsToYear && annual) throw new BadRequestException(`${old.controlId} seçili yıla zaten eklenmiş.`);
                    const before = (annual?.definition ?? inventoryDefinition(old)) as Prisma.InputJsonObject;
                    const update = { ...before, ...data } as Prisma.InputJsonObject;
                    const record = await tx.controlInventoryYear.upsert({ where, create: { controlId: old.id, year, definition: update }, update: { definition: update } });
                    await tx.auditLog.create({
                        data: { userId, action: annual ? 'UPDATE' : 'CREATE', entityType: 'ControlInventoryYear', entityId: record.id,
                            oldValue: before, newValue: { year, controlId: old.id, definition: update, source } },
                    });
                    idsByRow[r.rowNo] = old.id; codesByRow[r.rowNo] = old.controlId; updated++;
                }
            }
            planItems = await this.writeInventoryAssignments(tx, year, rows, idsByRow, userId, source);
            for (const l of links) {
                if (l.error || l.exists) continue;
                const controlId = l.controlId ?? (l.rowRef ? idsByRow[l.rowRef] : null);
                if (!controlId) { if (mode === 'all') throw new BadRequestException(`Eşleştirme satırı ${l.rowNo}: kontrol yazılmadı`); continue; }
                const where = { controlId_year: { controlId, year } };
                const annual = await tx.controlInventoryYear.findUnique({ where });
                const master = annual ? null : await tx.control.findUniqueOrThrow({ where: { id: controlId }, include: SNAPSHOT_CONTROL_INCLUDE });
                const definition = (annual?.definition ?? inventoryDefinition(master!)) as Prisma.JsonObject;
                const key = l.kind === 'Mevzuat' ? 'regulationArticleIds' : 'riskIds';
                const liveIds = Array.isArray(definition[key]) ? definition[key] : [];
                if (liveIds.includes(l.targetId)) continue;
                const update = {
                    ...definition, [key]: [...liveIds, l.targetId],
                    ...(l.kind === 'Risk' && {
                        riskMappings: [...(Array.isArray(definition.riskMappings) ? definition.riskMappings : []),
                            { riskId: l.targetId, mappingType: l.mappingType }],
                    }),
                } as Prisma.InputJsonObject;
                const record = await tx.controlInventoryYear.upsert({ where, create: { controlId, year, definition: update }, update: { definition: update } });
                await tx.auditLog.create({
                    data: { userId, action: l.kind === 'Mevzuat' ? 'CONTROL_REGULATION_LINK' : 'MAP_RISK',
                        entityType: 'ControlInventoryYear', entityId: record.id, newValue: { year, controlId, targetId: l.targetId, source } },
                });
                linksAdded++;
            }
        } else {
            await this.params.ensureYear(year, userId, tx);
            let draft = await tx.annualPlanDraft.findUnique({ where: { year } });
            if (!draft) draft = await tx.annualPlanDraft.create({ data: { year, updatedById: userId } });
            if (['IN_REVIEW', 'PENDING_APPROVAL', 'APPROVED'].includes(draft.status)) throw new BadRequestException('Plan onay sürecinde; import yapılamaz.');
            const claim = await tx.annualPlanDraft.updateMany({ where: { id: draft.id, revision: draft.revision }, data: this.annualPlan.draftMutation(userId) as any });
            if (!claim.count) throw new BadRequestException('Taslak eşzamanlı olarak güncellendi; tekrar deneyiniz.');
            const items = rows.filter((r) => r.action !== 'error' && r.action !== 'nochange' && r.data).map((r) => {
                const d = r.data as Record<string, any>;
                return { controlId: r.controlId!, inScope: d.inScope, frequency: d.frequency, referenceMonth: d.referenceMonth, selectedMonths: d.selectedMonths,
                    assigneeId: d.assigneeId, secondControllerId: d.secondControllerId, technicalDepth: d.technicalDepth, prepHours: d.prepHours, execHours: d.execHours,
                    evalHours: d.evalHours, secondReviewHours: d.secondReviewHours, secondReviewRequired: d.secondReviewRequired, priorityCode: d.priorityCode,
                    planningNote: d.planningNote, reason: source };
            });
            await this.annualPlan.upsertDraftItemsInTx(tx, draft.id, items as any);
            for (const r of rows) if (r.controlId) { idsByRow[r.rowNo] = r.controlId; codesByRow[r.rowNo] = r.controlCode!; }
            planItems = items.length;
            await tx.auditLog.create({ data: { userId, action: 'ANNUAL_PLAN_IMPORT', entityType: 'AnnualPlanDraft', entityId: draft.id, newValue: { year, revision: draft.revision + 1, items: planItems, source } } });
        }
        return { created, updated, statusChanged, planItems, linksAdded, idsByRow, codesByRow };
    }

    /** Envanter satırlarındaki kontrolcü atamalarını seçili yılın plan taslağına yazar (aynı transaction). */
    private async writeInventoryAssignments(tx: Prisma.TransactionClient, year: number, rows: RowResult[], idsByRow: Record<number, string>, userId: string, source: string) {
        const items = rows.filter((r) => r.plan && r.action !== 'error' && r.action !== 'nochange' && idsByRow[r.rowNo]).map((r) => ({
            controlId: idsByRow[r.rowNo], inScope: true, reason: source,
            ...(r.plan!.assigneeId !== undefined && { assigneeId: r.plan!.assigneeId }),
            ...(r.plan!.secondControllerId !== undefined && { secondControllerId: r.plan!.secondControllerId }),
            ...(r.plan!.frequency && { frequency: r.plan!.frequency, selectedMonths: r.plan!.selectedMonths ?? [] }),
        }));
        if (!items.length) return 0;
        await this.params.ensureYear(year, userId, tx);
        let draft = await tx.annualPlanDraft.findUnique({ where: { year } });
        if (!draft) draft = await tx.annualPlanDraft.create({ data: { year, updatedById: userId } });
        if (LOCKED_DRAFT_STATUSES.includes(draft.status)) throw new BadRequestException(`${year} yıllık planı onay sürecinde; kontrolcü ataması yapılamaz.`);
        const claim = await tx.annualPlanDraft.updateMany({ where: { id: draft.id, revision: draft.revision }, data: this.annualPlan.draftMutation(userId) as any });
        if (!claim.count) throw new BadRequestException('Plan taslağı eşzamanlı olarak güncellendi; tekrar deneyiniz.');
        await this.annualPlan.upsertDraftItemsInTx(tx, draft.id, items as any);
        await tx.auditLog.create({
            data: { userId, action: 'ANNUAL_PLAN_IMPORT', entityType: 'AnnualPlanDraft', entityId: draft.id,
                newValue: { year, revision: draft.revision + 1, items: items.length, source, origin: 'CONTROL_INVENTORY',
                    assignments: items.map(({ controlId, assigneeId, secondControllerId }: any) => ({ controlId, assigneeId, secondControllerId })) } },
        });
        return items.length;
    }

    // ─────────────────────────────── geçmiş, export, şablon referansı, senaryolar

    async listJobs() {
        const jobs = await this.prisma.planningImportJob.findMany({ orderBy: { createdAt: 'desc' }, take: 100, select: { id: true, kind: true, year: true, fileName: true, status: true, summary: true, error: true, createdAt: true, createdById: true } });
        const users = await this.prisma.user.findMany({ where: { id: { in: [...new Set(jobs.map((j) => j.createdById))] } }, select: { id: true, firstName: true, lastName: true } });
        const nm = new Map(users.map((u) => [u.id, `${u.firstName} ${u.lastName}`]));
        return jobs.map((j) => ({ ...j, createdBy: nm.get(j.createdById) ?? '—' }));
    }

    async getJob(id: string) {
        const j = await this.prisma.planningImportJob.findUnique({ where: { id } });
        if (!j) throw new NotFoundException('Import kaydı bulunamadı');
        return j;
    }

    /** Envanter dışa aktarımı ve şablon için kontrol verisi (Excel'i tarayıcı üretir; formül enjeksiyonu orada kaçışlanır). */
    async inventoryExport(year?: number) {
        const controls = await this.prisma.control.findMany({
            where: { deletedAt: null, ...(year !== undefined && { inventoryYears: { some: { year } } }) }, orderBy: { controlId: 'asc' },
            include: { ...(year !== undefined && { inventoryYears: { where: { year }, select: { definition: true } },
                yearScopes: { where: { year, status: 'ACTIVE' }, select: { assigneeId: true, secondControllerId: true } } }), directorateRel: { select: { name: true, gmyUnit: { select: { name: true } } } }, orgUnit: { select: { name: true } },
                risks: { where: { risk: { deletedAt: null } }, select: { mappingType: true, risk: { select: { riskId: true } } } }, regulations: { select: { article: { select: { articleCode: true, regulation: { select: { code: true } } } } } } },
        });
        const definitions = new Map(controls.map(c => [c.id, (c.inventoryYears?.[0]?.definition ?? null) as any]));
        const specs = [...definitions.values()].filter(Boolean);
        const [riskRows, regulationRows, dirs, units] = await Promise.all([
            this.prisma.risk.findMany({ where: { id: { in: specs.flatMap(d => d.riskIds ?? []) }, deletedAt: null }, select: { id: true, riskId: true } }),
            this.prisma.regulationArticle.findMany({ where: { id: { in: specs.flatMap(d => d.regulationArticleIds ?? []) } }, select: { id: true, articleCode: true, regulation: { select: { code: true } } } }),
            this.prisma.directorate.findMany({ where: { id: { in: specs.flatMap(d => d.directorateId ? [d.directorateId] : []) } }, select: { id: true, name: true, gmyUnit: { select: { name: true } } } }),
            this.prisma.orgUnit.findMany({ where: { id: { in: specs.flatMap(d => d.orgUnitId ? [d.orgUnitId] : []) } }, select: { id: true, name: true } }),
        ]);
        const riskById = new Map(riskRows.map(row => [row.id, row.riskId]));
        const regulationById = new Map(regulationRows.map(row => [row.id, row]));
        const dirById = new Map(dirs.map(row => [row.id, row]));
        const unitById = new Map(units.map(row => [row.id, row]));
        for (const control of controls) {
            const definition = definitions.get(control.id);
            if (!definition) continue;
            Object.assign(control, definition, {
                directorateRel: dirById.get(definition.directorateId) ?? null,
                orgUnit: unitById.get(definition.orgUnitId) ?? null,
            });
        }
        // Kontrolcüler yıla özeldir: önce plan taslağı kalemi, yoksa aktif dönem kontrolü (yıl verilmediyse boş).
        const draftItems = year === undefined ? [] : await this.prisma.annualPlanDraftItem.findMany({
            where: { draft: { year }, controlId: { in: controls.map(c => c.id) } }, select: { controlId: true, assigneeId: true, secondControllerId: true },
        });
        const draftByControl = new Map(draftItems.map(item => [item.controlId, item]));
        const assignment = (c: any) => draftByControl.get(c.id) ?? c.yearScopes?.[0] ?? null;
        const contactIds = [...new Set(controls.flatMap(control => [control.contactPersonId, assignment(control)?.assigneeId, assignment(control)?.secondControllerId].filter((id): id is string => !!id)))];
        const contacts = new Map((await this.prisma.user.findMany({
            where: { id: { in: contactIds }, deletedAt: null }, select: { id: true, email: true },
        })).map(user => [user.id, user.email]));
        const email = (id: string | null | undefined) => (id ? contacts.get(id) ?? '' : '');
        return controls.map((c) => ({
            id: c.id, controlCode: c.controlId, name: c.name, description: c.description, gmy: c.directorateRel?.gmyUnit?.name ?? c.gmy ?? '', directorate: c.directorateRel?.name ?? c.directorate ?? '',
            orgUnit: c.orgUnit?.name ?? '', areaCode: c.areaCode, subAreaCode: c.subAreaCode, kindCode: c.kindCode, nature: c.nature, methodCode: c.methodCode,
            frequency: c.frequency, priorityCode: c.priorityCode, technicalDepth: c.technicalDepth, prepHours: c.prepHours, execHours: c.execHours, evalHours: c.evalHours,
            secondReviewHours: c.secondReviewHours, secondReviewRequired: c.secondReviewRequired, months: c.selectedMonths,
            mehaz: c.mehaz,
            planningNote: c.planningNote, version: c.version, testSteps: c.testSteps, notes: c.notes, contactPerson: email(c.contactPersonId),
            assignee: email(assignment(c)?.assigneeId), secondController: email(assignment(c)?.secondControllerId),
            risks: definitions.get(c.id)
                ? (definitions.get(c.id).riskIds ?? []).flatMap((id: string) => riskById.has(id)
                    ? [{ code: riskById.get(id), mappingType: definitions.get(c.id).riskMappings?.find((r: any) => r.riskId === id)?.mappingType ?? 'PRIMARY' }] : [])
                : c.risks.map(r => ({ code: r.risk.riskId, mappingType: r.mappingType })),
            regulations: definitions.get(c.id)
                ? (definitions.get(c.id).regulationArticleIds ?? []).flatMap((id: string) => {
                    const article = regulationById.get(id);
                    return article ? [{ code: article.regulation.code, article: article.articleCode }] : [];
                })
                : c.regulations.map(r => ({ code: r.article.regulation.code, article: r.article.articleCode })),
        }));
    }

    /** Şablonun “Geçerli Parametreler” sayfası: yılın kodları + organizasyon + ekip e-postaları. */
    async templateReference(year: number) {
        const [set, organization, team, regs, users] = await Promise.all([
            this.params.getParams(year),
            loadOrganization(this.prisma, year),
            this.prisma.planningTeamMember.findMany({ where: { year, isActive: true }, select: { user: { select: { email: true, firstName: true, lastName: true } } } }),
            this.prisma.regulation.findMany({ where: { isActive: true }, select: { code: true, name: true, articles: { select: { articleCode: true }, take: 500 } }, orderBy: { code: 'asc' } }),
            this.prisma.user.findMany({ where: { isActive: true, deletedAt: null }, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
                select: { email: true, firstName: true, lastName: true, role: { select: { permissions: true } } } }),
        ]);
        // Şablondaki kontrolcü açılır listeleri: izin kuralını (controllerIneligibility) geçen aktif kullanıcılar.
        const eligible = (role: 'assignee' | 'secondController') => users
            .filter(u => u.email && !controllerIneligibility({ isActive: true, permissions: u.role?.permissions, directorateIds: [] }, role, null, false))
            .map(u => ({ email: u.email as string, name: `${u.firstName} ${u.lastName}` }));
        const maxRows = Number(set.params.find(p => p.group === 'SYS' && p.code === 'MAX_IMPORT_ROWS')?.value) || 3000;
        const fieldsByKey = new Map(CURRENT_FIELDS.map(field => [field.key, field]));
        const templateColumns = (keys: string[]) => keys.flatMap(key => {
            const field = fieldsByKey.get(key);
            return field ? [field.template] : [];
        });
        return {
            templateVersion: TEMPLATE_VERSION, year, maxRows: Math.min(maxRows, 5000), operations: IMPORT_OPS, inventoryOperations: INVENTORY_IMPORT_OPS, paramGroups: CURRENT_PARAM_GROUPS,
            params: (set.params as any[]).filter((p) => p.isActive !== false && p.group !== 'SYS' && isCurrentPlanningParam(p)).map((p) => ({ group: p.group, code: p.code, name: p.name, parentCode: p.parentCode })),
            frequencies: FREQUENCY_LABELS, natures: NATURE_LABELS,
            gmys: organization.gmys.filter(row => row.isActive).map(({ name, code }) => ({ name, code })),
            directorates: organization.directorates.filter(row => row.isActive).map(row => ({
                name: row.name, code: row.code, gmy: organization.gmys.find(gmy => gmy.id === row.gmyId)?.name ?? '',
            })),
            orgUnits: organization.orgUnits.filter(row => row.isActive).map(row => ({
                name: row.name, directorate: organization.directorates.find(director => director.id === row.directorateId)?.name ?? '',
            })),
            team: team.map((t) => ({ email: t.user.email, name: `${t.user.firstName} ${t.user.lastName}` })),
            controllers: { assignee: eligible('assignee'), secondController: eligible('secondController') },
            regulations: regs.map((r) => ({ code: r.code, name: r.name, articles: r.articles.map((a) => a.articleCode) })),
            fields: CURRENT_FIELDS, linkColumns: LINK_COLUMNS,
            inventoryColumns: templateColumns(INVENTORY_KEYS),
            planColumns: templateColumns(PLAN_KEYS),
        };
    }

    async listScenarios(year: number) {
        return this.prisma.planningScenario.findMany({ where: { year }, orderBy: { createdAt: 'desc' } });
    }

    async saveScenario(year: number, dto: SaveScenarioDto, userId: string) {
        return this.prisma.$transaction(async (tx) => {
            const s = await tx.planningScenario.create({ data: { year, name: dto.name, params: dto.params as any, createdById: userId } });
            await tx.auditLog.create({ data: { userId, action: 'PLANNING_SCENARIO_SAVE', entityType: 'PlanningScenario', entityId: s.id, newValue: s as any } });
            return s;
        });
    }

    async deleteScenario(id: string, userId: string) {
        return this.prisma.$transaction(async (tx) => {
            const old = await tx.planningScenario.findUnique({ where: { id } });
            if (!old) throw new NotFoundException('Senaryo bulunamadı');
            await tx.planningScenario.delete({ where: { id } });
            await tx.auditLog.create({ data: { userId, action: 'PLANNING_SCENARIO_DELETE', entityType: 'PlanningScenario', entityId: id, oldValue: old as any } });
            return { deleted: true };
        });
    }
}
