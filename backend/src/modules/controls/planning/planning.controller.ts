import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard, RolesGuard } from '../../../common/guards';
import { CurrentUser, RequirePermissions, Roles } from '../../../common/decorators';
import { PlanningService } from './planning.service';
import { PlanningParamService } from './planning-param.service';
import { PlanningMasterService } from './planning-master.service';
import { PlanningImportService } from './planning-import.service';
import {
    AnalysisQueryDto, CompareQueryDto, CreatePlanningParamDto, CreatePlanningYearDto, HolidayDto, ImportRowsDto, OptimizationGroupDto, OrgUnitDto,
    ParamListQueryDto, PlanningYearStatusDto, PlanningYearTransferDto, SaveScenarioDto, ScenarioDto, SuggestAssignmentsDto, TeamMemberDto, UpdateHolidayDto, UpdateOrgUnitDto,
    UpdatePlanningParamDto, UpdatePlanningOrganizationDto,
} from './dto/planning.dto';
import { isCurrentPlanningParam, CURRENT_FIELDS, LINK_COLUMNS, CURRENT_PARAM_GROUPS, PLAN_STATUS_LABELS, TEMPLATE_VERSION, FREQUENCY_LABELS } from './planning-meta';
import { IsArray, IsString, ArrayMaxSize } from 'class-validator';
import { AnnualPlanDraftItemPatchDto } from '../dto/annual-plan.dto';

class ControlIdsDto {
    @IsArray() @ArrayMaxSize(1000) @IsString({ each: true }) controlIds: string[];
}

/**
 * Kontrol Yönetimi › BTİK yıllık planlama, kapasite ve analiz uçları.
 * Erişim Yıllık Plan ile aynı: SYSTEM_ADMIN / RISK_CONTROL_MANAGER + control:* (kapasite ve kişi bazlı iş yükü
 * kişisel veri içerdiğinden geniş okuma açılmadı). Rehber ve veri sözlüğü PlanningGuideController'da (control:view).
 * Literal yollar ControlsController'ın `:id` catch-all'ından ÖNCE kaydedilir (controls.module.ts).
 */
@ApiTags('Control Planning')
@ApiBearerAuth('JWT-Auth')
@Controller('controls/planning')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SYSTEM_ADMIN', 'RISK_CONTROL_MANAGER')
@RequirePermissions('control:*')
export class PlanningController {
    constructor(
        private planning: PlanningService,
        private params: PlanningParamService,
        private master: PlanningMasterService,
        private importer: PlanningImportService,
    ) { }

    // ── yıllar
    @Get('years') listYears() { return this.params.listYears(); }
    @Post('years') createYear(@Body() dto: CreatePlanningYearDto, @CurrentUser('id') userId: string) { return this.params.createYear(dto, userId); }
    @Patch('years/:year') setYearStatus(@Param('year', ParseIntPipe) year: number, @Body() dto: PlanningYearStatusDto, @CurrentUser('id') userId: string) {
        return this.params.setYearStatus(year, dto, userId);
    }

    @Post('years/transfer') transferYear(@Body() dto: PlanningYearTransferDto, @CurrentUser('id') userId: string) {
        return this.master.transferYear(dto, userId);
    }
    @Get('years/:year/transfers') transferHistory(@Param('year', ParseIntPipe) year: number) {
        return this.master.transferHistory(year);
    }

    // ── parametreler ve tatiller
    @Get('years/:year/params') async listParams(@Param('year', ParseIntPipe) year: number, @Query() q: ParamListQueryDto) {
        const set = await this.params.getParams(year);
        const lock = await this.params.lockState(year);
        return { ...set, params: set.params.filter(p => isCurrentPlanningParam(p) && (!q.group || p.group === q.group)), lock };
    }
    @Get('years/:year/params/usage') async paramUsage(@Param('year', ParseIntPipe) year: number, @Query('group') group: string, @Query('code') code: string) {
        return this.params.usage(year, String(group || ''), String(code || ''));
    }
    @Post('years/:year/params') createParam(@Param('year', ParseIntPipe) year: number, @Body() dto: CreatePlanningParamDto, @CurrentUser('id') userId: string) {
        return this.params.createParam(year, dto, userId);
    }
    @Patch('params/:id') updateParam(@Param('id') id: string, @Body() dto: UpdatePlanningParamDto, @CurrentUser('id') userId: string) { return this.params.updateParam(id, dto, userId); }
    @Delete('params/:id') deleteParam(@Param('id') id: string, @CurrentUser('id') userId: string) { return this.params.deleteParam(id, userId); }

    @Get('years/:year/holidays') listHolidays(@Param('year', ParseIntPipe) year: number) { return this.params.listHolidays(year); }
    @Post('holidays') createHoliday(@Body() dto: HolidayDto, @CurrentUser('id') userId: string) { return this.params.createHoliday(dto, userId); }
    @Patch('holidays/:id') updateHoliday(@Param('id') id: string, @Body() dto: UpdateHolidayDto, @CurrentUser('id') userId: string) { return this.params.updateHoliday(id, dto, userId); }
    @Delete('holidays/:id') deleteHoliday(@Param('id') id: string, @CurrentUser('id') userId: string) { return this.params.deleteHoliday(id, userId); }

    // ── ekip ve kapasite
    @Get('years/:year/team') listTeam(@Param('year', ParseIntPipe) year: number) { return this.master.listTeam(year); }
    @Put('years/:year/team') upsertTeam(@Param('year', ParseIntPipe) year: number, @Body() dto: TeamMemberDto, @CurrentUser('id') userId: string) {
        return this.master.upsertTeamMember(year, dto, userId);
    }
    @Delete('team/:id') removeTeam(@Param('id') id: string, @CurrentUser('id') userId: string) { return this.master.removeTeamMember(id, userId); }

    @Get('years/:year/organization') organization(@Param('year', ParseIntPipe) year: number, @Query('catalog') catalog?: string) {
        return this.master.yearOrganization(year, catalog === 'true');
    }
    @Put('years/:year/organization') updateOrganization(
        @Param('year', ParseIntPipe) year: number, @Body() dto: UpdatePlanningOrganizationDto, @CurrentUser('id') userId: string,
    ) {
        return this.master.updateYearOrganization(year, dto, userId);
    }

    // ── birimler ve optimizasyon grupları
    @Get('org-units') listOrgUnits() { return this.master.listOrgUnits(); }
    @Post('org-units') createOrgUnit(@Body() dto: OrgUnitDto, @CurrentUser('id') userId: string) { return this.master.createOrgUnit(dto, userId); }
    @Patch('org-units/:id') updateOrgUnit(@Param('id') id: string, @Body() dto: UpdateOrgUnitDto, @CurrentUser('id') userId: string) { return this.master.updateOrgUnit(id, dto, userId); }
    @Get('opt-groups') listOptGroups() { return this.master.listOptGroups(); }
    @Post('opt-groups') createOptGroup(@Body() dto: OptimizationGroupDto, @CurrentUser('id') userId: string) { return this.master.saveOptGroup(null, dto, userId); }
    @Patch('opt-groups/:id') updateOptGroup(@Param('id') id: string, @Body() dto: OptimizationGroupDto, @CurrentUser('id') userId: string) { return this.master.saveOptGroup(id, dto, userId); }

    // ── analiz (tüm ekranların ortak kaynağı)
    @Get(':year/analysis') analysis(@Param('year', ParseIntPipe) year: number, @Query() q: AnalysisQueryDto) { return this.planning.analysis(year, q.mode ?? 'plan'); }
    @Post(':year/calendar-preview') calendarPreview(@Param('year', ParseIntPipe) year: number, @Body() dto: AnnualPlanDraftItemPatchDto) {
        return this.planning.previewCalendarItem(year, dto);
    }
    @Get('compare') compare(@Query() q: CompareQueryDto) { return this.planning.compare(q.years); }
    @Post(':year/scenario') scenario(@Param('year', ParseIntPipe) year: number, @Body() dto: ScenarioDto) { return this.planning.runScenario(year, dto as any); }
    @Get(':year/scenarios') listScenarios(@Param('year', ParseIntPipe) year: number) { return this.importer.listScenarios(year); }
    @Post(':year/scenarios') saveScenario(@Param('year', ParseIntPipe) year: number, @Body() dto: SaveScenarioDto, @CurrentUser('id') userId: string) {
        return this.importer.saveScenario(year, dto, userId);
    }
    @Delete('scenarios/:id') deleteScenario(@Param('id') id: string, @CurrentUser('id') userId: string) { return this.importer.deleteScenario(id, userId); }
    @Post(':year/suggest-months') suggestMonths(@Param('year', ParseIntPipe) year: number, @Body() dto: ControlIdsDto) { return this.planning.suggestMonthsFor(year, dto.controlIds); }
    @Post(':year/suggest-assignments') suggestAssignments(@Param('year', ParseIntPipe) year: number, @Body() dto: SuggestAssignmentsDto) {
        return this.planning.suggestAssignmentsFor(year, dto.mode);
    }

    // ── import / export
    @Post('import') importRows(@Body() dto: ImportRowsDto, @CurrentUser('id') userId: string, @CurrentUser('permissions') permissions: string[]) {
        return this.importer.run(dto, userId, permissions ?? []);
    }
    @Get('import/jobs') importJobs() { return this.importer.listJobs(); }
    @Get('import/jobs/:id') importJob(@Param('id') id: string) { return this.importer.getJob(id); }
    @Get('export/inventory') exportInventory(@Query('year', new ParseIntPipe({ optional: true })) year?: number) { return this.importer.inventoryExport(year); }
    @Get(':year/template-reference') templateReference(@Param('year', ParseIntPipe) year: number) { return this.importer.templateReference(year); }
}

/** Kullanım Rehberi ve Veri Sözlüğü — kontrol modülünü görebilen herkes okuyabilir (kişisel veri yok). */
@ApiTags('Control Planning')
@ApiBearerAuth('JWT-Auth')
@Controller('controls/planning-guide')
@UseGuards(JwtAuthGuard)
@RequirePermissions('control:view')
export class PlanningGuideController {
    constructor(private params: PlanningParamService, private master: PlanningMasterService) { }

    /**
     * Kontrol formu için seçenekler (kod + ad): kontrol oluşturma/düzenleme yetkisi olan herkes (ör. AUDITOR)
     * sınıflandırma listelerine ihtiyaç duyar; kişisel veri veya kapasite bilgisi içermez.
     */
    @Get('options')
    async options(@Query('year') yearQ?: string) {
        const year = Number(yearQ) >= 2000 && Number(yearQ) <= 2100 ? Number(yearQ) : new Date().getFullYear();
        const set = await this.params.getParams(year);
        const groups = ['ALAN', 'ALTALAN', 'TUR', 'NITELIK', 'YONTEM', 'DERINLIK', 'SIKLIK'];
        const params = (set.params as any[]).filter((p) => groups.includes(p.group)).map((p) => ({ group: p.group, code: p.code, name: p.name, parentCode: p.parentCode, isActive: p.isActive,
            value: ['DERINLIK', 'SIKLIK'].includes(p.group) ? p.value : undefined }));
        const units = (await this.master.listOrgUnits()).map((u) => ({ id: u.id, name: u.name, directorateId: u.directorateId, isActive: u.isActive }));
        return { year, sourceYear: set.sourceYear, params, orgUnits: units };
    }

    @Get('dictionary')
    dictionary() {
        return { templateVersion: TEMPLATE_VERSION, fields: CURRENT_FIELDS, linkColumns: LINK_COLUMNS, paramGroups: CURRENT_PARAM_GROUPS, planStatuses: PLAN_STATUS_LABELS, frequencies: FREQUENCY_LABELS };
    }
}
