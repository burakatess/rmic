import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../prisma';
import { PlanningParamService } from './planning-param.service';
import { OptimizationGroupDto, OrgUnitDto, TeamMemberDto, UpdateOrgUnitDto } from './dto/planning.dto';

/**
 * Planlama ana verileri: ekip/kapasite profilleri (mevcut kullanıcılar — ayrı personel envanteri YOK),
 * birimler (direktörlük altı) ve optimizasyon grupları. Her yazma denetim kaydıyla aynı transaction'da.
 */
@Injectable()
export class PlanningMasterService {
    constructor(private prisma: PrismaService, private params: PlanningParamService) { }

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
