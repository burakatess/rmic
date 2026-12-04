import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma';
import { annualMappings } from './planning-snapshot';
import { loadOrganization } from './planning-organization';
import { syncDraftOccurrences } from './draft-occurrences';
import { PlanningParamService } from './planning-param.service';
import { OptimizationGroupDto, OrgUnitDto, PlanningYearTransferDto, TeamMemberDto, UpdateOrgUnitDto, UpdatePlanningOrganizationDto } from './dto/planning.dto';

/**
 * Planlama ana verileri: ekip/kapasite profilleri (mevcut kullanıcılar — ayrı personel envanteri YOK),
 * birimler (direktörlük altı) ve optimizasyon grupları. Her yazma denetim kaydıyla aynı transaction'da.
 */
@Injectable()
export class PlanningMasterService {
    constructor(private prisma: PrismaService, private params: PlanningParamService) { }

    yearOrganization(year: number, catalog = false) {
        return loadOrganization(this.prisma, catalog ? undefined : year);
    }

    async updateYearOrganization(year: number, dto: UpdatePlanningOrganizationDto, userId: string) {
        if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new BadRequestException('Geçersiz planlama yılı.');
        const name = dto.name.trim();
        if (!name) throw new BadRequestException('Organizasyon adı zorunludur.');
        return this.prisma.$transaction(async tx => {
            await this.params.assertParamsEditable(year, tx);
            const data = await loadOrganization(tx, year);
            const catalog = await loadOrganization(tx);
            const key = { GMY: 'gmys', DIRECTORATE: 'directorates', UNIT: 'orgUnits' } as const;
            const base = catalog[key[dto.kind]].find(row => row.id === dto.id);
            if (!base) throw new NotFoundException('Organizasyon kaydı bulunamadı.');
            const before = data[key[dto.kind]].find(row => row.id === dto.id);
            const entry = { id: base.id, code: base.code, name, isActive: dto.isActive };
            const parent = dto.parentId || null;
            if (dto.kind === 'GMY') {
                data.gmys = [...data.gmys.filter(row => row.id !== entry.id), entry];
            } else if (dto.kind === 'DIRECTORATE') {
                if (parent && !data.gmys.some(row => row.id === parent)) throw new BadRequestException('Seçilen GMY bu yılda bulunamadı.');
                data.directorates = [...data.directorates.filter(row => row.id !== entry.id), { ...entry, gmyId: parent }];
            } else {
                if (!parent || !data.directorates.some(row => row.id === parent)) throw new BadRequestException('Seçilen direktörlük bu yılda bulunamadı.');
                const unitKind = dto.unitKind ?? 'UNIT';
                const parentUnitId = dto.parentUnitId || null;
                if (parentUnitId && !data.orgUnits.some(row => row.id === parentUnitId && row.directorateId === parent)) {
                    throw new BadRequestException('Üst birim aynı direktörlükte bulunmalıdır.');
                }
                if (unitKind !== 'UNIT' && !parentUnitId) throw new BadRequestException('Servis ve ekip için üst birim seçin.');
                if (data.orgUnits.some(row => row.parentUnitId === entry.id && row.directorateId !== parent)) {
                    throw new BadRequestException('Önce bağlı servis ve ekiplerin direktörlüklerini düzenleyin.');
                }
                const unitById = new Map(data.orgUnits.map(row => [row.id, row]));
                const seen = new Set([entry.id]);
                let ancestor = parentUnitId;
                while (ancestor) {
                    if (seen.has(ancestor)) throw new BadRequestException('Birim hiyerarşisi kendi içine bağlanamaz.');
                    seen.add(ancestor);
                    ancestor = unitById.get(ancestor)?.parentUnitId ?? null;
                }
                data.orgUnits = [...data.orgUnits.filter(row => row.id !== entry.id), { ...entry, directorateId: parent, unitKind, parentUnitId }];
            }
            const definition = data as unknown as Prisma.InputJsonObject;
            await tx.planningOrganizationYear.upsert({ where: { year }, create: { year, definition }, update: { definition } });
            await tx.auditLog.create({
                data: {
                    userId, action: 'PLANNING_ORGANIZATION_UPDATE', entityType: 'PlanningYear', entityId: String(year),
                    oldValue: before ? { ...before } : undefined, newValue: { ...entry, kind: dto.kind, parentId: parent, unitKind: dto.unitKind ?? null, parentUnitId: dto.parentUnitId ?? null },
                },
            });
            return data;
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    }

    async transferHistory(year: number) {
        return this.prisma.auditLog.findMany({
            where: { action: 'PLANNING_YEAR_TRANSFER', entityType: 'PlanningYear', entityId: String(year) },
            orderBy: { createdAt: 'desc' }, take: 50,
            select: { id: true, createdAt: true, newValue: true },
        });
    }

    async transferYear(dto: PlanningYearTransferDto, userId: string) {
        const { sourceYear, targetYear, preview } = dto;
        const groups = new Set(dto.groups);
        if (sourceYear === targetYear || !groups.size) throw new BadRequestException('Farklı iki yıl ve en az bir veri grubu seçin.');
        const includeCalendar = groups.has('CALENDAR');
        const includeAssignments = groups.has('ASSIGNMENTS');
        if ((includeCalendar || includeAssignments) && !groups.has('INVENTORY')) {
            throw new BadRequestException('Takvim veya atama aktarımı için kontrol envanterini de seçin.');
        }

        return this.prisma.$transaction(async tx => {
            const lock = await this.params.lockState(targetYear, tx);
            if (!lock.exists) throw new NotFoundException('Önce hedef planlama yılını oluşturun.');
            if (lock.locked) throw new ConflictException('Hedef yıl düzenlemeye kapalı.');
            const [sourcePlan, sourceDefinition, sourceScope, sourceDraft] = await Promise.all([
                tx.planningYear.findUnique({ where: { year: sourceYear }, select: { year: true } }),
                tx.controlInventoryYear.findFirst({ where: { year: sourceYear }, select: { id: true } }),
                tx.controlYearScope.findFirst({ where: { year: sourceYear }, select: { id: true } }),
                tx.annualPlanDraft.findUnique({ where: { year: sourceYear }, select: { id: true } }),
            ]);
            if (!sourcePlan && !sourceDefinition && !sourceScope && !sourceDraft) {
                throw new NotFoundException('Kaynak planlama yılı bulunamadı.');
            }

            const copyInventory = groups.has('INVENTORY');
            const copyMappings = groups.has('RISKS') || groups.has('REGULATIONS');
            const sourceInventory = copyInventory || copyMappings ? await tx.controlInventoryYear.findMany({
                where: { year: sourceYear, control: { deletedAt: null } },
                select: { controlId: true, definition: true },
            }) : [];
            const targetInventory = await tx.controlInventoryYear.findMany({ where: { year: targetYear }, select: { id: true, controlId: true, definition: true } });
            const existing = new Set(targetInventory.map(row => row.controlId));
            const inventory = sourceInventory.filter(row => copyInventory && !existing.has(row.controlId)).map(row => ({
                controlId: row.controlId,
                year: targetYear,
                definition: {
                    ...(row.definition as Prisma.JsonObject),
                    ...(!groups.has('RISKS') && { riskIds: [], riskMappings: [] }),
                    ...(!groups.has('REGULATIONS') && { regulationArticleIds: [] }),
                } as Prisma.InputJsonObject,
            }));

            const sourceParams = groups.has('PARAMETERS')
                ? await tx.planningParameter.findMany({ where: { year: sourceYear } }) : [];
            const targetParams: { group: string; code: string }[] = groups.has('PARAMETERS')
                ? await tx.planningParameter.findMany({ where: { year: targetYear }, select: { group: true, code: true } }) : [];
            const sourceTeam = groups.has('TEAM')
                ? await tx.planningTeamMember.findMany({ where: { year: sourceYear, user: { isActive: true, deletedAt: null } } }) : [];
            const targetTeam: { userId: string }[] = groups.has('TEAM')
                ? await tx.planningTeamMember.findMany({ where: { year: targetYear }, select: { userId: true } }) : [];
            const targetCodes = new Set(targetParams.map(row => `${row.group}:${row.code}`));
            const parameters = sourceParams.filter(row => !targetCodes.has(`${row.group}:${row.code}`))
                .map(({ id: _id, createdAt: _created, updatedAt: _updated, ...row }) => ({
                    ...row, year: targetYear, value: row.value ?? Prisma.DbNull,
                }));
            const targetUsers = new Set(targetTeam.map(row => row.userId));
            const team = sourceTeam.filter(row => !targetUsers.has(row.userId))
                .map(({ id: _id, createdAt: _created, updatedAt: _updated, ...row }) => ({ ...row, year: targetYear }));

            const sourceIds = sourceInventory.map(row => row.controlId);
            const sourceScopes = includeCalendar || includeAssignments ? await tx.controlYearScope.findMany({
                where: { year: sourceYear, controlId: { in: sourceIds }, status: 'ACTIVE' },
                select: { controlId: true, frequency: true, referenceMonth: true, selectedMonths: true, assigneeId: true, secondControllerId: true },
            }) : [];
            const targetDraft = sourceScopes.length ? await tx.annualPlanDraft.findUnique({
                where: { year: targetYear }, include: { items: { select: { controlId: true } } },
            }) : null;
            const pending = new Set(targetDraft?.items.map(row => row.controlId));
            const alreadyPlanned = sourceScopes.length ? await tx.controlYearScope.findMany({
                where: { year: targetYear, controlId: { in: sourceIds } }, select: { controlId: true },
            }) : [];
            for (const row of alreadyPlanned) pending.add(row.controlId);
            const draftRows = sourceScopes.filter(row => !pending.has(row.controlId)).map(row => ({
                controlId: row.controlId,
                inScope: includeCalendar,
                frequency: includeCalendar ? row.frequency : null,
                referenceMonth: includeCalendar ? row.referenceMonth : null,
                selectedMonths: includeCalendar ? row.selectedMonths : [],
                assigneeId: includeAssignments ? row.assigneeId : null,
                secondControllerId: includeAssignments ? row.secondControllerId : null,
            }));

            const bySource = new Map(sourceInventory.map(row => [row.controlId, annualMappings(row.definition)]));
            const mappings = copyMappings ? targetInventory.flatMap(row => {
                const source = bySource.get(row.controlId);
                if (!source) return [];
                const current = annualMappings(row.definition);
                const riskIds = new Set(current.risks.map(risk => risk.riskId));
                const articleIds = new Set(current.articles);
                const risks = groups.has('RISKS') ? source.risks.filter(risk => !riskIds.has(risk.riskId)) : [];
                const articles = groups.has('REGULATIONS') ? source.articles.filter(id => !articleIds.has(id)) : [];
                if (!risks.length && !articles.length) return [];
                return [{ id: row.id, definition: {
                    ...(row.definition as Prisma.InputJsonObject),
                    riskIds: [...riskIds, ...risks.map(risk => risk.riskId)],
                    riskMappings: [...current.risks, ...risks].map(risk => ({ ...risk })),
                    regulationArticleIds: [...articleIds, ...articles],
                } }];
            }) : [];

            const organization = groups.has('ORGANIZATION') ? await loadOrganization(tx, sourceYear) : null;
            const counts = {
                inventory: inventory.length, existingInventory: sourceInventory.filter(row => existing.has(row.controlId)).length,
                parameters: parameters.length, team: team.length, draftRows: draftRows.length,
                organization: organization ? organization.gmys.length + organization.directorates.length + organization.orgUnits.length : 0,
                mappings: mappings.length,
            };
            if (preview) return { ...counts, preview };
            if (organization) {
                const definition = organization as unknown as Prisma.InputJsonObject;
                await tx.planningOrganizationYear.upsert({
                    where: { year: targetYear }, create: { year: targetYear, definition }, update: { definition },
                });
            }
            for (const change of mappings) {
                await tx.controlInventoryYear.update({ where: { id: change.id }, data: { definition: change.definition } });
            }
            if (inventory.length) counts.inventory = (await tx.controlInventoryYear.createMany({ data: inventory, skipDuplicates: true })).count;
            if (parameters.length) counts.parameters = (await tx.planningParameter.createMany({ data: parameters, skipDuplicates: true })).count;
            if (team.length) counts.team = (await tx.planningTeamMember.createMany({ data: team, skipDuplicates: true })).count;
            if (draftRows.length) {
                const draft = targetDraft
                    ? await tx.annualPlanDraft.update({
                        where: { id: targetDraft.id, revision: targetDraft.revision, status: targetDraft.status },
                        data: { revision: { increment: 1 }, updatedById: userId, status: 'OPEN' },
                    })
                    : await tx.annualPlanDraft.create({ data: { year: targetYear, updatedById: userId, revision: 1 } });
                counts.draftRows = (await tx.annualPlanDraftItem.createMany({
                    data: draftRows.map(row => ({ ...row, draftId: draft.id })), skipDuplicates: true,
                })).count;
                await syncDraftOccurrences(tx, draft.id, draftRows.map(row => row.controlId));
            }
            await tx.auditLog.create({
                data: { userId, action: 'PLANNING_YEAR_TRANSFER', entityType: 'PlanningYear', entityId: String(targetYear),
                    newValue: { sourceYear, targetYear, groups: [...groups], ...counts } },
            });
            return { ...counts, preview };
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    }

    // ─────────────────────────────── ekip ve kapasite

    async listTeam(year: number) {
        const members = await this.prisma.planningTeamMember.findMany({
            where: { year },
            include: { user: { select: { id: true, firstName: true, lastName: true, email: true, isActive: true, deletedAt: true, department: true, role: { select: { name: true } } } } },
        });
        return members.sort((a, b) => `${a.user.firstName} ${a.user.lastName}`.localeCompare(`${b.user.firstName} ${b.user.lastName}`, 'tr'));
    }

    private async assertYearOpen(year: number, db: any) {
        const y = await db.planningYear.findUnique({ where: { year } });
        if (y?.status === 'ARCHIVED') throw new BadRequestException(`${year} planlama yılı arşivlenmiştir; ekip değiştirilemez.`);
    }

    async upsertTeamMember(year: number, dto: TeamMemberDto, userId: string) {
        return this.prisma.$transaction(async (tx) => {
            await this.params.ensureYear(year, userId, tx);
            await this.assertYearOpen(year, tx);
            const user = await tx.user.findUnique({ where: { id: dto.userId }, select: { id: true, isActive: true, deletedAt: true } });
            if (!user || user.deletedAt) throw new BadRequestException('Geçersiz kullanıcı: seçilen kullanıcı bulunamadı');
            if (!user.isActive && dto.isActive !== false) throw new BadRequestException('Pasif kullanıcı aktif ekip üyesi olarak eklenemez');
            const old = await tx.planningTeamMember.findUnique({ where: { year_userId: { year, userId: dto.userId } } });
            const data = {
                isActive: dto.isActive ?? old?.isActive ?? true, roleTitle: dto.roleTitle ?? old?.roleTitle ?? null,
                dailyHours: dto.dailyHours !== undefined ? dto.dailyHours : old?.dailyHours ?? null,
                leaveDays: dto.leaveDays !== undefined ? dto.leaveDays : old?.leaveDays ?? null,
                trainingDays: dto.trainingDays !== undefined ? dto.trainingDays : old?.trainingDays ?? null,
                meetingRate: dto.meetingRate !== undefined ? dto.meetingRate : old?.meetingRate ?? null,
                adminRate: dto.adminRate !== undefined ? dto.adminRate : old?.adminRate ?? null,
                otherRate: dto.otherRate !== undefined ? dto.otherRate : old?.otherRate ?? null,
                reserveRate: dto.reserveRate !== undefined ? dto.reserveRate : old?.reserveRate ?? null,
                expertiseCodes: dto.expertiseCodes ?? old?.expertiseCodes ?? [], areaCodes: dto.areaCodes ?? old?.areaCodes ?? [],
                note: dto.note !== undefined ? dto.note : old?.note ?? null,
            };
            const rates = [data.meetingRate, data.adminRate, data.otherRate, data.reserveRate].map((x) => x ?? 0);
            if (rates.reduce((a, b) => a + b, 0) > 1) throw new BadRequestException('Toplantı, idari, diğer ve rezerv oranlarının toplamı %100\'ü aşamaz');
            const saved = old
                ? await tx.planningTeamMember.update({ where: { id: old.id }, data })
                : await tx.planningTeamMember.create({ data: { ...data, year, userId: dto.userId } });
            await tx.auditLog.create({
                data: { userId, action: old ? 'PLANNING_TEAM_UPDATE' : 'PLANNING_TEAM_ADD', entityType: 'PlanningTeamMember', entityId: saved.id, oldValue: (old as any) ?? undefined, newValue: saved as any },
            });
            return saved;
        });
    }

    async removeTeamMember(id: string, userId: string) {
        return this.prisma.$transaction(async (tx) => {
            const old = await tx.planningTeamMember.findUnique({ where: { id } });
            if (!old) throw new NotFoundException('Ekip kaydı bulunamadı');
            await this.assertYearOpen(old.year, tx);
            await tx.planningTeamMember.delete({ where: { id } });
            await tx.auditLog.create({ data: { userId, action: 'PLANNING_TEAM_REMOVE', entityType: 'PlanningTeamMember', entityId: id, oldValue: old as any } });
            return { deleted: true };
        });
    }

    // ─────────────────────────────── birimler

    async listOrgUnits() {
        return this.prisma.orgUnit.findMany({ orderBy: [{ directorateId: 'asc' }, { name: 'asc' }], include: { directorate: { select: { id: true, name: true, gmyId: true } }, _count: { select: { controls: true } } } });
    }

    async createOrgUnit(dto: OrgUnitDto, userId: string) {
        return this.prisma.$transaction(async (tx) => {
            const dir = await tx.directorate.findUnique({ where: { id: dto.directorateId }, select: { id: true } });
            if (!dir) throw new BadRequestException('Geçersiz direktörlük: seçilen direktörlük bulunamadı');
            const dup = await tx.orgUnit.findFirst({ where: { OR: [{ directorateId: dto.directorateId, name: dto.name }, ...(dto.code ? [{ code: dto.code }] : [])] } });
            if (dup) throw new ConflictException('Aynı ad veya kodla birim zaten var');
            const u = await tx.orgUnit.create({ data: { name: dto.name, code: dto.code || null, directorateId: dto.directorateId, isActive: dto.isActive ?? true } });
            await tx.auditLog.create({ data: { userId, action: 'ORG_UNIT_CREATE', entityType: 'OrgUnit', entityId: u.id, newValue: u as any } });
            return u;
        });
    }

    async updateOrgUnit(id: string, dto: UpdateOrgUnitDto, userId: string) {
        return this.prisma.$transaction(async (tx) => {
            const old = await tx.orgUnit.findUnique({ where: { id } });
            if (!old) throw new NotFoundException('Birim bulunamadı');
            if (dto.code && dto.code !== old.code && await tx.orgUnit.findUnique({ where: { code: dto.code } })) throw new ConflictException('Bu birim kodu kullanılıyor');
            const u = await tx.orgUnit.update({ where: { id }, data: { name: dto.name ?? old.name, code: dto.code ?? old.code, isActive: dto.isActive ?? old.isActive } });
            await tx.auditLog.create({ data: { userId, action: 'ORG_UNIT_UPDATE', entityType: 'OrgUnit', entityId: id, oldValue: old as any, newValue: u as any } });
            return u;
        });
    }

    // ─────────────────────────────── optimizasyon grupları

    async listOptGroups() {
        return this.prisma.controlOptimizationGroup.findMany({ orderBy: { code: 'asc' }, include: { controls: { where: { deletedAt: null }, select: { id: true, controlId: true, name: true } } } });
    }

    async saveOptGroup(id: string | null, dto: OptimizationGroupDto, userId: string) {
        return this.prisma.$transaction(async (tx) => {
            const old = id ? await tx.controlOptimizationGroup.findUnique({ where: { id }, include: { controls: { select: { id: true } } } }) : null;
            if (id && !old) throw new NotFoundException('Optimizasyon grubu bulunamadı');
            const dup = await tx.controlOptimizationGroup.findUnique({ where: { code: dto.code } });
            if (dup && dup.id !== id) throw new ConflictException(`“${dto.code}” kodlu grup zaten var`);
            if (dto.controlIds?.length) {
                const n = await tx.control.count({ where: { id: { in: dto.controlIds }, deletedAt: null } });
                if (n !== new Set(dto.controlIds).size) throw new BadRequestException('Geçersiz kontrol: seçilen kontrollerden bazıları bulunamadı');
            }
            const data = { code: dto.code, name: dto.name, currentState: dto.currentState ?? null, opportunity: dto.opportunity ?? null, proposal: dto.proposal ?? null,
                synergyRate: dto.synergyRate, difficulty: dto.difficulty ?? null, dependency: dto.dependency ?? null, isActive: dto.isActive ?? true };
            const g = old ? await tx.controlOptimizationGroup.update({ where: { id: old.id }, data }) : await tx.controlOptimizationGroup.create({ data });
            if (dto.controlIds) {
                await tx.control.updateMany({ where: { optimizationGroupId: g.id, id: { notIn: dto.controlIds } }, data: { optimizationGroupId: null } });
                if (dto.controlIds.length) await tx.control.updateMany({ where: { id: { in: dto.controlIds } }, data: { optimizationGroupId: g.id } });
            }
            await tx.auditLog.create({
                data: { userId, action: old ? 'OPT_GROUP_UPDATE' : 'OPT_GROUP_CREATE', entityType: 'ControlOptimizationGroup', entityId: g.id,
                    oldValue: old ? ({ ...old, controls: old.controls.map((c) => c.id) } as any) : undefined, newValue: { ...g, controlIds: dto.controlIds ?? null } as any },
            });
            return g;
        });
    }
}
