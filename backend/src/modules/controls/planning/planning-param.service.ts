import { loadOrganization } from './planning-organization';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma';
import { DEFAULT_PLANNING_PARAMS } from './planning-defaults';
import { CONTROL_CODE_FIELDS, PARAM_GROUPS, PARAM_LOCKED_PLAN_STATUSES, PLAN_STATUS_LABELS } from './planning-meta';
import { CreatePlanningParamDto, CreatePlanningYearDto, HolidayDto, PlanningYearStatusDto, UpdateHolidayDto, UpdatePlanningParamDto } from './dto/planning.dto';

type Db = Prisma.TransactionClient | PrismaService;

const FREQ_TIPS = ['Günlük', 'Haftalık', 'Periyodik', 'Arızi'];

/**
 * Yıl bazlı planlama parametreleri, planlama yılları ve resmî tatiller.
 * Kural: planı onay sürecinde / onaylı (APPLIED dahil) ya da arşivlenmiş yılın parametre seti ve tatilleri
 * DEĞİŞTİRİLEMEZ. Değişiklik için planda revizyon başlatılır (taslak düzenlenince durum Taslak'a döner).
 * Her yazma, denetim kaydıyla aynı transaction'dadır.
 */
@Injectable()
export class PlanningParamService {
    constructor(private prisma: PrismaService) { }

    // ─────────────────────────────── yıllar

    async listYears() {
        const [years, drafts, scopeYears, inventoryYears] = await Promise.all([
            this.prisma.planningYear.findMany({ orderBy: { year: 'asc' } }),
            this.prisma.annualPlanDraft.findMany({ select: { year: true, status: true, revision: true, approvedAt: true, lastAppliedAt: true } }),
            this.prisma.controlYearScope.findMany({ select: { year: true }, distinct: ['year'] }),
            this.prisma.controlInventoryYear.findMany({ select: { year: true }, distinct: ['year'] }),
        ]);
        const byYear = new Map<number, any>();
        for (const y of years) byYear.set(y.year, { ...y, defined: true });
        for (const s of [...scopeYears, ...inventoryYears]) if (!byYear.has(s.year)) byYear.set(s.year, { year: s.year, status: 'ACTIVE', defined: false });
        for (const d of drafts) if (!byYear.has(d.year)) byYear.set(d.year, { year: d.year, status: 'ACTIVE', defined: false });
        const draftByYear = new Map(drafts.map((d) => [d.year, d]));
        return [...byYear.values()].sort((a, b) => a.year - b.year).map((y) => {
            const d = draftByYear.get(y.year);
            const planStatus = y.status === 'ARCHIVED' ? 'ARCHIVED' : d?.status ?? null;
            return { ...y, planStatus, planStatusLabel: planStatus ? PLAN_STATUS_LABELS[planStatus] : 'Plan yok', locked: this.lockedFor(y.status, d?.status) };
        });
    }

    private lockedFor(yearStatus?: string | null, planStatus?: string | null) {
        return yearStatus === 'ARCHIVED' || (!!planStatus && PARAM_LOCKED_PLAN_STATUSES.includes(planStatus));
    }

    async lockState(year: number, db: Db = this.prisma) {
        const [y, d] = await Promise.all([
            db.planningYear.findUnique({ where: { year } }),
            db.annualPlanDraft.findUnique({ where: { year }, select: { status: true } }),
        ]);
        return { exists: !!y, yearStatus: y?.status ?? null, planStatus: d?.status ?? null, locked: this.lockedFor(y?.status, d?.status) };
    }

    async assertParamsEditable(year: number, db: Db = this.prisma) {
        const s = await this.lockState(year, db);
        if (s.yearStatus === 'ARCHIVED') throw new BadRequestException(`${year} planlama yılı arşivlenmiştir; parametre ve tatiller değiştirilemez.`);
        if (s.locked) {
            throw new BadRequestException(`${year} yılı planı ${PLAN_STATUS_LABELS[s.planStatus!] ?? s.planStatus} durumunda; parametre değişikliği onaylı planı etkileyeceği için engellendi. Önce planda revizyon başlatınız.`);
        }
    }

    /** Okuma: yılın seti yoksa en yakın önceki yılın seti (yoksa sonraki, yoksa varsayılan). Yazmaz. */
    async getParams(year: number, db: Db = this.prisma) {
        const own = await db.planningParameter.findMany({ where: { year }, orderBy: [{ group: 'asc' }, { sortOrder: 'asc' }] });
        if (own.length) return { sourceYear: year, inherited: false, params: own };
        const prev = await db.planningParameter.findFirst({ where: { year: { lt: year } }, orderBy: { year: 'desc' }, select: { year: true } })
            ?? await db.planningParameter.findFirst({ where: { year: { gt: year } }, orderBy: { year: 'asc' }, select: { year: true } });
        if (prev) {
            const params = await db.planningParameter.findMany({ where: { year: prev.year }, orderBy: [{ group: 'asc' }, { sortOrder: 'asc' }] });
            return { sourceYear: prev.year, inherited: true, params };
        }
        return { sourceYear: null, inherited: true, params: DEFAULT_PLANNING_PARAMS.map((p) => ({ ...p, id: `default:${p.group}:${p.code}`, year })) };
    }

    /**
     * Yılı tanımlar (yoksa). Parametre seti kaynağı: copyFromYear → en yakın önceki yıl → varsayılanlar.
     * Ekip kopyalanırsa kişisel override'lar da kopyalanır. Tekrar çağrılırsa (yıl varsa) hiçbir şey yazmaz.
     */
    async ensureYear(year: number, userId: string, db: Prisma.TransactionClient, opts: { copyFromYear?: number; copyTeam?: boolean; note?: string } = {}) {
        const existing = await db.planningYear.findUnique({ where: { year } });
        if (existing) return { created: false, year: existing };
        let source: number | null = null;
        if (opts.copyFromYear) {
            const has = await db.planningParameter.count({ where: { year: opts.copyFromYear } });
            if (!has) throw new BadRequestException(`Kaynak yıl ${opts.copyFromYear} için parametre seti yok.`);
            source = opts.copyFromYear;
        } else {
            const prev = await db.planningParameter.findFirst({ where: { year: { lt: year } }, orderBy: { year: 'desc' }, select: { year: true } });
            source = prev?.year ?? null;
        }
        const rows = source
            ? (await db.planningParameter.findMany({ where: { year: source } })).map(({ id: _id, createdAt: _c, updatedAt: _u, ...p }) => ({ ...p, year, value: p.value === null ? Prisma.JsonNull : (p.value as Prisma.InputJsonValue) }))
            : DEFAULT_PLANNING_PARAMS.map((p) => ({ year, group: p.group, code: p.code, name: p.name, description: p.description ?? null, parentCode: p.parentCode ?? null,
                value: p.value === null || p.value === undefined ? Prisma.JsonNull : (p.value as Prisma.InputJsonValue), isActive: p.isActive !== false, isSystem: !!p.isSystem, sortOrder: p.sortOrder ?? 0 }));
        const created = await db.planningYear.create({ data: { year, status: 'ACTIVE', copiedFromYear: source, note: opts.note ?? null, createdById: userId } });
        const organization = await loadOrganization(db);
        await db.planningOrganizationYear.createMany({
            data: [{ year, definition: organization as unknown as Prisma.InputJsonObject }], skipDuplicates: true,
        });
        if (rows.length) await db.planningParameter.createMany({ data: rows, skipDuplicates: true });
        let teamCopied = 0;
        if (opts.copyTeam !== false && source) {
            const team = await db.planningTeamMember.findMany({ where: { year: source }, include: { user: { select: { isActive: true, deletedAt: true } } } });
            const data = team.filter((t) => t.user.isActive && !t.user.deletedAt).map(({ id: _i, createdAt: _c, updatedAt: _u, user: _usr, ...t }) => ({ ...t, year }));
            if (data.length) teamCopied = (await db.planningTeamMember.createMany({ data, skipDuplicates: true })).count;
        }
        await db.auditLog.create({
            data: { userId, action: 'PLANNING_YEAR_CREATE', entityType: 'PlanningYear', entityId: String(year),
                newValue: { year, paramSourceYear: source, paramCount: rows.length, teamCopied, note: opts.note ?? null } },
        });
        return { created: true, year: created, paramSourceYear: source, paramCount: rows.length, teamCopied };
    }

    async createYear(dto: CreatePlanningYearDto, userId: string) {
        const exists = await this.prisma.planningYear.findUnique({ where: { year: dto.year } });
        if (exists) throw new ConflictException(`${dto.year} planlama yılı zaten tanımlı.`);
        return this.prisma.$transaction((tx) => this.ensureYear(dto.year, userId, tx, { copyFromYear: dto.copyFromYear, copyTeam: dto.copyTeam, note: dto.note }));
    }

    async setYearStatus(year: number, dto: PlanningYearStatusDto, userId: string) {
        return this.prisma.$transaction(async (tx) => {
            const y = await tx.planningYear.findUnique({ where: { year } });
            if (!y) throw new NotFoundException('Planlama yılı bulunamadı');
            if (y.status === dto.status) return y;
            if (dto.status === 'ARCHIVED') {
                const d = await tx.annualPlanDraft.findUnique({ where: { year }, select: { status: true } });
                if (d && ['IN_REVIEW', 'PENDING_APPROVAL'].includes(d.status)) throw new BadRequestException('Onay sürecindeki plan arşivlenemez.');
            }
            const updated = await tx.planningYear.update({ where: { year }, data: { status: dto.status, note: dto.note ?? y.note } });
            await tx.auditLog.create({
                data: { userId, action: dto.status === 'ARCHIVED' ? 'PLANNING_YEAR_ARCHIVE' : 'PLANNING_YEAR_UNARCHIVE', entityType: 'PlanningYear', entityId: String(year),
                    oldValue: { status: y.status }, newValue: { status: dto.status, note: dto.note ?? null } },
            });
            return updated;
        });
    }

    // ─────────────────────────────── parametreler

    private validateValue(group: string, value: unknown): Prisma.InputJsonValue | typeof Prisma.JsonNull {
        const meta = PARAM_GROUPS.find((g) => g.code === group);
        if (!meta) throw new BadRequestException('Geçersiz parametre grubu');
        const num = (v: unknown, label: string, min = 0, max = Number.MAX_SAFE_INTEGER) => {
            const n = Number(v);
            if (v === null || v === undefined || v === '' || Number.isNaN(n) || n < min || n > max) throw new BadRequestException(`${label} ${min}–${max} aralığında sayı olmalıdır`);
            return n;
        };
        const obj = (v: unknown) => { if (!v || typeof v !== 'object' || Array.isArray(v)) throw new BadRequestException('Parametre değeri nesne olmalıdır'); return v as Record<string, unknown>; };
        switch (meta.valueType) {
            case 'none': return Prisma.JsonNull;
            case 'freq': {
                const v = obj(value);
                const tip = String(v.tip);
                if (!FREQ_TIPS.includes(tip)) throw new BadRequestException('Hesap tipi Günlük, Haftalık, Periyodik veya Arızi olmalıdır');
                const aralik = num(v.aralik, 'Periyot aralığı', 1, 12);
                if (tip === 'Periyodik' && 12 % aralik !== 0) throw new BadRequestException('Periyot aralığı 12\'yi tam bölmelidir (1, 2, 3, 4, 6, 12)');
                const donemSonu = num(v.donemSonu ?? aralik, 'Dönem sonu ayı', 1, 12);
                return { tip, aralik, carpan: num(v.carpan, 'Süre çarpanı', 0, 10), ikinci: !!v.ikinci, donemSonu };
            }
            case 'depth': {
                const v = obj(value);
                return { hz: num(v.hz, 'Hazırlık süresi', 0, 500), uyg: num(v.uyg, 'Uygulama süresi', 0, 500), deg: num(v.deg, 'Değerlendirme süresi', 0, 500), ik: num(v.ik, 'İkinci kontrolcü süresi', 0, 500) };
            }
            case 'rate': return num(value, 'Oran', 0, 1);
            case 'number': return num(value, 'Puan', 0, 5);
            case 'difficulty': {
                const v = obj(value);
                return { gelistirme: num(v.gelistirme, 'Geliştirme süresi', 0, 10000), puan: num(v.puan, 'Puan', 1, 5) };
            }
            case 'sys': {
                if (value === undefined) throw new BadRequestException('Sistem parametresi değeri zorunludur');
                const ok = typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string' || (Array.isArray(value) && value.every((x) => typeof x === 'number'));
                if (!ok) throw new BadRequestException('Sistem parametresi sayı, metin, mantıksal veya sayı dizisi olmalıdır');
                if (typeof value === 'string' && value.length > 200) throw new BadRequestException('Değer çok uzun');
                return value as Prisma.InputJsonValue;
            }
        }
    }

    private validateSys(code: string, value: any) {
        const rates = ['TOPLANTI', 'IDARI', 'DIGER', 'REZERV', 'E1', 'E2', 'E3', 'E4', 'BAKIM', 'OTO_GERCEK', 'OPT_W_ORTAK', 'W_ISYUKU', 'W_SIKLIK', 'W_VERI', 'W_UYGULANABILIRLIK', 'W_KAZANIM', 'W_MALIYET'];
        if (rates.includes(code) && !(typeof value === 'number' && value >= 0 && value <= (code.startsWith('E') ? 2 : 1))) throw new BadRequestException(`${code} 0–1 (eşiklerde 0–2) aralığında olmalıdır`);
        if (code === 'GUNLUK_SAAT' && !(typeof value === 'number' && value > 0 && value <= 24)) throw new BadRequestException('Günlük çalışma saati 0–24 olmalıdır');
        if ((code === 'IZIN' || code === 'EGITIM') && !(typeof value === 'number' && value >= 0 && value <= 366)) throw new BadRequestException('Gün değeri 0–366 olmalıdır');
        if (code === 'HAFTA_GUN' && !(Number.isInteger(value) && value >= 1 && value <= 7)) throw new BadRequestException('Haftalık kontrol günü 1–7 olmalıdır');
        if (code === 'HAFTA_SONU' && !(Array.isArray(value) && value.every((x) => Number.isInteger(x) && x >= 1 && x <= 7))) throw new BadRequestException('Hafta sonu günleri 1–7 dizisi olmalıdır');
        if (code === 'GUNLUK_ESAS' && !['IS_GUNU', 'TAKVIM_GUNU'].includes(value)) throw new BadRequestException('Günlük kontrol esası IS_GUNU veya TAKVIM_GUNU olmalıdır');
    }

    private async assertParent(db: Db, year: number, group: string, parentCode?: string | null) {
        const meta = PARAM_GROUPS.find((g) => g.code === group)!;
        if (!parentCode) return null;
        if (!meta.parent) throw new BadRequestException('Bu grup üst değer almaz');
        const p = await db.planningParameter.findUnique({ where: { year_group_code: { year, group: meta.parent, code: parentCode } } });
        if (!p) throw new BadRequestException(`Geçersiz üst değer: ${parentCode}`);
        return parentCode;
    }

    async createParam(year: number, dto: CreatePlanningParamDto, userId: string) {
        return this.prisma.$transaction(async (tx) => {
            await this.ensureYear(year, userId, tx);
            await this.assertParamsEditable(year, tx);
            const meta = PARAM_GROUPS.find((g) => g.code === dto.group)!;
            if (meta.system) throw new BadRequestException(`${meta.name} grubuna yeni kod eklenemez (sistem grubu); mevcut değerler düzenlenebilir.`);
            const dup = await tx.planningParameter.findUnique({ where: { year_group_code: { year, group: dto.group, code: dto.code } } });
            if (dup) throw new ConflictException(`${meta.name} grubunda “${dto.code}” kodu zaten var.`);
            const value = this.validateValue(dto.group, dto.value);
            const parentCode = await this.assertParent(tx, year, dto.group, dto.parentCode);
            const created = await tx.planningParameter.create({
                data: { year, group: dto.group, code: dto.code, name: dto.name, description: dto.description ?? null, parentCode, value, isActive: dto.isActive ?? true, sortOrder: dto.sortOrder ?? 0 },
            });
            await tx.auditLog.create({ data: { userId, action: 'PLANNING_PARAM_CREATE', entityType: 'PlanningParameter', entityId: created.id, newValue: created as any } });
            return created;
        });
    }

    async updateParam(id: string, dto: UpdatePlanningParamDto, userId: string) {
        return this.prisma.$transaction(async (tx) => {
            const old = await tx.planningParameter.findUnique({ where: { id } });
            if (!old) throw new NotFoundException('Parametre bulunamadı');
            await this.assertParamsEditable(old.year, tx);
            const data: Prisma.PlanningParameterUpdateInput = {};
            if (dto.name !== undefined) data.name = dto.name;
            if (dto.description !== undefined) data.description = dto.description;
            if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;
            if (dto.isActive !== undefined) {
                if (old.isSystem && dto.isActive === false) throw new BadRequestException('Sistem parametresi pasifleştirilemez');
                data.isActive = dto.isActive;
            }
            if (dto.parentCode !== undefined) data.parentCode = await this.assertParent(tx, old.year, old.group, dto.parentCode || null);
            if (dto.value !== undefined) {
                const v = this.validateValue(old.group, dto.value);
                if (old.group === 'SYS') this.validateSys(old.code, v);
                data.value = v;
            }
            const updated = await tx.planningParameter.update({ where: { id }, data });
            await tx.auditLog.create({ data: { userId, action: 'PLANNING_PARAM_UPDATE', entityType: 'PlanningParameter', entityId: id, oldValue: old as any, newValue: updated as any } });
            return updated;
        });
    }

    /** Kullanım: bu koda bağlı kontrol / plan / ekip kaydı sayısı (silme engeli). */
    async usage(year: number, group: string, code: string, db: Db = this.prisma) {
        const field = Object.entries(CONTROL_CODE_FIELDS).find(([, g]) => g === group)?.[0];
        let controls = 0, children = 0, team = 0, depth = 0;
        if (field) controls = await db.control.count({ where: { [field]: code, deletedAt: null } as any });
        if (group === 'DERINLIK') depth = await db.control.count({ where: { technicalDepth: Number(code) || -1, deletedAt: null } });
        if (group === 'ALAN') children = await db.planningParameter.count({ where: { year, group: 'ALTALAN', parentCode: code } });
        if (group === 'UZMANLIK') team = await db.planningTeamMember.count({ where: { year, expertiseCodes: { has: code } } });
        if (group === 'ALAN') team += await db.planningTeamMember.count({ where: { year, areaCodes: { has: code } } });
        return { controls: controls + depth, children, team, total: controls + depth + children + team };
    }

    async deleteParam(id: string, userId: string) {
        return this.prisma.$transaction(async (tx) => {
            const old = await tx.planningParameter.findUnique({ where: { id } });
            if (!old) throw new NotFoundException('Parametre bulunamadı');
            await this.assertParamsEditable(old.year, tx);
            if (old.isSystem || PARAM_GROUPS.find((g) => g.code === old.group)?.system) throw new BadRequestException('Sistem parametresi silinemez; pasifleştirme veya değer değişikliği kullanınız.');
            const u = await this.usage(old.year, old.group, old.code, tx);
            if (u.total) throw new BadRequestException(`Parametre kullanımda (${u.controls} kontrol, ${u.children} alt değer, ${u.team} ekip kaydı); silinemez. Pasifleştiriniz.`);
            await tx.planningParameter.delete({ where: { id } });
            await tx.auditLog.create({ data: { userId, action: 'PLANNING_PARAM_DELETE', entityType: 'PlanningParameter', entityId: id, oldValue: old as any } });
            return { deleted: true };
        });
    }

    // ─────────────────────────────── tatiller

    async listHolidays(year: number) {
        return this.prisma.holiday.findMany({
            where: { date: { gte: new Date(Date.UTC(year, 0, 1)), lte: new Date(Date.UTC(year, 11, 31)) } },
            orderBy: { date: 'asc' },
        });
    }

    async createHoliday(dto: HolidayDto, userId: string) {
        const date = new Date(`${dto.date.slice(0, 10)}T00:00:00.000Z`);
        return this.prisma.$transaction(async (tx) => {
            await this.assertParamsEditable(date.getUTCFullYear(), tx);
            const dup = await tx.holiday.findUnique({ where: { date } });
            if (dup) throw new ConflictException(`${dto.date.slice(0, 10)} için tatil zaten tanımlı.`);
            const h = await tx.holiday.create({ data: { date, description: dto.description, halfDay: !!dto.halfDay } });
            await tx.auditLog.create({ data: { userId, action: 'HOLIDAY_CREATE', entityType: 'Holiday', entityId: h.id, newValue: h as any } });
            return h;
        });
    }

    async updateHoliday(id: string, dto: UpdateHolidayDto, userId: string) {
        return this.prisma.$transaction(async (tx) => {
            const old = await tx.holiday.findUnique({ where: { id } });
            if (!old) throw new NotFoundException('Tatil bulunamadı');
            await this.assertParamsEditable(old.date.getUTCFullYear(), tx);
            const h = await tx.holiday.update({ where: { id }, data: { description: dto.description ?? old.description, halfDay: dto.halfDay ?? old.halfDay } });
            await tx.auditLog.create({ data: { userId, action: 'HOLIDAY_UPDATE', entityType: 'Holiday', entityId: id, oldValue: old as any, newValue: h as any } });
            return h;
        });
    }

    async deleteHoliday(id: string, userId: string) {
        return this.prisma.$transaction(async (tx) => {
            const old = await tx.holiday.findUnique({ where: { id } });
            if (!old) throw new NotFoundException('Tatil bulunamadı');
            await this.assertParamsEditable(old.date.getUTCFullYear(), tx);
            await tx.holiday.delete({ where: { id } });
            await tx.auditLog.create({ data: { userId, action: 'HOLIDAY_DELETE', entityType: 'Holiday', entityId: id, oldValue: old as any } });
            return { deleted: true };
        });
    }
}
