import { Injectable, NotFoundException, BadRequestException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../../prisma';
import { AuditsService } from '../audits/audits.service';
import { projectActionStatus } from '../../common/workflow/workflow-projection';
import { overdueActionWhere } from '../../common/util/metric-definitions';
import { parseMultiValue, personFieldWhere } from '../../common/util/person-filter';
import { parsePaging, safeOrderBy } from '../../common/util/list-query';
import { Prisma } from '@prisma/client';
const APPROVAL_STATES = new Set(['TASLAK', 'ONAY_BEKLIYOR', 'ONAYLANDI', 'REDDEDILDI']);

const normalizeRole = (r?: string): string =>
    ({ ADMIN: 'SYSTEM_ADMIN', RISK_MANAGER: 'RISK_CONTROL_MANAGER', CONTROL_OWNER: 'AUDITEE' }[r ?? ''] ?? r ?? '');

@Injectable()
export class ActionsService {
    constructor(
        private prisma: PrismaService,
        private audits: AuditsService,
    ) { }

    /**
     * Aksiyon var mı + oturum sahibi bu aksiyonu değiştirebilir mi?
     * AUDITEE (denetlenen) yalnızca KENDİ sahip olduğu aksiyonu güncelleyebilir/
     * tamamlayabilir/uzatabilir — başka bir kullanıcının aksiyonuna dokunamaz
     * (Madde 2, nesne bazlı yetkilendirme). Diğer roller mevcut RBAC ile sınırlı.
     */
    private async loadActionForMutation(id: string, userId: string, role?: string) {
        const action = await this.prisma.action.findUnique({ where: { id } });
        if (!action) throw new NotFoundException('Aksiyon bulunamadı');
        if (normalizeRole(role) === 'AUDITEE' && action.ownerId !== userId) {
            throw new ForbiddenException('Yalnızca kendi sorumluluğunuzdaki aksiyonu değiştirebilirsiniz');
        }
        return action;
    }

    async findAll(query: any, currentUserId?: string, scope?: Prisma.ActionWhereInput | null) {
        const { search, ownerId, ownerIds, status, source, riskId, findingId, sortBy, sortOrder, overdue, dueMonth } = query;
        const { page, limit, skip } = parsePaging(query, 20);
        const where: any = {};
        if (search) {
            where.OR = [
                { description: { contains: search, mode: 'insensitive' } },
                { actionId: { contains: search, mode: 'insensitive' } },
            ];
        }
        const ownerFilter = personFieldWhere('ownerId', ownerIds || ownerId, currentUserId);
        if (ownerFilter) where.AND = [...(where.AND || []), ownerFilter];
        if (status) {
            const statuses = parseMultiValue(status);
            where.status = statuses.length > 1 ? { in: statuses } : statuses[0];
        }
        if (overdue === 'true') {
            // Gecikme kuralı tek kaynaktan (metric-definitions.ts): onaylı, silinmemiş, sonuçlanmamış, termini geçmiş.
            where.AND = [...(where.AND || []), overdueActionWhere()];
        } else if (/^\d{4}-\d{2}$/.test(dueMonth || '')) {
            const [year, month] = dueMonth.split('-').map(Number);
            where.dueDate = { gte: new Date(year, month - 1, 1), lt: new Date(year, month, 1) };
        }
        // Maker-checker: onay durumu beyaz listeyle; "awaitingMe" = ikinci kontrolcüsü olduğum onay bekleyenler.
        if (query.approvalState) {
            const states = parseMultiValue(query.approvalState).filter((s: string) => APPROVAL_STATES.has(s));
            if (states.length) where.approvalState = { in: states };
        }
        if (query.awaitingMe === 'true' && currentUserId) {
            where.AND = [...(where.AND || []), {
                secondControllerId: currentUserId, deletedAt: null,
                OR: [{ approvalState: 'ONAY_BEKLIYOR' }, { deletionRequestedAt: { not: null } }],
            }];
        }
        if (source) where.source = source;
        if (riskId) where.riskId = riskId;
        if (findingId) where.findingId = findingId;
        if (scope) where.AND = [...(where.AND || []), scope];

        const [actions, total, overdueCount] = await Promise.all([
            this.prisma.action.findMany({
                where,
                include: {
                    owner: { select: { id: true, firstName: true, lastName: true, email: true } },
                    risk: { select: { id: true, riskId: true, name: true } },
                    finding: { select: { id: true, findingId: true, description: true } },
                    followUps: { where: { deletedAt: null, status: { not: 'IPTAL' } }, select: { id: true, followUpId: true, status: true, approvalStatus: true }, orderBy: { createdAt: 'desc' }, take: 1 },
                    effectivenessReview: true,
                },
                skip,
                take: limit,
                orderBy: safeOrderBy(sortBy, sortOrder, Prisma.ActionScalarFieldEnum, 'dueDate', 'asc'),
            }),
            this.prisma.action.count({ where }),
            // KPI "Gecikmiş": mevcut süzgeçler altında TÜM sonuçtaki gecikmiş sayısı (yalnız açık sayfa değil).
            this.prisma.action.count({ where: { AND: [where, overdueActionWhere()] } }),
        ]);

        const now = new Date();
        const actionsWithOverdue = actions.map((action) => {
            const projection = projectActionStatus(action.status, action.dueDate, now, action.approvalState);
            return { ...action, ...projection, isOverdue: projection.timingStatus === 'GECIKMIS' };
        });

        return { data: actionsWithOverdue, pagination: { total, page, limit, totalPages: Math.ceil(total / limit) }, summary: { overdueCount } };
    }

    async findingIdOf(id: string): Promise<string | null> {
        const a = await this.prisma.action.findUnique({ where: { id }, select: { findingId: true } });
        if (!a) throw new NotFoundException('Aksiyon bulunamadı');
        return a.findingId;
    }

    async findOne(id: string) {
        const action = await this.prisma.action.findUnique({
            where: { id },
            include: {
                owner: { select: { id: true, firstName: true, lastName: true, email: true } },
                risk: true,
                finding: { include: { control: true } },
                effectivenessReview: true,
                firstController: { select: { id: true, firstName: true, lastName: true } },
                secondController: { select: { id: true, firstName: true, lastName: true } },
                // Aksiyonun takip çalışmaları (onaydan sonra oluşur; silinenler dahil, tarihçe için).
                followUps: {
                    select: {
                        id: true, followUpId: true, status: true, approvalStatus: true, result: true, plannedDate: true, testDate: true,
                        deletedAt: true, deletionRequestedAt: true, createdAt: true,
                        assigneeId: true, secondControllerId: true,
                    },
                    orderBy: { createdAt: 'asc' },
                },
            },
        });
        if (!action) throw new NotFoundException(`Action with ID ${id} not found`);
        const projection = projectActionStatus(action.status, action.dueDate, new Date(), action.approvalState);
        return { ...action, ...projection, isOverdue: projection.timingStatus === 'GECIKMIS' };
    }

    async getRelations(id: string) {
        const action = await this.prisma.action.findUnique({
            where: { id },
            include: {
                owner: { select: { id: true, firstName: true, lastName: true } },
                risk: { select: { id: true, riskId: true, name: true, status: true, residualRiskScore: true } },
                finding: {
                    include: {
                        control: { select: { id: true, controlId: true, name: true, effectivenessStatus: true, type: true } },
                    },
                },
            },
        });
        if (!action) throw new NotFoundException(`Action with ID ${id} not found`);

        // Build risks: direct risk + risks via finding's control
        const risks: any[] = [];
        if (action.risk) {
            risks.push(action.risk);
        }
        if (action.finding?.control) {
            const controlRiskMappings = await this.prisma.controlRiskMapping.findMany({
                where: { controlId: action.finding.control.id },
                include: {
                    risk: { select: { id: true, riskId: true, name: true, status: true, residualRiskScore: true } },
                },
            });
            for (const m of controlRiskMappings) {
                if (!risks.find(r => r.id === m.risk.id)) {
                    risks.push(m.risk);
                }
            }
        }

        // Controls: from finding's control
        const controls = action.finding?.control ? [action.finding.control] : [];

        // Findings: the finding linked to this action
        const findings = action.finding
            ? [{ id: action.finding.id, findingId: action.finding.findingId, description: action.finding.description, status: action.finding.status, severity: action.finding.severity }]
            : [];

        return {
            action: {
                id: action.id,
                actionId: action.actionId,
                description: action.description,
                status: action.status,
                dueDate: action.dueDate,
                owner: action.owner,
            },
            risks,
            controls,
            findings,
        };
    }

    /** Manuel aksiyon planı (bulgudan bağımsız) — ortak domain servisi (AuditsService). */
    async createManual(data: any, userId: string) {
        return this.audits.createManualAction(data, userId);
    }

    /** Manuel aksiyon taslağı düzenleme: yalnız bulgusuz aksiyonda; maker-checker kuralları updateAction'da. */
    async updateManual(id: string, data: any, userId: string) {
        const a = await this.prisma.action.findUnique({ where: { id }, select: { findingId: true } });
        if (!a) throw new NotFoundException('Aksiyon bulunamadı');
        if (a.findingId) throw new BadRequestException('Bulgu kaynaklı aksiyon bulgu ekranından düzenlenir.');
        return this.audits.updateAction(null, id, data, userId);
    }

    async create(data: any, userId: string) {
        // Veri modeli: Action.findingId ZORUNLU. `/actions` ve `/findings/:id/actions`
        // aynı ortak domain kuralından geçer (Madde 2). Yalnız riske bağlı, findingId
        // olmayan aksiyon veri modelinde temsil edilemez.
        if (!data.findingId) {
            throw new BadRequestException('Aksiyon bir bulguya bağlı olmalıdır (findingId zorunlu).');
        }
        const findingExists = await this.prisma.finding.findUnique({ where: { id: data.findingId }, select: { id: true } });
        if (!findingExists) throw new BadRequestException('Geçersiz bulgu: seçilen bulgu bulunamadı');
        if (data.controlId) {
            const controlExists = await this.prisma.control.findUnique({ where: { id: data.controlId }, select: { id: true } });
            if (!controlExists) throw new BadRequestException('Geçersiz kontrol: seçilen kontrol bulunamadı');
        }

        // ORTAK domain servisi — otomatik takip, hedef tarih, atomik audit.
        return this.audits.createAction(data.findingId, {
            description: data.description,
            ownerId: data.ownerId || userId,
            responsibleDepartment: data.responsibleDepartment,
            dueDate: data.dueDate,
            notes: data.notes,
            status: data.status,
        }, userId);
    }

    async update(id: string, data: any, userId: string, role?: string) {
        const action = await this.loadActionForMutation(id, userId, role);
        // Aksiyon sorumlusu (AUDITEE) aksiyonu yeniden tanımlayamaz: sorumlu, termin ve tanım
        // İKS'nindir. Termin değişikliği gerekçeli süre uzatma (extend) ile yapılır.
        if (normalizeRole(role) === 'AUDITEE') {
            const changed = [
                data.ownerId !== undefined && data.ownerId !== action.ownerId,
                data.description !== undefined && data.description !== action.description,
                data.dueDate !== undefined && new Date(data.dueDate).getTime() !== action.dueDate?.getTime(),
            ].some(Boolean);
            if (changed) {
                throw new ForbiddenException('Aksiyon sorumlusu yalnız not ve ilerleme bilgisini güncelleyebilir; termin için süre uzatma talebi kullanın.');
            }
        }
        // findingId/riskId/controlId genel update ile DEĞİŞTİRİLEMEZ (whitelist).
        // Tüm aksiyonlar bir bulguya bağlıdır → ORTAK domain servisine delege (Madde 2).
        return this.audits.updateAction(action.findingId, id, {
            description: data.description,
            ownerId: data.ownerId,
            dueDate: data.dueDate,
            status: data.status,
            notes: data.notes,
        }, userId, { progress: true }); // ilerleme notu/durumu onaylı aksiyonda da güncellenir
    }

    async delete(id: string, userId: string, reason: string) {
        const action = await this.prisma.action.findUnique({ where: { id } });
        if (!action) throw new NotFoundException('Aksiyon bulunamadı');
        return this.audits.deleteAction(action.findingId, id, userId, reason);
    }

    async complete(id: string, data: { evidenceIds?: string[] }, userId: string, role?: string) {
        const action = await this.loadActionForMutation(id, userId, role);
        if (action.status === 'KAPATILDI' || action.status === 'CLOSED') {
            throw new BadRequestException('Onaylı biçimde kapatılmış aksiyon yeniden tamamlanamaz.');
        }
        if (action.status === 'IPTAL') throw new BadRequestException('İptal edilmiş aksiyon tamamlanamaz.');
        // Aksiyon planı 2. kontrolcü onayından geçmeden uygulanmış sayılamaz (arayüz canComplete ile aynı kural).
        if (action.approvalState !== 'ONAYLANDI') {
            throw new BadRequestException('Aksiyon planı henüz onaylanmadı; önce onaya gönderilip onaylanmalı, sonra tamamlanabilir.');
        }
        const evidenceIds = data.evidenceIds ?? [];
        // "Tamamlandı" — ONAYLI KAPANIŞ DEĞİL. Bulgu kapanışı yalnızca takip
        // onayından geçer (checkAndCloseFindinIfAllActionsClosed KAPATILDI arar).
        return this.prisma.$transaction(async (tx) => {
            if (evidenceIds.length) {
                const linked = await tx.actionAttachment.count({ where: { actionId: id, id: { in: evidenceIds } } });
                if (linked !== evidenceIds.length) throw new BadRequestException('Kanıtlardan biri bu aksiyona bağlı değil veya erişilebilir değil.');
            }
            const updated = await tx.action.update({
                where: { id }, data: { status: 'COMPLETED', completedAt: new Date() },
            });
            await tx.auditLog.create({
                data: { userId, action: 'COMPLETE', entityType: 'Action', entityId: id, oldValue: action, newValue: { ...updated, evidenceIds } },
            });
            return updated;
        });
    }

    async extend(id: string, data: { newDueDate: string; reason: string }, userId: string, role?: string) {
        const action = await this.loadActionForMutation(id, userId, role);
        if (!data.reason) throw new BadRequestException('Termin uzatma gerekçesi zorunludur.');
        if (!data.newDueDate || isNaN(new Date(data.newDueDate).getTime())) {
            throw new BadRequestException('Geçerli bir yeni termin (newDueDate) zorunludur.');
        }
        // Uzatma terimi ileri taşımadır: yeni termin mevcut terminden sonra olmalı (geriye çekme tanım değişikliğidir).
        if (action.dueDate && String(data.newDueDate).slice(0, 10) <= action.dueDate.toISOString().slice(0, 10)) {
            throw new BadRequestException('Yeni termin mevcut terminden sonra olmalıdır.');
        }

        // ORTAK domain servisi — termin değişimi takip planını ve bulgu hedef
        // tarihini de günceller (Madde 2).
        return this.audits.updateAction(action.findingId, id, {
            dueDate: data.newDueDate,
            extensionReason: data.reason,
            extensionApproved: false,
        }, userId, { extension: true });
    }

    async createEffectivenessReview(id: string, data: any, userId: string) {
        // CRITICAL: Closing action does NOT mean risk reduction
        // Risk reduction must be calculated and approved

        const action = await this.findOne(id);

        return this.prisma.$transaction(async (tx) => {
            const review = await tx.effectivenessReview.create({
                data: {
                    actionId: id,
                    riskScoreBefore: data.riskScoreBefore,
                    riskScoreAfter: data.riskScoreAfter,
                    controlEffectiveness: data.controlEffectiveness,
                    isEffective: data.isEffective,
                    reviewedBy: userId,
                    notes: data.notes,
                },
            });

            // Update action status
            await tx.action.update({
                where: { id },
                data: { status: data.isEffective ? 'CLOSED' : 'COMPLETED' },
            });

            await tx.auditLog.create({
                data: { userId, action: 'EFFECTIVENESS_REVIEW', entityType: 'Action', entityId: id, newValue: review },
            });

            return review;
        });
    }

    async approveEffectivenessReview(id: string, userId: string) {
        return this.prisma.$transaction(async (tx) => {
            const review = await tx.effectivenessReview.update({
                where: { actionId: id },
                data: {
                    managementApproval: true,
                    approvedBy: userId,
                    approvedAt: new Date(),
                },
            });

            // If approved and effective, update the related risk's residual score
            const action = await this.findOne(id);
            if (review.isEffective && action.riskId) {
                await tx.risk.update({
                    where: { id: action.riskId },
                    data: {
                        residualRiskScore: review.riskScoreAfter,
                        isAboveAppetite: false, // Will be recalculated
                    },
                });
            }

            await tx.auditLog.create({
                data: { userId, action: 'APPROVAL', entityType: 'EffectivenessReview', entityId: review.id, newValue: review },
            });

            return review;
        });
    }
}
