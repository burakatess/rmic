import { Transform, Type } from 'class-transformer';
import {
    IsArray, IsBoolean, IsDateString, IsEnum, IsIn, IsInt, IsNumber, IsOptional, IsString,
    ArrayMaxSize, IsNotEmpty, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested,
} from 'class-validator';
import { ControlFrequency } from '@prisma/client';

const toStringArray = ({ value }: { value: unknown }) => {
    if (value === undefined || value === null || value === '') return undefined;
    return Array.isArray(value) ? value : [value];
};

/** Kapsam tablosu: birden çok yıl için kontrol × yıl kapsam durumu (sayfa yenilenmeden işaretleme). */
export class AnnualPlanScopeMatrixQueryDto {
    @IsOptional() @IsIn(['MINE', 'UNIT', 'ORG']) scope?: 'MINE' | 'UNIT' | 'ORG';
    @IsOptional() @Transform(toStringArray) @IsArray() @IsString({ each: true }) directorateId?: string[];
    @Transform(toStringArray) @IsArray() @ArrayMaxSize(5) @Type(() => Number) @IsInt({ each: true }) @Min(2000, { each: true }) @Max(2100, { each: true }) years: number[];
    @Transform(toStringArray) @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) controlIds: string[];
}

export class AnnualPlanWorkspaceQueryDto {
    @IsOptional() @IsIn(['MINE', 'UNIT', 'ORG']) scope?: 'MINE' | 'UNIT' | 'ORG';
    @IsOptional() @Transform(toStringArray) @IsArray() @IsString({ each: true }) directorateId?: string[];

    @IsOptional() @IsString() @MaxLength(200) search?: string;
    @IsOptional() @IsString() ownerId?: string;
    @IsOptional() @IsEnum(ControlFrequency) frequency?: ControlFrequency;
    @IsOptional() @IsIn(['IN_SCOPE', 'OUT_OF_SCOPE']) scopeFilter?: 'IN_SCOPE' | 'OUT_OF_SCOPE';
    @IsOptional() @Transform(({ value }) => value === 'true' || value === true) @IsBoolean() missingSchedule?: boolean;
    @IsOptional() @Transform(({ value }) => value === 'true' || value === true) @IsBoolean() changedInDraft?: boolean;
    @IsOptional() @Transform(({ value }) => value === 'true' || value === true) @IsBoolean() assignmentIncomplete?: boolean;

    @IsOptional() @Transform(({ value }) => value === 'true' || value === true) @IsBoolean() allMatching?: boolean;
    @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
    @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) pageSize?: number;
}

export class PlanMonthAssignmentDto {
    @IsInt() @Min(1) @Max(12) month: number;
    @IsString() @IsNotEmpty() @MaxLength(100) assigneeId: string;
    @IsString() @IsNotEmpty() @MaxLength(100) secondControllerId: string;
}

export class AnnualPlanDraftItemPatchDto {
    @IsString() controlId: string;
    @IsBoolean() inScope: boolean;
    @IsOptional() @IsString() @MinLength(10) @MaxLength(1000)
    retrospectiveReason?: string | null;
    @IsOptional() @IsArray() @ArrayMaxSize(12)
    @ValidateNested({ each: true }) @Type(() => PlanMonthAssignmentDto)
    monthAssignments?: PlanMonthAssignmentDto[];
    @IsOptional() @IsEnum(ControlFrequency) frequency?: ControlFrequency;
    @IsOptional() @IsInt() @Min(1) @Max(12) referenceMonth?: number;
    @IsOptional() @IsArray() @IsString({ each: true }) selectedMonths?: string[];
    @IsOptional() @IsDateString() controlDate?: string;
    @IsOptional() @IsString() @MaxLength(2000) reason?: string;
    // Not: EmptyToUndefined KULLANILMAZ — '' "atamayı temizle" demek.
    @IsOptional() @IsString() assigneeId?: string;
    @IsOptional() @IsString() secondControllerId?: string;

    // ── BTİK yıla özel planlama değerleri (2026-12). null = alanı temizle (kontrol varsayılanına dön).
    @IsOptional() @ValidateIf((_o, v) => v !== null) @IsInt() @Min(1) @Max(10) technicalDepth?: number | null;
    @IsOptional() @ValidateIf((_o, v) => v !== null) @IsNumber() @Min(0) @Max(500) prepHours?: number | null;
    @IsOptional() @ValidateIf((_o, v) => v !== null) @IsNumber() @Min(0) @Max(500) execHours?: number | null;
    @IsOptional() @ValidateIf((_o, v) => v !== null) @IsNumber() @Min(0) @Max(500) evalHours?: number | null;
    @IsOptional() @ValidateIf((_o, v) => v !== null) @IsNumber() @Min(0) @Max(500) secondReviewHours?: number | null;
    @IsOptional() @ValidateIf((_o, v) => v !== null) @IsBoolean() secondReviewRequired?: boolean | null;
    @IsOptional() @ValidateIf((_o, v) => v !== null) @IsString() @MaxLength(40) priorityCode?: string | null;
    @IsOptional() @ValidateIf((_o, v) => v !== null) @IsDateString() plannedStartDate?: string | null;
    @IsOptional() @ValidateIf((_o, v) => v !== null) @IsDateString() plannedEndDate?: string | null;
    @IsOptional() @ValidateIf((_o, v) => v !== null) @IsString() @MaxLength(1000) planningNote?: string | null;
}

export class SaveDraftItemsDto {
    @IsInt() expectedRevision: number;
    @IsArray() @ValidateNested({ each: true }) @Type(() => AnnualPlanDraftItemPatchDto) items: AnnualPlanDraftItemPatchDto[];
}

export class BulkDraftActionDto {
    @IsArray() @IsString({ each: true }) controlIds: string[];
    @IsIn(['ADD', 'REMOVE', 'ASSIGN']) action: 'ADD' | 'REMOVE' | 'ASSIGN';
    @IsOptional() @IsEnum(ControlFrequency) frequency?: ControlFrequency;
    @IsOptional() @IsArray() @IsString({ each: true }) selectedMonths?: string[];
    // ── ASSIGN aksiyonu için ──
    @IsOptional() @IsString() assigneeId?: string;
    @IsOptional() @IsString() secondControllerId?: string;
    @IsOptional() @IsBoolean() onlyMissing?: boolean;
    @IsOptional() @IsBoolean() dryRun?: boolean;
    @IsInt() expectedRevision: number;
}

export class EligibleControllersQueryDto {
    @IsOptional() @IsString() controlId?: string;
    @IsIn(['assignee', 'secondController']) role: 'assignee' | 'secondController';
}

export class AnnualPlanAssignmentDecisionDto {
    @IsString() @IsNotEmpty() @MaxLength(100) controlId: string;
    @IsString() @IsNotEmpty() @MaxLength(100) taskId: string;
    @IsIn(['REASSIGN', 'KEEP']) action: 'REASSIGN' | 'KEEP';
}

export class PlanApplySelectionDto {
    @IsOptional() @IsArray() @ArrayMaxSize(1000) @IsString({ each: true }) @MaxLength(100, { each: true })
    controlIds?: string[];
}

export class PlanPreviewDto extends PlanApplySelectionDto {
    @IsOptional() @IsInt() expectedRevision?: number;
}

export class ApplyPlanDto extends PlanApplySelectionDto {
    @IsInt() expectedRevision: number;
    @IsOptional() @IsArray() @ArrayMaxSize(10000)
    @ValidateNested({ each: true }) @Type(() => AnnualPlanAssignmentDecisionDto)
    assignmentDecisions?: AnnualPlanAssignmentDecisionDto[];
}

export class AnnualPlanTransitionDto {
    @IsInt() expectedRevision: number;
    @IsOptional() @IsString() @MaxLength(2000) note?: string;
    @IsOptional() @IsArray() @ArrayMaxSize(10000)
    @ValidateNested({ each: true }) @Type(() => AnnualPlanAssignmentDecisionDto)
    assignmentDecisions?: AnnualPlanAssignmentDecisionDto[];
}

export class AnnualPlanDecisionDto {
    @IsInt() expectedRevision: number;
    @IsOptional() @IsString() @MaxLength(2000) note?: string;
}

// Madde 18: "Önceki Yıldan Kopyala" ekranında üç BAĞIMSIZ seçenek — atamaları
// kopyalama varsayılan KAPALI.
export class CopyFromYearDto {
    @IsOptional() @IsBoolean() copyScope?: boolean;
    @IsOptional() @IsBoolean() copyCalendar?: boolean;
    @IsOptional() @IsBoolean() copyAssignments?: boolean;
}
