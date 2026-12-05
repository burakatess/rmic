import { Injectable, NotFoundException, BadRequestException, ConflictException, Optional } from '@nestjs/common';
import { PrismaService } from '../../prisma';
import { AccessScopeService } from '../../common/services/access-scope.service';
import { controllerIneligibility } from '../../common/services/controller-eligibility';
import { controlSnapshot, inventoryDefinition, SNAPSHOT_CONTROL_INCLUDE } from './planning/planning-snapshot';
import { computeScopePeriods, computeMonthGroup, monthNumbersToLabels, scopeMonthsFor, ScopePeriod, filterPeriodsByValidity, shiftToWorkDay } from './control-period.util';
import { AddScopeDto, BulkAddScopeDto, ChangePeriodicityDto, CopyScopeDto, RemoveScopeDto } from './dto/control-scope.dto';
import { nextTestIdentity } from './test-code.util';
import { monthAssignment, type MonthAssignment } from './month-assignment';
import { computePeriodCode } from './period-code.util';
import { Prisma, type ControlFrequency, type ControlTest } from '@prisma/client';
import { personFieldWhere } from '../../common/util/person-filter';
import { periodControlStage } from '../../common/workflow/workflow-stages';
import { isTestOverdue } from '../../common/util/metric-definitions';

const LIVE_TASK_STATUSES_FREE = ['BEKLIYOR'];
const LIVE_TASK_STATUSES_DECISION = ['DEVAM_EDIYOR', 'TAMAMLANDI', 'GERI_GONDERILDI'];
// Dönem Kontrolleri listesi/özet ile AYNI durum tanımı (control-dashboard.service.ts
// ile birebir — madde 24: "aynı durum/tarih/kapsam tanımları").
const ACTIVE_TASK_STATUSES = ['BEKLIYOR', 'DEVAM_EDIYOR', 'TAMAMLANDI', 'GERI_GONDERILDI', 'ONAYLANDI'];

/**
 * Kontrol–yıl ilişkisi (ControlYearScope) ve buna bağlı periyodik task
 * (ControlTest) üretimini yönetir. Control ana envanterdir ve burada
 * asla silinmez/mutasyona uğramaz — bu servis yalnızca kapsam ve task
 * yaşam döngüsüyle ilgilenir (bkz. plan "KONTROL ENVANTERİ").
 */
@Injectable()
export class ControlScopeService {
    constructor(private prisma: PrismaService, @Optional() private accessScope?: AccessScopeService) { }

    // ─── Yıl listesi (kod değişikliği gerektirmeden genişler) ────────────────
    async getScopeYears() {
        const currentYear = new Date().getFullYear();
        const base = [currentYear - 1, currentYear, currentYear + 1, currentYear + 2, currentYear + 3];
        const existing = await this.prisma.controlYearScope.findMany({ select: { year: true }, distinct: ['year'] });
        const set = new Set<number>([...base, ...existing.map(e => e.year)]);
        return { years: Array.from(set).sort((a, b) => a - b) };
    }

    // ─── Task üretimi (paylaşılan, eşzamanlılığa dayanıklı) ──────────────────
    /** createMany + skipDuplicates: (scopeId,periodKey) DB kısıtı sayesinde
     * tekrarlı/eşzamanlı çağrılar mükerrer task üretmez (P2002 yerine sessiz atlama). */
    private async generateTasksForPeriods(
        tx: any,
        scope: { id: string; year: number; assigneeId?: string | null; secondControllerId?: string | null; monthAssignments?: unknown },
        control: { id: string; controlId: string; type: string; ownerId: string; directorateId: string | null },
        periods: ScopePeriod[],
        occurrenceIds?: ReadonlyMap<string, string>,
    ): Promise<number> {
        if (periods.length === 0) return 0;
        // 2026-12 (BTİK planlama): yıla özel planlanan başlangıç/bitiş dışındaki dönemler için görev açılmaz;
        // hedef tarih resmî tatili de atlar. (Kontrol düzeyindeki geçerlilik tarihleri kaldırıldı.)
        // Tablolar boşsa davranış öncekiyle aynıdır (yalnız hafta sonu → Cuma).
        periods = await this.applyPlanningCalendar(tx, scope, control.id, periods);
        if (periods.length === 0) return 0;
        // testNo: (control,year) bazlı atomik sayaç — RecordCounter üzerinden
        // her çağrı gerçek, taahhüt-beklemeyen bir artış görür (bkz. test-code.util.ts).
        const preferredIds = periods.flatMap(period => {
            const id = occurrenceIds?.get(period.periodKey);
            return id ? [id] : [];
        });
        const reserved = preferredIds.length ? await tx.controlPlanningOccurrence.findMany({
            where: { id: { in: preferredIds } }, select: { id: true },
        }) as { id: string }[] : [];
        const usedIds = new Set(reserved.map(occurrence => occurrence.id));
        const rows: any[] = [];
        for (const p of periods) {
            const preferredId = occurrenceIds?.get(p.periodKey);
            const occurrence = await tx.controlPlanningOccurrence.upsert({
                where: { scopeId_periodKey: { scopeId: scope.id, periodKey: p.periodKey } },
                create: { scopeId: scope.id, periodKey: p.periodKey, id: preferredId && !usedIds.has(preferredId) ? preferredId : undefined },
                update: {},
                select: { id: true, test: { select: { id: true } } },
            });
            if (occurrence.test) continue;
            const assignment = monthAssignment(scope, p.targetDate.getMonth() + 1);
            const identity = await nextTestIdentity(tx, control.id, control.controlId, scope.year);
            rows.push({
                ...identity, planningOccurrenceId: occurrence.id, controlId: control.id, scopeId: scope.id, year: scope.year,
                periodKey: p.periodKey, periodLabel: p.periodLabel, periodStart: p.start, periodEnd: p.end,
                plannedDate: p.targetDate, isAutoGenerated: true, status: 'BEKLIYOR' as const,
                ...assignment,
                directorateId: control.directorateId,
            });
        }
        if (!rows.length) return 0;
        const result = await tx.controlTest.createMany({ data: rows, skipDuplicates: true });
        return result.count;
    }

    /** Kapsama yazılacak planlama verisi: verilen yıla özel değerler + kontrol snapshot'ı (verilmediyse güncel kontrolden). */
    private async scopePlanningData(tx: any, controlId: string, given?: Record<string, unknown>): Promise<Record<string, unknown>> {
        const out: Record<string, unknown> = { ...(given ?? {}) };
        if (out.attributesSnapshot === undefined && tx.control?.findUnique) {
            const c = await tx.control.findUnique({ where: { id: controlId }, include: SNAPSHOT_CONTROL_INCLUDE });
            if (c) out.attributesSnapshot = controlSnapshot(c);
        }
        return out;
    }

    private async applyPlanningCalendar(tx: any, scope: { id: string; year: number }, controlId: string, periods: ScopePeriod[]): Promise<ScopePeriod[]> {
        void controlId;
        const scopeRow = tx.controlYearScope?.findUnique ? await tx.controlYearScope.findUnique({ where: { id: scope.id }, select: { plannedStartDate: true, plannedEndDate: true } }) : null;
        let out = filterPeriodsByValidity(periods, scopeRow?.plannedStartDate ?? null, scopeRow?.plannedEndDate ?? null);
        if (tx.holiday?.findMany && out.length) {
            const hol = await tx.holiday.findMany({
                where: { halfDay: false, date: { gte: new Date(Date.UTC(scope.year - 1, 11, 1)), lte: new Date(Date.UTC(scope.year + 1, 0, 31)) } },
                select: { date: true },
            });
            if (hol.length) {
                const set = new Set<string>(hol.map((h: { date: Date }) => h.date.toISOString().slice(0, 10)));
                out = out.map(p => ({ ...p, targetDate: shiftToWorkDay(p.targetDate, set) }));
            }
        }
        return out;
    }

    /**
     * Gerçek eşzamanlı isteklerde testNo sıra numarası hesabı iki transaction
     * arasında aynı "son değeri" görebilir (her ikisi de henüz commit etmemişken) —
     * bu durumda testNo @unique kısıtı P2002 fırlatır ve TÜM transaction (kapsam +
     * task) temiz şekilde rollback olur (yarım kayıt kalmaz). Burada kısa bir
     * retry ile isteğin kullanıcıya hatasız dönmesi sağlanır; (scopeId,periodKey)
     * kısıtı zaten mükerrer TASK oluşumuna karşı asıl güvence.
     */
    private async withUniqueRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
        for (let i = 0; i < attempts; i++) {
            try {
                return await fn();
            } catch (e: any) {
                if (e?.code === 'P2002' && i < attempts - 1) continue;
                throw e;
            }
        }
        throw new Error('unreachable');
    }

    /**
     * Bir mutasyon adımını ya VERİLEN dış transaction içinde (Yıllık Plan'ın
     * çoklu-kontrol "Planı Uygula" akışı gibi — birden fazla addScope/
     * removeScope/changePeriodicity çağrısını TEK atomik birime toplamak için)
     * ya da hiç verilmemişse kendi transaction'ını açarak çalıştırır. Dış tx
     * verildiğinde retry uygulanmaz — bütünün retry/rollback sorumluluğu
     * çağırana (dış transaction sahibine) aittir.
     */
    private async runInTx<T>(tx: any | undefined, fn: (tx: any) => Promise<T>): Promise<T> {
        if (tx) return fn(tx);
        return this.withUniqueRetry(() => this.prisma.$transaction(fn));
    }

    /** Public — annual-plan.service.ts'in previewApply'ı da AYNI geçmiş-dönem
     * filtresini kullanmalı, aksi halde önizleme (addScope'un asıl üreteceğinden
     * fazla) yanlış task sayısı gösterir (madde 8/16: önizleme gerçek farkı yansıtmalı). */
    computePeriodsForScope(
        frequency: string, year: number, selectedMonths: string[], controlDate: Date | null,
        includePastPeriods: boolean, referenceMonth?: number | null,
    ): ScopePeriod[] {
        let periods = computeScopePeriods(frequency as any, year, { selectedMonths, controlDate, referenceMonth });
        const currentYear = new Date().getFullYear();
        if (year <= currentYear && !includePastPeriods) {
            const now = new Date();
            periods = periods.filter(p => p.end >= now);
        }
        return periods;
    }

    /**
     * Kontrolcü atama doğrulaması — transaction İÇİNDE çalışır (stale/pasif kullanıcı okuma
     * riski yok). Ortak uygunluk kuralı: common/services/controller-eligibility.ts (aktiflik +
     * işlem izni + kayıt kapsamı). Aynı kişi iki alana atanamaz. `controlIds` verilirse kapsam
     * her kontrolün direktörlüğüne göre doğrulanır.
     */
    /** Public — annual-plan.service.ts taslak satırı kaydederken de aynı doğrulamayı kullanır. */
    async validateAssignment(tx: any, assigneeId?: string | null, secondControllerId?: string | null, controlIds: string[] = []) {
        if (assigneeId && secondControllerId && assigneeId === secondControllerId) {
            throw new BadRequestException('Aynı kişi hem atanan kontrolcü hem ikinci kontrolcü olamaz.');
        }
        // Kapsam koşulu yalnız kayıt kapsamı uygulaması açıkken anlamlıdır (kapalıyken herkes
        // kurum geneli) — kontrol direktörlükleri yalnız o durumda okunur.
        const scopeOn = (this.accessScope?.isEnforced() ?? false) && controlIds.length > 0;
        const controls: { directorateId: string | null }[] = scopeOn
            ? await tx.control.findMany({ where: { id: { in: controlIds } }, select: { directorateId: true } })
            : [];
        const directorates = [...new Set(controls.map(c => c.directorateId))];
        const enforced = scopeOn && directorates.length > 0;
        for (const [label, role, id] of [['Atanan Kontrolcü', 'assignee', assigneeId], ['İkinci Kontrolcü', 'secondController', secondControllerId]] as const) {
            if (!id) continue;
            const user = await tx.user.findUnique({
                where: { id },
                select: { isActive: true, role: { select: { permissions: true } }, directorateMemberships: { select: { directorateId: true } } },
            });
            if (!user) throw new BadRequestException(`Geçersiz kullanıcı (${label})`);
            const candidate = {
                isActive: user.isActive,
                permissions: user.role?.permissions,
                directorateIds: (user.directorateMemberships ?? []).map((m: { directorateId: string }) => m.directorateId),
            };
            for (const dir of directorates.length ? directorates : [undefined]) {
                const reason = controllerIneligibility(candidate, role, dir, enforced);
                if (reason === 'kullanıcı pasif') throw new BadRequestException(`Pasif kullanıcı yeni atama alamaz (${label})`);
                if (reason) throw new BadRequestException(`Seçilen kullanıcı ${label.toLowerCase()} olamaz: ${reason}.`);
            }
        }
    }

    // ─── Kapsama alma (tek/çoklu yıl) — kapsam + task üretimi tek transaction ─
    // `externalTx` verilirse (Yıllık Plan apply akışı) kendi transaction'ını
    // AÇMAZ, verilen tx'i kullanır — böylece birden fazla kontrolün kapsam
    // değişikliği tek atomik birimde toplanabilir.
    async addScope(controlId: string, dto: AddScopeDto & { occurrenceIds?: ReadonlyMap<string, string>; plannedControlDate?: Date | null }, userId: string, externalTx?: any) {
        const db: any = externalTx ?? this.prisma;
        const control = await db.control.findUnique({ where: { id: controlId } });
        if (!control) throw new NotFoundException(`Kontrol ${controlId} bulunamadı`);
        if (control.status !== 'ACTIVE') {
            throw new BadRequestException('Pasif kontrol yeni bir yıl kapsamına alınamaz. Önce kontrolü aktifleştirin.');
        }

        if (dto.assigneeId !== undefined || dto.secondControllerId !== undefined) {
            await this.validateAssignment(db, dto.assigneeId || null, dto.secondControllerId || null, [controlId]);
        }

        const results: any[] = [];

        for (const year of dto.years) {
            const annual = await db.controlInventoryYear?.findUnique({ where: { controlId_year: { controlId, year } } });
            const definition = annual?.definition ?? {};
            const yearControl = { ...control, ...definition };
            const frequency = dto.frequency || yearControl.frequency;
            const referenceMonth = dto.referenceMonth ?? null;
            // Periyodik sıklıklar (QUARTERLY/SEMI_ANNUAL/ANNUAL) için referenceMonth
            // varsa selectedMonths İSTEMCİDEN GÜVENİLMEZ — backend kendi hesaplar
            // (madde 21: istemciden gelen keyfi ay listesine güvenme).
            // Periyodik + referans ayı yoksa sabit test takvimi (scopeMonthsFor).
            const selectedMonths = scopeMonthsFor(frequency, referenceMonth, dto.selectedMonths ?? yearControl.selectedMonths);
            const controlDate = dto.plannedControlDate !== undefined ? dto.plannedControlDate
                : dto.controlDate ? new Date(dto.controlDate) : yearControl.controlDate ? new Date(yearControl.controlDate) : null;
            const includePastPeriods = dto.includePastPeriods ?? false;
            const periods = this.computePeriodsForScope(frequency, year, selectedMonths, controlDate, includePastPeriods, referenceMonth);

            if (dto.dryRun) {
                const existingScope = await db.controlYearScope.findUnique({ where: { controlId_year: { controlId, year } } });
                let existingKeys = new Set<string>();
                if (existingScope) {
                    const existingTasks = await db.controlTest.findMany({ where: { scopeId: existingScope.id }, select: { periodKey: true } });
                    existingKeys = new Set(existingTasks.map((t: { periodKey: string | null }) => t.periodKey as string));
                }
                const newPeriods = periods.filter(p => !existingKeys.has(p.periodKey));
                results.push({
                    year,
                    alreadyInScope: !!existingScope && existingScope.status === 'ACTIVE',
                    periods: periods.map(p => ({ periodKey: p.periodKey, periodLabel: p.periodLabel, targetDate: p.targetDate })),
                    newTaskCount: newPeriods.length,
                    totalPeriodCount: periods.length,
                });
                continue;
            }

            const outcome = await this.runInTx(externalTx, async (tx) => {
                let scope = await tx.controlYearScope.findUnique({ where: { controlId_year: { controlId, year } } });
                let action: string;
                let oldValue: any = null;

                const assigneeId = dto.assigneeId !== undefined ? (dto.assigneeId || null) : undefined;
                const secondControllerId = dto.secondControllerId !== undefined ? (dto.secondControllerId || null) : undefined;

                // BTİK planlama (2026-12): yıla özel planlama değerleri (Yıllık Plan uygulamasından) ve
                // kontrolün sınıflandırma snapshot'ı — görev üretiminden ÖNCE yazılır (geçerlilik filtresi bunları okur).
                const planning = await this.scopePlanningData(tx, controlId, {
                    ...(annual ? { attributesSnapshot: definition } : {}),
                    ...(dto as any).planning,
                });
                if (tx.controlInventoryYear && !annual) {
                    const source = await tx.control.findUniqueOrThrow({ where: { id: controlId }, include: SNAPSHOT_CONTROL_INCLUDE });
                    await tx.controlInventoryYear.createMany({
                        data: [{ controlId, year, definition: inventoryDefinition(source) as Prisma.InputJsonObject }],
                        skipDuplicates: true,
                    });
                }
                if (!scope) {
                    // Dönem Kontrolü kodu + kontrol tanımı snapshot'ı — yalnızca YENİ
                    // dönem kaydı oluşturulurken donar (madde 11/17). Reaktivasyonda
                    // AYNI kayıt/kod kullanılmaya devam eder, yeniden hesaplanmaz.
                    scope = await tx.controlYearScope.create({
                        data: {
                            controlId, year, frequency, referenceMonth, selectedMonths, controlDate, addedById: userId,
                            assigneeId: assigneeId ?? null, secondControllerId: secondControllerId ?? null,
                            code: computePeriodCode(control.controlId, year),
                            controlVersion: yearControl.version,
                            snapshotName: yearControl.name, snapshotDescription: yearControl.description,
                            snapshotTestSteps: yearControl.testSteps, snapshotMehaz: yearControl.mehaz,
                            ...planning,
                        },
                    });
                    action = 'SCOPE_ADD';
                } else if (scope.status === 'REMOVED') {
                    oldValue = scope;
                    scope = await tx.controlYearScope.update({
                        where: { id: scope.id },
                        data: {
                            status: 'ACTIVE', addedById: userId, addedAt: new Date(), removedById: null, removedAt: null, removalReason: null,
                            ...planning,
                            ...(assigneeId !== undefined ? { assigneeId } : {}),
                            ...(secondControllerId !== undefined ? { secondControllerId } : {}),
                        },
                    });
                    action = 'SCOPE_REACTIVATE';
                } else {
                    action = 'SCOPE_ADD_NOOP';
                }

                await tx.auditLog.create({
                    data: { userId, action, entityType: 'ControlYearScope', entityId: scope.id, oldValue, newValue: { ...scope, includePastPeriods } },
                });

                const created = await this.generateTasksForPeriods(tx, scope, yearControl, periods, dto.occurrenceIds);
                return { scope, created, action };
            });

            results.push({ year, scopeId: outcome.scope.id, action: outcome.action, tasksCreated: outcome.created });
        }

        return { results };
    }

    async reactivateScope(controlId: string, year: number, userId: string, externalTx?: any) {
        return this.addScope(controlId, { years: [year] }, userId, externalTx);
    }

    // ─── Toplu kapsama alma ────────────────────────────────────────────────────
    async bulkAddScope(dto: BulkAddScopeDto, userId: string) {
        const perControlDto: AddScopeDto = {
            years: [dto.year], frequency: dto.frequency, selectedMonths: dto.selectedMonths,
            includePastPeriods: dto.includePastPeriods, dryRun: dto.dryRun,
        };
        const results: any[] = [];
        for (const controlId of dto.controlIds) {
            try {
                const r = await this.addScope(controlId, perControlDto, userId);
                results.push({ controlId, ...r.results[0] });
            } catch (e: any) {
                results.push({ controlId, error: e?.message || 'Bilinmeyen hata' });
            }
        }
        return { results };
    }

    // ─── Önceki yıldan kopyalama (yalnızca kapsam/planlama, sonuç/kanıt yok) ──
    async copyScope(dto: CopyScopeDto, userId: string) {
        const where: any = { year: dto.fromYear, status: 'ACTIVE' };
        if (dto.controlIds?.length) where.controlId = { in: dto.controlIds };
        const sourceScopes = await this.prisma.controlYearScope.findMany({ where, include: { control: true } });

        if (dto.dryRun) {
            const targets = await this.prisma.controlYearScope.findMany({
                where: { year: dto.toYear, controlId: { in: sourceScopes.map(s => s.controlId) } },
                select: { controlId: true },
            });
            const existing = new Set(targets.map(t => t.controlId));
            return {
                total: sourceScopes.length,
                toCopy: sourceScopes.filter(s => !existing.has(s.controlId)).length,
                alreadyExists: sourceScopes.filter(s => existing.has(s.controlId)).length,
            };
        }

        let copied = 0, skipped = 0;
        for (const src of sourceScopes) {
            if (src.control.status !== 'ACTIVE') { skipped++; continue; }
            const existing = await this.prisma.controlYearScope.findUnique({ where: { controlId_year: { controlId: src.controlId, year: dto.toYear } } });
            if (existing) { skipped++; continue; }

            // Referans ay da kopyalandığı için dönemler onunla hesaplanır; aylar tek kaynaktan.
            const copiedMonths = scopeMonthsFor(src.frequency, src.referenceMonth, src.selectedMonths);
            const periods = this.computePeriodsForScope(src.frequency, dto.toYear, copiedMonths, src.controlDate, false, src.referenceMonth);

            await this.prisma.$transaction(async (tx) => {
                const scope = await tx.controlYearScope.create({
                    data: {
                        controlId: src.controlId, year: dto.toYear, frequency: src.frequency,
                        referenceMonth: src.referenceMonth, selectedMonths: copiedMonths, controlDate: src.controlDate,
                        addedById: userId, copiedFromYear: dto.fromYear,
                        code: computePeriodCode(src.control.controlId, dto.toYear),
                        controlVersion: src.control.version,
                        snapshotName: src.control.name, snapshotDescription: src.control.description,
                        snapshotTestSteps: src.control.testSteps, snapshotMehaz: src.control.mehaz,
                    },
                });
                await tx.auditLog.create({
                    data: { userId, action: 'SCOPE_COPY', entityType: 'ControlYearScope', entityId: scope.id, newValue: { ...scope, copiedFromScopeId: src.id } },
                });
                await this.generateTasksForPeriods(tx, scope, src.control, periods);
            });
            copied++;
        }

        return { total: sourceScopes.length, copied, skipped };
    }

    /** `removeScope`'un ön-kontrolü — devam eden (DEVAM_EDIYOR) tasklar için
     * karar verilmemişse listeler. Yıllık Plan apply akışı, kapsamdan çıkarma
     * gerektiren HER kontrol için gerçek kaldırmadan ÖNCE bunu çağırıp tüm
     * planı tek seferde, atomik biçimde bloke/serbest bırakır. */
    async getOngoingTasksRequiringDecision(scopeId: string, decisions: { taskId: string; action: string }[] = [], db: any = this.prisma) {
        const ongoing = await db.controlTest.findMany({
            where: { scopeId, status: 'DEVAM_EDIYOR' },
            select: { id: true, testNo: true, periodLabel: true, assigneeId: true, plannedDate: true },
        });
        const decidedIds = new Set(decisions.map(d => d.taskId));
        return ongoing.filter((t: { id: string }) => !decidedIds.has(t.id));
    }

    /**
     * Dönem kontrolü silme TALEBİ: kayıt silinmez, yönetici onayına gider (onay/ret:
     * DeletionRequestsService). Onaya kadar kapsam ve testler mevcut haliyle kalır.
     */
    async requestScopeDeletionFor(controlId: string, year: number, reason: string, userId: string) {
        const scope = await this.prisma.controlYearScope.findUnique({ where: { controlId_year: { controlId, year } }, select: { id: true } });
        if (!scope) throw new NotFoundException('Bu kontrol için belirtilen yılda kapsam kaydı bulunamadı');
        return this.requestScopeDeletion(scope.id, reason, userId);
    }

    async requestScopeDeletion(scopeId: string, reason: string, userId: string) {
        if (!reason?.trim()) throw new BadRequestException('Silme gerekçesi zorunludur.');
        return this.prisma.$transaction(async (tx) => {
            const res = await tx.controlYearScope.updateMany({
                where: { id: scopeId, status: 'ACTIVE', deletionRequestedAt: null },
                data: { deletionRequestedById: userId, deletionRequestedAt: new Date(), deletionReason: reason.trim(), deletionRejectionReason: null, deletionDecidedById: null, deletionDecidedAt: null },
            });
            if (res.count !== 1) throw new ConflictException('Bu dönem kontrolü için zaten bekleyen bir silme talebi var veya kapsam aktif değil.');
            await tx.auditLog.create({ data: { userId, action: 'DELETE_REQUEST', entityType: 'ControlYearScope', entityId: scopeId, newValue: { reason: reason.trim() } } });
            return { requested: true, message: 'Silme talebi yönetici onayına gönderildi; onaylanana kadar dönem kontrolü mevcut haliyle kalır.' };
        });
    }

    // ─── Kapsamdan çıkarma (gerekçe zorunlu, devam eden tasklar için karar) ───
    async removeScope(controlId: string, year: number, dto: RemoveScopeDto, userId: string, externalTx?: any) {
        const db: any = externalTx ?? this.prisma;
        const scope = await db.controlYearScope.findUnique({ where: { controlId_year: { controlId, year } } });
        if (!scope) throw new NotFoundException('Bu kontrol için belirtilen yılda kapsam kaydı bulunamadı');
        if (scope.status === 'REMOVED') throw new BadRequestException('Bu kapsam zaten kaldırılmış');

        const missingDecisions = await this.getOngoingTasksRequiringDecision(scope.id, dto.decisions || [], db);
        if (missingDecisions.length > 0) {
            return {
                requiresDecision: true,
                ongoingTasks: missingDecisions,
                message: 'Devam eden tasklar için devam/iptal kararı verilmeden kapsam kaldırılamaz.',
            };
        }

        const updated = await this.runInTx(externalTx, async (tx) => {
            const oldValue = scope;
            const newScope = await tx.controlYearScope.update({
                where: { id: scope.id },
                data: { status: 'REMOVED', removedById: userId, removedAt: new Date(), removalReason: dto.reason },
            });

            await tx.controlTest.updateMany({
                where: { scopeId: scope.id, status: 'BEKLIYOR' },
                data: { status: 'KAPSAM_DISI', outOfScopeAt: new Date(), outOfScopeById: userId, outOfScopeReason: dto.reason },
            });

            const toCancel = (dto.decisions || []).filter(d => d.action === 'CANCEL').map(d => d.taskId);
            if (toCancel.length > 0) {
                await tx.controlTest.updateMany({
                    where: { id: { in: toCancel }, scopeId: scope.id, status: 'DEVAM_EDIYOR' },
                    data: { status: 'KAPSAM_DISI', outOfScopeAt: new Date(), outOfScopeById: userId, outOfScopeReason: dto.reason },
                });
            }

            await tx.auditLog.create({
                data: {
                    userId, action: 'SCOPE_REMOVE', entityType: 'ControlYearScope', entityId: scope.id,
                    oldValue, newValue: { ...newScope, decisions: JSON.parse(JSON.stringify(dto.decisions || [])) },
                },
            });

            return newScope;
        });

        return { requiresDecision: false, scope: updated };
    }

    async updateWaitingMonthAssignments(
        tx: Prisma.TransactionClient,
        scope: { id: string; assigneeId: string | null; secondControllerId: string | null; monthAssignments?: unknown },
        monthAssignments: MonthAssignment[],
    ) {
        const tasks = await tx.controlTest.findMany({
            where: { scopeId: scope.id, status: 'BEKLIYOR', isAutoGenerated: true, deletedAt: null },
            select: { id: true, plannedDate: true, assigneeId: true, secondControllerId: true },
        });
        for (const task of tasks) {
            const month = task.plannedDate.getMonth() + 1;
            const before = monthAssignment(scope, month);
            if (task.assigneeId !== before.assigneeId || task.secondControllerId !== before.secondControllerId) continue;
            const after = monthAssignment({ ...scope, monthAssignments }, month);
            if (after.assigneeId === before.assigneeId && after.secondControllerId === before.secondControllerId) continue;
            await tx.controlTest.updateMany({
                where: { id: task.id, status: 'BEKLIYOR', deletedAt: null, ...before },
                data: after,
            });
        }
    }

    /** Aynı periyot penceresinde bekleyen test taşındığında kimliği korunur. */
    scheduleChanges(
        scope: { frequency: ControlFrequency; selectedMonths: string[]; controlDate: Date | null; referenceMonth?: number | null; plannedStartDate?: Date | null; plannedEndDate?: Date | null },
        frequency: ControlFrequency,
        year: number,
        selectedMonths: string[],
        referenceMonth: number | null,
        tasks: Pick<ControlTest, 'id' | 'status' | 'periodKey' | 'periodStart' | 'isAutoGenerated' | 'deletedAt'>[],
        includePastPeriods = false,
        planning: { plannedStartDate?: Date | null; plannedEndDate?: Date | null; controlDate?: Date | null } = scope,
    ) {
        const controlDate = planning.controlDate === undefined ? scope.controlDate : planning.controlDate;
        const allNext = computeScopePeriods(frequency, year, { selectedMonths, controlDate, referenceMonth });
        const next = filterPeriodsByValidity(allNext, planning.plannedStartDate, planning.plannedEndDate);
        const old = computeScopePeriods(scope.frequency, year, scope);
        const nextKeys = new Set(next.map(period => period.periodKey));
        const existingKeys = new Set(tasks.map(task => task.periodKey));
        const moved = new Map<string, ScopePeriod>();
        const creatable = filterPeriodsByValidity(this.computePeriodsForScope(frequency, year, selectedMonths, controlDate, includePastPeriods, referenceMonth), planning.plannedStartDate, planning.plannedEndDate);
        const creatableByKey = new Map(creatable.map(period => [period.periodKey, period]));
        const retainedWeeklyIds = new Set<string>();
        for (const task of tasks) {
            // Haftalık eski testler ait oldukları ayın operasyonel kaydını karşılar.
            if (frequency === 'WEEKLY' && scope.frequency === 'WEEKLY' && /^W\d{2}$/.test(task.periodKey ?? '')) {
                const key = task.periodStart && `M${String(task.periodStart.getMonth() + 1).padStart(2, '0')}`;
                if (key && nextKeys.has(key)) { retainedWeeklyIds.add(task.id); existingKeys.add(key); }
            }
            if (frequency !== scope.frequency || !task.isAutoGenerated || task.deletedAt || task.status !== 'BEKLIYOR') continue;
            const index = old.findIndex(period => period.periodKey === task.periodKey);
            const unfiltered = allNext[index];
            const target = unfiltered && creatableByKey.get(unfiltered.periodKey);
            const dateChanged = target?.periodKey === task.periodKey && target && old[index]?.targetDate.getTime() !== target.targetDate.getTime();
            if (target && (dateChanged || (!nextKeys.has(task.periodKey!) && !existingKeys.has(target.periodKey)))) {
                moved.set(task.id, target);
                existingKeys.add(target.periodKey);
            }
        }
        const outOfSchedule = (task: (typeof tasks)[number]) =>
            task.periodKey && !nextKeys.has(task.periodKey) && !moved.has(task.id) && !retainedWeeklyIds.has(task.id);
        return {
            moved,
            toCreate: creatable.filter(period => !existingKeys.has(period.periodKey)),
            toCancel: tasks.filter(task => task.status === 'BEKLIYOR' && !task.deletedAt && outOfSchedule(task)),
            protectedTasks: tasks.filter(task => task.status !== 'BEKLIYOR' && outOfSchedule(task)),
        };
    }

    // ─── Periyodiklik/takvim/atama değişikliği (yalnızca BEKLIYOR tasklar
    // serbestçe etkilenir; devam eden/tamamlanmış tasklar korunur veya açık
    // karar ister) — assignment-only değişiklik de bu metottan geçer (madde 6).
    async changePeriodicity(controlId: string, year: number, dto: ChangePeriodicityDto & { monthAssignments?: MonthAssignment[]; occurrenceIds?: ReadonlyMap<string, string>; includePastPeriods?: boolean; plannedControlDate?: Date | null }, userId: string, externalTx?: any) {
        const db: any = externalTx ?? this.prisma;
        const scope = await db.controlYearScope.findUnique({ where: { controlId_year: { controlId, year } }, include: { control: true } });
        if (!scope) throw new NotFoundException('Bu kontrol için belirtilen yılda kapsam kaydı bulunamadı');
        if (scope.status !== 'ACTIVE') throw new BadRequestException('Yalnızca aktif kapsamların periyodikliği değiştirilebilir');

        const newFrequency = dto.frequency || scope.frequency;
        const newReferenceMonth = dto.referenceMonth !== undefined ? dto.referenceMonth : scope.referenceMonth;
        const newSelectedMonths = scopeMonthsFor(newFrequency, newReferenceMonth, dto.selectedMonths ?? scope.selectedMonths);
        const newAssigneeId = dto.assigneeId !== undefined ? (dto.assigneeId || null) : scope.assigneeId;
        const newSecondControllerId = dto.secondControllerId !== undefined ? (dto.secondControllerId || null) : scope.secondControllerId;
        const assignmentChanged = newAssigneeId !== scope.assigneeId || newSecondControllerId !== scope.secondControllerId;

        const existingTasks: any[] = await db.controlTest.findMany({ where: { scopeId: scope.id } });
        const { moved, toCancel, toCreate, protectedTasks } = this.scheduleChanges(
            scope, newFrequency, year, newSelectedMonths, newReferenceMonth, existingTasks, dto.includePastPeriods,
            { ...scope, controlDate: dto.plannedControlDate === undefined ? scope.controlDate : dto.plannedControlDate },
        );

        // Atama değişikliği: yalnızca isAutoGenerated task'lar etkilenir (manuel
        // override'lar korunur). BEKLIYOR → serbestçe güncellenir. DEVAM_EDIYOR/
        // TAMAMLANDI/GERI_GONDERILDI → açık karar gerekir (removeScope'un
        // getOngoingTasksRequiringDecision deseniyle aynı UX). ONAYLANDI/IPTAL/
        // KAPSAM_DISI → asla dokunulmaz.
        const liveAutoTasks = existingTasks.filter((t: any) => t.isAutoGenerated);
        const cancellingTaskIds = new Set(toCancel.map((t: any) => t.id));
        const assignmentFreelyUpdatable = assignmentChanged
            ? liveAutoTasks.filter((t: any) => LIVE_TASK_STATUSES_FREE.includes(t.status) && !cancellingTaskIds.has(t.id))
            : [];
        const assignmentNeedsDecision = assignmentChanged
            ? liveAutoTasks.filter((t: any) =>
                LIVE_TASK_STATUSES_DECISION.includes(t.status) &&
                (t.assigneeId !== newAssigneeId || t.secondControllerId !== newSecondControllerId))
            : [];
        const decidedIds = new Set((dto.assignmentDecisions || []).filter(d => d.action === 'REASSIGN').map(d => d.taskId));
        const undecidedAssignmentTasks = assignmentNeedsDecision.filter((t: any) => {
            const decision = (dto.assignmentDecisions || []).find(d => d.taskId === t.id);
            return !decision; // ne REASSIGN ne KEEP verilmiş — karar bekliyor
        });

        if (dto.dryRun) {
            return {
                currentFrequency: scope.frequency, newFrequency,
                toCancelCount: toCancel.length, toCreateCount: toCreate.length,
                protectedCount: protectedTasks.length,
                assignmentChanged,
                assignmentFreelyUpdatableCount: assignmentFreelyUpdatable.length,
                assignmentNeedsDecisionCount: assignmentNeedsDecision.length,
            };
        }

        if (assignmentChanged) {
            await this.validateAssignment(db, newAssigneeId, newSecondControllerId, [scope.controlId]);
            if (undecidedAssignmentTasks.length > 0) {
                return {
                    requiresAssignmentDecision: true,
                    tasks: undecidedAssignmentTasks.map((t: any) => ({
                        id: t.id, testNo: t.testNo, periodLabel: t.periodLabel, status: t.status,
                        currentAssigneeId: t.assigneeId, currentSecondControllerId: t.secondControllerId,
                    })),
                    message: 'Devam eden/onay bekleyen tasklar için atama değişikliği kararı verilmeden uygulanamaz.',
                };
            }
        }

        const result = await this.runInTx(externalTx, async (tx) => {
            const oldValue = {
                frequency: scope.frequency, selectedMonths: scope.selectedMonths, referenceMonth: scope.referenceMonth,
                assigneeId: scope.assigneeId, secondControllerId: scope.secondControllerId,
            };
            const updatedScope = await tx.controlYearScope.update({
                where: { id: scope.id },
                data: {
                    frequency: newFrequency, selectedMonths: newSelectedMonths, referenceMonth: newReferenceMonth,
                    ...(dto.plannedControlDate !== undefined && { controlDate: dto.plannedControlDate }),
                    assigneeId: newAssigneeId, secondControllerId: newSecondControllerId,
                    ...(dto.monthAssignments !== undefined && { monthAssignments: dto.monthAssignments }),
                },
            });

            const movedPeriods = await this.applyPlanningCalendar(tx, updatedScope, controlId, [...moved.values()]);
            const movedByKey = new Map(movedPeriods.map(period => [period.periodKey, period]));
            for (const [id, target] of moved) {
                const period = movedByKey.get(target.periodKey);
                if (!period) continue;
                const update = await tx.controlTest.updateMany({
                    where: { id, scopeId: scope.id, status: 'BEKLIYOR', deletedAt: null },
                    data: {
                        periodKey: period.periodKey, periodLabel: period.periodLabel, periodStart: period.start,
                        periodEnd: period.end, plannedDate: period.targetDate,
                    },
                });
                if (update.count !== 1) throw new ConflictException('Test durumu değişti. Planı yeniden önizleyin.');
                await tx.controlPlanningOccurrence.updateMany({
                    where: { scopeId: scope.id, test: { id } }, data: { periodKey: period.periodKey },
                });
            }

            if (toCancel.length > 0) {
                const cancelled = await tx.controlTest.updateMany({
                    where: { id: { in: toCancel.map(task => task.id) }, status: { in: ['BEKLIYOR'] }, deletedAt: null },
                    data: {
                        status: 'KAPSAM_DISI', outOfScopeAt: new Date(), outOfScopeById: userId,
                        outOfScopeReason: `Periyodiklik değişikliği: ${dto.reason}`,
                    },
                });
                if (cancelled.count !== toCancel.length) throw new ConflictException('Test durumu değişti. Planı yeniden önizleyin.');
            }

            if (assignmentChanged) {
                const explicit = assignmentNeedsDecision.filter(task => decidedIds.has(task.id));
                const target = { assigneeId: newAssigneeId, secondControllerId: newSecondControllerId,
                    monthAssignments: dto.monthAssignments ?? scope.monthAssignments };
                for (const task of [...assignmentFreelyUpdatable, ...explicit]) {
                    const date = moved.get(task.id)?.targetDate ?? task.plannedDate;
                    const assignment = date ? monthAssignment(target, date.getMonth() + 1) :
                        { assigneeId: newAssigneeId, secondControllerId: newSecondControllerId };
                    const updated = await tx.controlTest.updateMany({
                        where: { id: { in: [task.id] }, scopeId: scope.id, isAutoGenerated: true, status: { in: [task.status] } },
                        data: assignment,
                    });
                    if (updated.count !== 1) throw new ConflictException('Görev durumu değişti. Atama önizlemesini yeniden açın.');
                }
                await tx.auditLog.create({
                    data: {
                        userId, action: 'SCOPE_ASSIGNMENT_CHANGE', entityType: 'ControlYearScope', entityId: scope.id,
                        oldValue: { assigneeId: scope.assigneeId, secondControllerId: scope.secondControllerId },
                        newValue: { assigneeId: newAssigneeId, secondControllerId: newSecondControllerId, reason: dto.reason },
                    },
                });
            }

            await tx.auditLog.create({
                data: {
                    userId, action: 'SCOPE_PERIODICITY_CHANGE', entityType: 'ControlYearScope', entityId: scope.id,
                    oldValue, newValue: { frequency: newFrequency, selectedMonths: newSelectedMonths, referenceMonth: newReferenceMonth, reason: dto.reason },
                },
            });

            if (dto.monthAssignments !== undefined) {
                await this.updateWaitingMonthAssignments(tx, {
                    ...scope, assigneeId: newAssigneeId, secondControllerId: newSecondControllerId,
                }, dto.monthAssignments);
            }
            const created = await this.generateTasksForPeriods(tx, updatedScope, scope.control, toCreate, dto.occurrenceIds);
            return { scope: updatedScope, cancelled: toCancel.length, created, requiresAssignmentDecision: false };
        });

        return result;
    }

    // ─── Yeni kontrol sürümünü bu döneme uygula (madde 17) ────────────────────
    // Ana kontrolün tanımı/test adımları/mehaz'ı değiştiğinde (Control.version
    // artışı), bu dönemin snapshot'ını GÜNCEL sürüme çeker. Ayrı, yetkili,
    // önizlemeli bir revizyon işlemi — otomatik/sessiz değil. Devam eden testler
    // varsa açık onay (dto.confirmOngoing) gerekir; tamamlanmış/onaylanmış
    // testlerin kendi kayıtlı içeriği (resultText/evidenceSummary/vb.) zaten
    // hiç dokunulmaz — yalnızca scope'un GÖSTERİM amaçlı snapshot'ı değişir.
    async applyNewVersion(
        controlId: string, year: number, userId: string,
        dto: { confirmOngoing?: boolean; dryRun?: boolean } = {}, externalTx?: any,
    ) {
        const db: any = externalTx ?? this.prisma;
        const scope = await db.controlYearScope.findUnique({ where: { controlId_year: { controlId, year } }, include: { control: true } });
        if (!scope) throw new NotFoundException('Bu kontrol için belirtilen yılda dönem kaydı bulunamadı');
        if (scope.status !== 'ACTIVE') throw new BadRequestException('Yalnızca aktif dönem kontrollerinde sürüm güncellenebilir');
        if (scope.control.version <= (scope.controlVersion ?? 1)) {
            throw new BadRequestException('Bu dönem zaten kaynak kontrolün güncel sürümünü kullanıyor.');
        }

        const liveTasks = await db.controlTest.findMany({ where: { scopeId: scope.id, isAutoGenerated: true } });
        const ongoingTasks = liveTasks.filter((t: any) => LIVE_TASK_STATUSES_DECISION.includes(t.status));

        if (dto.dryRun) {
            return {
                fromVersion: scope.controlVersion ?? 1, toVersion: scope.control.version,
                ongoingTaskCount: ongoingTasks.length,
                notStartedTaskCount: liveTasks.filter((t: any) => t.status === 'BEKLIYOR').length,
            };
        }

        if (ongoingTasks.length > 0 && !dto.confirmOngoing) {
            return {
                requiresDecision: true,
                ongoingTasks: ongoingTasks.map((t: any) => ({ id: t.id, testNo: t.testNo, periodLabel: t.periodLabel, status: t.status })),
                message: 'Devam eden testler varken yeni sürüm uygulamak için açık onay gerekir.',
            };
        }

        const updated = await this.runInTx(externalTx, async (tx) => {
            const oldValue = {
                controlVersion: scope.controlVersion, snapshotName: scope.snapshotName,
                snapshotDescription: scope.snapshotDescription, snapshotTestSteps: scope.snapshotTestSteps, snapshotMehaz: scope.snapshotMehaz,
                attributesSnapshot: (scope as any).attributesSnapshot ?? null,
            };
            // Yeni sürüm açıkça uygulanınca planlama snapshot'ı da (sınıflandırma, süreler, ilişkiler) yenilenir.
            const planning = await this.scopePlanningData(tx, scope.controlId, undefined);
            const newScope = await tx.controlYearScope.update({
                where: { id: scope.id },
                data: {
                    controlVersion: scope.control.version,
                    snapshotName: scope.control.name, snapshotDescription: scope.control.description,
                    snapshotTestSteps: scope.control.testSteps, snapshotMehaz: scope.control.mehaz,
                    ...(planning.attributesSnapshot !== undefined ? { attributesSnapshot: planning.attributesSnapshot as any } : {}),
                },
            });
            await tx.auditLog.create({
                data: {
                    userId, action: 'SCOPE_CONTROL_VERSION_APPLY', entityType: 'ControlYearScope', entityId: scope.id,
                    oldValue, newValue: { controlVersion: newScope.controlVersion, confirmedOngoing: ongoingTasks.length > 0 },
                },
            });
            return newScope;
        });

        return { requiresDecision: false, scope: updated };
    }

    async previewVersionImpact(controlId: string) {
        const control = await this.prisma.control.findUnique({
            where: { id: controlId },
            select: { id: true, controlId: true, name: true, version: true },
        });
        if (!control) throw new NotFoundException('Kontrol bulunamadı');

        const scopes = await this.prisma.controlYearScope.findMany({
            where: { controlId, status: 'ACTIVE' },
            orderBy: { year: 'desc' },
            include: { tasks: { select: { id: true, testNo: true, status: true, periodLabel: true } } },
        });

        const periods = scopes.map(scope => {
            const notStarted = scope.tasks.filter(t => t.status === 'BEKLIYOR');
            const ongoing = scope.tasks.filter(t => LIVE_TASK_STATUSES_DECISION.includes(t.status));
            const final = scope.tasks.filter(t => ['ONAYLANDI', 'IPTAL', 'KAPSAM_DISI'].includes(t.status));
            return {
                scopeId: scope.id, year: scope.year,
                fromVersion: scope.controlVersion ?? 1, toVersion: control.version,
                outdated: control.version > (scope.controlVersion ?? 1),
                notStartedTasks: notStarted,
                ongoingTasks: ongoing,
                finalTasks: final,
                requiresDecision: ongoing.length > 0,
                recommendedAction: ongoing.length > 0 ? 'KEEP_CURRENT' : 'APPLY_TO_NOT_STARTED',
            };
        });

        return {
            control: { id: control.id, controlCode: control.controlId, name: control.name, version: control.version },
            periods,
            outdatedPeriodCount: periods.filter(p => p.outdated).length,
            affectedTaskCount: periods.filter(p => p.outdated).reduce((sum, p) => sum + p.notStartedTasks.length + p.ongoingTasks.length, 0),
        };
    }

    async applyVersionImpact(
        controlId: string,
        dto: { expectedControlVersion: number; decisions: { year: number; action: 'KEEP_CURRENT' | 'APPLY_TO_NOT_STARTED' | 'APPLY_WITH_CONFIRMATION' }[] },
        userId: string,
    ) {
        const preview = await this.previewVersionImpact(controlId);
        if (preview.control.version !== dto.expectedControlVersion) {
            throw new ConflictException('Ana Kontrol sürümü önizlemeden sonra değişti. Etki analizini yenileyin.');
        }
        const byYear = new Map(preview.periods.map(p => [p.year, p]));
        const seen = new Set<number>();
        for (const decision of dto.decisions) {
            if (seen.has(decision.year) || !byYear.has(decision.year)) throw new BadRequestException('Sürüm etki kararı geçersiz.');
            seen.add(decision.year);
            const period = byYear.get(decision.year)!;
            if (decision.action === 'APPLY_TO_NOT_STARTED' && period.ongoingTasks.length > 0) {
                throw new BadRequestException(`${decision.year} döneminde devam eden görevler var; açık onay veya mevcut sürümü koruma kararı gerekli.`);
            }
        }

        const applied: number[] = [], kept: number[] = [];
        for (const decision of dto.decisions) {
            const period = byYear.get(decision.year)!;
            if (!period.outdated || decision.action === 'KEEP_CURRENT') { kept.push(decision.year); continue; }
            await this.applyNewVersion(controlId, decision.year, userId, {
                confirmOngoing: decision.action === 'APPLY_WITH_CONFIRMATION',
            });
            applied.push(decision.year);
        }
        return { controlId, version: preview.control.version, appliedYears: applied, keptYears: kept };
    }

    // ─── Dönem Kontrolleri listesi (kontrol×yıl bazlı, task/ay bazlı DEĞİL) ───
    // "Kontrol Takip Panosu"nun yerini alan liste görünümü — control-dashboard.
    // service.ts'in Özet'iyle AYNI ACTIVE/CANCELLED durum tanımını kullanır.
    async listPeriodControls(query: {
        year?: number; directorateIds?: string[]; assigneeId?: string; secondControllerId?: string; assigneeIds?: string; secondControllerIds?: string;
        mineUserId?: string; // RBAC "İşlerim" — assignee VEYA secondController olduğu dönemler
        frequency?: string; search?: string; month?: number; // 1-12 — "o ay uygulaması bulunan dönem kontrolleri" (madde 13)
        onlyOverdue?: boolean; onlyPendingApproval?: boolean; onlyWithFindings?: boolean;
        page?: number; pageSize?: number;
    }) {
        const year = query.year ?? new Date().getFullYear();
        // where.OR birden fazla amaçla (arama VE "İşlerim") gerekebileceği için
        // her filtre AYRI bir AND koşulu olarak eklenir — tek bir `OR` anahtarının
        // üzerine yazılıp bir öncekinin sessizce kaybolmasını önler.
        const and: any[] = [{ year }, { status: 'ACTIVE' }];
        if (query.directorateIds?.length) and.push({ control: { directorateId: { in: query.directorateIds } } });
        const assigneeFilter = personFieldWhere('assigneeId', query.assigneeIds || query.assigneeId, query.mineUserId);
        if (assigneeFilter) and.push(assigneeFilter);
        const secondFilter = personFieldWhere('secondControllerId', query.secondControllerIds || query.secondControllerId, query.mineUserId);
        if (secondFilter) and.push(secondFilter);
        if (query.mineUserId) and.push({ OR: [{ assigneeId: query.mineUserId }, { secondControllerId: query.mineUserId }] });
        if (query.frequency) and.push({ frequency: query.frequency });
        if (query.month) {
            // MONTHLY/WEEKLY her ayda uygulanır; diğerleri selectedMonths'a bakılarak
            // eşlenir (referenceMonth'tan türetilmiş Türkçe ay adları).
            const monthLabel = monthNumbersToLabels([query.month])[0];
            and.push({ OR: [{ frequency: { in: ['DAILY', 'MONTHLY', 'WEEKLY'] } }, { selectedMonths: { has: monthLabel } }] });
        }
        if (query.search) {
            const search = query.search;
            and.push({
                OR: [
                    { code: { contains: search, mode: 'insensitive' } },
                    { control: { controlId: { contains: search, mode: 'insensitive' } } },
                    { control: { name: { contains: search, mode: 'insensitive' } } },
                ],
            });
        }
        // Satır sonrası filtreleme pagination/totalCount'u bozduğu için görev
        // koşulları scope sorgusuna pagination'dan ÖNCE uygulanır.
        if (query.onlyOverdue) and.push({ tasks: { some: { status: { in: ['BEKLIYOR', 'DEVAM_EDIYOR', 'GERI_GONDERILDI'] }, plannedDate: { lt: new Date() } } } });
        if (query.onlyPendingApproval) and.push({ tasks: { some: { status: 'TAMAMLANDI' } } });
        if (query.onlyWithFindings) and.push({ tasks: { some: { findingStatus: 'BULGUSU_VAR' } } });
        const where: any = { AND: and };

        const [total, scopes] = await Promise.all([
            this.prisma.controlYearScope.count({ where }),
            this.prisma.controlYearScope.findMany({
                where,
                include: {
                    control: { select: { id: true, controlId: true, name: true, directorateId: true, version: true } },
                    assignee: { select: { id: true, firstName: true, lastName: true } },
                    secondController: { select: { id: true, firstName: true, lastName: true } },
                },
                orderBy: { code: 'asc' },
                skip: ((query.page ?? 1) - 1) * (query.pageSize ?? 25),
                take: query.pageSize ?? 25,
            }),
        ]);

        const scopeIds = scopes.map(s => s.id);
        const tasks = scopeIds.length > 0
            ? await this.prisma.controlTest.findMany({
                where: { scopeId: { in: scopeIds }, deletedAt: null },
                select: { id: true, scopeId: true, status: true, plannedDate: true, findingStatus: true, deletedAt: true },
            })
            : [];
        const tasksByScope = new Map<string, typeof tasks>();
        for (const t of tasks) {
            if (!tasksByScope.has(t.scopeId!)) tasksByScope.set(t.scopeId!, []);
            tasksByScope.get(t.scopeId!)!.push(t);
        }

        const now = new Date();
        const rows = scopes.map(s => {
            const scopeTasks = tasksByScope.get(s.id) ?? [];
            const active = scopeTasks.filter(t => ACTIVE_TASK_STATUSES.includes(t.status));
            const completed = scopeTasks.filter(t => t.status === 'ONAYLANDI');
            const pendingApproval = scopeTasks.filter(t => t.status === 'TAMAMLANDI');
            const overdue = scopeTasks.filter(t => isTestOverdue(t, now));
            const withFindings = scopeTasks.filter(t => t.findingStatus === 'BULGUSU_VAR');
            const nextTest = scopeTasks
                .filter(t => ['BEKLIYOR', 'DEVAM_EDIYOR', 'GERI_GONDERILDI'].includes(t.status))
                .sort((a, b) => a.plannedDate.getTime() - b.plannedDate.getTime())[0];
            return {
                scopeId: s.id, code: s.code, controlId: s.control.id, controlCode: s.control.controlId, controlName: s.control.name,
                directorateId: s.control.directorateId, frequency: s.frequency, referenceMonth: s.referenceMonth, selectedMonths: s.selectedMonths,
                assignee: s.assignee, secondController: s.secondController,
                hasNewControlVersion: s.control.version > (s.controlVersion ?? 1),
                totalTaskCount: active.length, completedTaskCount: completed.length, pendingApprovalCount: pendingApproval.length,
                overdueCount: overdue.length, findingsCount: withFindings.length,
                nextTestDate: nextTest?.plannedDate ?? null,
                stage: periodControlStage(s, scopeTasks),
                deletionRequestedAt: s.deletionRequestedAt, deletionReason: s.deletionReason,
            };
        });

        return { year, page: query.page ?? 1, pageSize: query.pageSize ?? 25, totalCount: total, data: rows };
    }

    // ─── Task yeniden etkinleştirme (açık işlem, otomatik değil) ─────────────
    async reactivateTask(taskId: string, userId: string) {
        const task = await this.prisma.controlTest.findUnique({ where: { id: taskId } });
        if (!task) throw new NotFoundException(`Task ${taskId} bulunamadı`);
        if (task.status !== 'KAPSAM_DISI') {
            throw new BadRequestException('Yalnızca kapsam dışı bırakılmış tasklar yeniden etkinleştirilebilir');
        }

        return this.prisma.$transaction(async (tx) => {
            const updated = await tx.controlTest.update({
                where: { id: taskId },
                data: { status: 'BEKLIYOR', outOfScopeAt: null, outOfScopeById: null, outOfScopeReason: null },
            });

            await tx.auditLog.create({
                data: { userId, action: 'REACTIVATE_TASK', entityType: 'ControlTest', entityId: taskId, oldValue: task, newValue: updated },
            });

            return updated;
        });
    }

    // ─── Kapsam geçmişi ────────────────────────────────────────────────────────
    async getScopeHistory(controlId: string) {
        const scopes = await this.prisma.controlYearScope.findMany({ where: { controlId }, select: { id: true, year: true } });
        const scopeIds = scopes.map(s => s.id);
        if (scopeIds.length === 0) return { data: [] };

        const logs = await this.prisma.auditLog.findMany({
            where: { entityType: 'ControlYearScope', entityId: { in: scopeIds } },
            include: { user: { select: { firstName: true, lastName: true, email: true } } },
            orderBy: { createdAt: 'desc' },
        });

        const yearByScope = new Map(scopes.map(s => [s.id, s.year]));
        return { data: logs.map(l => ({ ...l, year: yearByScope.get(l.entityId) })) };
    }

    // ─── Dönem Kontrolü Detayı (madde 14) ──────────────────────────────────────
    async getPeriodControlDetail(scopeId: string) {
        const scope = await this.prisma.controlYearScope.findUnique({
            where: { id: scopeId },
            include: {
                control: { select: { id: true, controlId: true, name: true, description: true, testSteps: true, mehaz: true, version: true, directorateId: true, frequency: true } },
                assignee: { select: { id: true, firstName: true, lastName: true } },
                secondController: { select: { id: true, firstName: true, lastName: true } },
            },
        });
        if (!scope) throw new NotFoundException('Dönem kontrolü bulunamadı');

        const tests = await this.prisma.controlTest.findMany({
            where: { scopeId, deletedAt: null },
            include: { findings: { select: { id: true, findingId: true, severity: true, resolutionStatus: true, status: true } } },
            orderBy: { plannedDate: 'asc' },
        });

        // Bu döneme ait denetim izi — kapsam/atama/takvim/sürüm değişiklikleri (madde 25).
        const history = await this.prisma.auditLog.findMany({
            where: { entityType: 'ControlYearScope', entityId: scopeId },
            include: { user: { select: { firstName: true, lastName: true, email: true } } },
            orderBy: { createdAt: 'desc' },
        });

        return {
            scopeId: scope.id, code: scope.code, year: scope.year, status: scope.status,
            frequency: scope.frequency, referenceMonth: scope.referenceMonth, selectedMonths: scope.selectedMonths,
            controlDate: scope.controlDate, copiedFromYear: scope.copiedFromYear,
            controlVersion: scope.controlVersion, hasNewControlVersion: scope.control.version > (scope.controlVersion ?? 1),
            snapshot: {
                name: scope.snapshotName, description: scope.snapshotDescription,
                testSteps: scope.snapshotTestSteps, mehaz: scope.snapshotMehaz,
            },
            control: scope.control,
            assignee: scope.assignee, secondController: scope.secondController,
            removedAt: scope.removedAt, removalReason: scope.removalReason,
            stage: periodControlStage(scope, tests),
            deletionRequestedAt: scope.deletionRequestedAt, deletionReason: scope.deletionReason, deletionRejectionReason: scope.deletionRejectionReason,
            tests, history,
        };
    }
}
