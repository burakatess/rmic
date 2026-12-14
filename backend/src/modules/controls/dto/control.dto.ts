import { IsNumber, ArrayMaxSize, Equals, IsBoolean, IsString, IsNotEmpty, IsOptional, IsEnum, IsArray, IsIn, IsDateString, IsInt, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { EmptyToUndefined } from '../../../common/decorators';

export enum ControlType { IT_GENERAL = 'IT_GENERAL', IT_APPLICATION = 'IT_APPLICATION', OPERATIONAL = 'OPERATIONAL', FINANCIAL = 'FINANCIAL', COMPLIANCE = 'COMPLIANCE', BT = 'BT', BT_DISI = 'BT_DISI' }
export enum ControlNature { PREVENTIVE = 'PREVENTIVE', DETECTIVE = 'DETECTIVE', CORRECTIVE = 'CORRECTIVE' }
export enum ControlAutomation { MANUAL = 'MANUAL', AUTOMATED = 'AUTOMATED', SEMI_AUTOMATED = 'SEMI_AUTOMATED' }
export enum ControlFrequency { DAILY = 'DAILY', WEEKLY = 'WEEKLY', MONTHLY = 'MONTHLY', QUARTERLY = 'QUARTERLY', SEMI_ANNUAL = 'SEMI_ANNUAL', ANNUAL = 'ANNUAL', AD_HOC = 'AD_HOC', BIMONTHLY = 'BIMONTHLY', FOUR_MONTHLY = 'FOUR_MONTHLY' }

export enum FindingTestStatusDto { BULGUSU_YOK = 'BULGUSU_YOK', BULGUSU_VAR = 'BULGUSU_VAR' }

export class CompleteControlTestDto {
    @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10000) actualHours?: number | null;
    @IsOptional() @IsEnum(FindingTestStatusDto) findingStatus?: FindingTestStatusDto;
    @IsOptional() @IsString() @MaxLength(10000) resultText?: string;
    @IsOptional() @IsString() @MaxLength(10000) evidenceSummary?: string;
    @IsOptional() @IsArray() @IsString({ each: true }) evidenceUrls?: string[];
    @IsOptional() @IsString() referencedFindingId?: string;

    @ValidateIf(o => !!o.referencedFindingId)
    @IsString() @MinLength(10) @MaxLength(5000)
    referenceReason?: string;

    @ValidateIf(o => !!o.referencedFindingId)
    @IsBoolean() @Equals(true)
    continuationConfirmed?: boolean;
}

/**
 * BTİK planlama nitelikleri (2026-12) — Kontrol Envanteri formu ve Excel importu. Kod alanları yıl bazlı
 * planlama parametrelerinde tanımlı olmalıdır (servis doğrular). null = alanı temizle.
 */
export class ControlPlanningFieldsDto {
    @IsOptional() @ValidateIf((_o, v) => v !== null) @IsString() @MaxLength(40) areaCode?: string | null;
    @IsOptional() @ValidateIf((_o, v) => v !== null) @IsString() @MaxLength(40) subAreaCode?: string | null;
    @IsOptional() @ValidateIf((_o, v) => v !== null) @IsString() @MaxLength(40) kindCode?: string | null;
    @IsOptional() @ValidateIf((_o, v) => v !== null) @IsString() @MaxLength(40) methodCode?: string | null;
    @IsOptional() @ValidateIf((_o, v) => v !== null) @IsString() @MaxLength(40) priorityCode?: string | null;
    @IsOptional() @ValidateIf((_o, v) => v !== null) @Type(() => Number) @IsInt() @Min(1) @Max(10) technicalDepth?: number | null;
    @IsOptional() @ValidateIf((_o, v) => v !== null) @Type(() => Number) @IsNumber() @Min(0) @Max(500) prepHours?: number | null;
    @IsOptional() @ValidateIf((_o, v) => v !== null) @Type(() => Number) @IsNumber() @Min(0) @Max(500) execHours?: number | null;
    @IsOptional() @ValidateIf((_o, v) => v !== null) @Type(() => Number) @IsNumber() @Min(0) @Max(500) evalHours?: number | null;
    @IsOptional() @ValidateIf((_o, v) => v !== null) @Type(() => Number) @IsNumber() @Min(0) @Max(500) secondReviewHours?: number | null;
    @IsOptional() @ValidateIf((_o, v) => v !== null) @IsBoolean() secondReviewRequired?: boolean | null;
    @IsOptional() @ValidateIf((_o, v) => v !== null) @IsString() @MaxLength(40) automationPotential?: string | null;
    @IsOptional() @ValidateIf((_o, v) => v !== null) @IsString() @MaxLength(40) automationType?: string | null;
    @IsOptional() @ValidateIf((_o, v) => v !== null) @ValidateNested() @Type(() => AutomationDetailDto) automationDetail?: AutomationDetailDto | null;
    @IsOptional() @ValidateIf((_o, v) => v !== null) @IsString() @MaxLength(64) orgUnitId?: string | null;
    @IsOptional() @ValidateIf((_o, v) => v !== null) @IsString() @MaxLength(64) optimizationGroupId?: string | null;
    @IsOptional() @ValidateIf((_o, v) => v !== null) @IsString() @MaxLength(1000) planningNote?: string | null;
    /** Sürüm notu — değişikliğin gerekçesi (ControlVersion.changeNote). */
    @IsOptional() @IsString() @MaxLength(1000) changeNote?: string;
}

export class AutomationDetailDto {
    @IsOptional() @IsString() @MaxLength(500) veriKaynagi?: string;
    @IsOptional() @IsString() @MaxLength(500) arac?: string;
    @IsOptional() @IsString() @MaxLength(500) erisim?: string;
    @IsOptional() @IsString() @MaxLength(40) veriErisim?: string;
    @IsOptional() @IsString() @MaxLength(40) zorluk?: string;
    @IsOptional() @IsString() @MaxLength(1000) bagimlilik?: string;
    @IsOptional() @ValidateIf((_o, v) => v !== null) @Type(() => Number) @IsNumber() @Min(0) @Max(1) kazanimOrani?: number | null;
    @IsOptional() @ValidateIf((_o, v) => v !== null) @Type(() => Number) @IsNumber() @Min(0) @Max(10000) gelistirme?: number | null;
    @IsOptional() @ValidateIf((_o, v) => v !== null) @IsBoolean() senaryoC?: boolean | null;
}

export class PassivateControlDto {
    @IsOptional() @IsString() @MaxLength(1000) reason?: string;
}

export class CopyControlDto {
    @IsOptional() @IsString() @MaxLength(500) name?: string;
}

export class CreateControlDto extends ControlPlanningFieldsDto {
    @IsOptional() @IsInt() @Min(2000) @Max(2100) planningYear?: number;
    @IsOptional() @IsString() @MaxLength(100) controlId?: string;
    @IsOptional() @IsString() @MaxLength(500) name?: string;
    @IsOptional() @IsString() @MaxLength(10000) description?: string;
    @IsOptional() @IsEnum(ControlType) type?: ControlType;
    @IsOptional() @IsEnum(ControlNature) nature?: ControlNature;
    @IsOptional() @IsEnum(ControlAutomation) automation?: ControlAutomation;
    @IsOptional() @IsEnum(ControlFrequency) frequency?: ControlFrequency;
    @IsOptional() @IsString() @MaxLength(500) controlPeriod?: string;
    @IsOptional() @EmptyToUndefined() @IsDateString() controlDate?: string;
    @IsOptional() @IsString() @MaxLength(500) directorate?: string; // Legacy serbest metin
    @IsOptional() @IsString() directorateId?: string;
    @IsOptional() @IsString() @MaxLength(500) gmy?: string;
    @IsOptional() @IsString() @MaxLength(8000) mehaz?: string;
    @IsOptional() @IsString() @MaxLength(10000) testSteps?: string;
    @IsOptional() @IsString() @MaxLength(10000) notes?: string;
    @IsOptional() @IsArray() @IsString({ each: true }) selectedMonths?: string[];
    @IsOptional() @IsArray() @IsString({ each: true }) months?: string[]; // selectedMonths alias
    // ownerId/testPerformerId/reviewerId/secondControllerId KASITLI OLARAK YOK —
    // test kontrolcü ataması artık ana kontrolün değil, yıllık kapsamın (bkz.
    // control-scope.dto.ts::AddScopeDto) özelliği. contactPersonId (LDAP bildirim
    // kişisi) ayrı bir kavram olduğu için kalır.
    @IsOptional() @IsString() contactPersonId?: string;
    // Durum DTO'dan kabul edilmez; mevcut yılın aktif Yıllık Plan kapsamından türetilir.
}

export class UpdateControlDto extends ControlPlanningFieldsDto {
    @IsOptional() @IsInt() @Min(2000) @Max(2100) planningYear?: number;
    @IsOptional() @IsString() @MaxLength(100) controlId?: string;
    @IsOptional() @IsString() @MaxLength(500) name?: string;
    @IsOptional() @IsString() @MaxLength(10000) description?: string;
    @IsOptional() @IsEnum(ControlType) type?: ControlType;
    @IsOptional() @IsEnum(ControlNature) nature?: ControlNature;
    @IsOptional() @IsEnum(ControlAutomation) automation?: ControlAutomation;
    @IsOptional() @IsEnum(ControlFrequency) frequency?: ControlFrequency;
    @IsOptional() @IsString() @MaxLength(500) controlPeriod?: string;
    @IsOptional() @EmptyToUndefined() @IsDateString() controlDate?: string;
    @IsOptional() @IsString() @MaxLength(500) directorate?: string;
    @IsOptional() @IsString() directorateId?: string;
    @IsOptional() @IsString() @MaxLength(500) gmy?: string;
    @IsOptional() @IsString() @MaxLength(8000) mehaz?: string;
    @IsOptional() @IsString() @MaxLength(10000) testSteps?: string;
    @IsOptional() @IsString() @MaxLength(10000) notes?: string;
    @IsOptional() @IsArray() @IsString({ each: true }) selectedMonths?: string[];
    @IsOptional() @IsArray() @IsString({ each: true }) months?: string[];
    // ownerId/testPerformerId/reviewerId/secondControllerId KASITLI OLARAK YOK —
    // bkz. CreateControlDto üstündeki not.
    @IsOptional() @IsString() contactPersonId?: string;
    // Durum DTO'dan kabul edilmez; mevcut yılın aktif Yıllık Plan kapsamından türetilir.
}

// Test adımı bazlı gözlem (schema: [{index,text?,observation,attachmentId?}]). Açık sınıf şart:
// `Record<string, unknown>[]` + implicit conversion her nesneyi boş diziye çeviriyordu (veri kaybı).
export class StepObservationDto {
    @Type(() => Number) @IsInt() @Min(0) @Max(199) index: number;
    @IsOptional() @IsString() @MaxLength(5000) observation?: string;
    @IsOptional() @IsString() @MaxLength(2000) text?: string;
    @IsOptional() @IsString() @MaxLength(64) attachmentId?: string;
}

export class SaveTestDraftDto {
    @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10000) actualHours?: number | null;
    @IsOptional() @IsString() @MaxLength(10000) resultText?: string;
    @IsOptional() @IsString() @MaxLength(10000) evidenceSummary?: string;
    @IsOptional() @IsIn(['BULGUSU_YOK', 'BULGUSU_VAR']) findingStatus?: string;
    @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => StepObservationDto)
    stepObservations?: StepObservationDto[];
    @IsInt() contentVersion: number;
}

// POST controls/:id/tests (ve legacy :id/test) — plansız/manuel test oluşturma.
// testNo sunucuda üretilir; durum her zaman BEKLIYOR başlar.
export class CreateControlTestDto {
    @IsOptional() @EmptyToUndefined() @IsDateString() plannedDate?: string;
    @IsOptional() @IsString() @MaxLength(500) summary?: string;
    @IsOptional() @IsString() @MaxLength(10000) description?: string;
    @IsOptional() @EmptyToUndefined() @IsString() assigneeId?: string;
    @IsOptional() @EmptyToUndefined() @IsString() secondControllerId?: string;
    @IsOptional() @EmptyToUndefined() @IsString() directorateId?: string;
    @IsOptional() @IsString() @MaxLength(100) sprint?: string;
}

/** Kontrol testine bağlı bulgu kümesi (tamamı gönderilir; eklenen/çıkarılan sunucuda hesaplanır). */
export class SetFindingLinksDto {
    @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) @MaxLength(64, { each: true }) findingIds: string[];
}

export class ControlInventoryQueryDto {
    @IsOptional() @Type(() => Number) @IsInt() @Min(2000) @Max(2100) planningYear?: number;
}

export class UpdateAnnualControlMappingDto {
    @IsInt() @Min(2000) @Max(2100) planningYear: number;
    @IsIn(['RISK', 'REGULATION']) kind: 'RISK' | 'REGULATION';
    @IsString() @MinLength(1) @MaxLength(100) targetId: string;
    @IsBoolean() linked: boolean;
    @IsOptional() @IsIn(['PRIMARY', 'SECONDARY']) mappingType?: 'PRIMARY' | 'SECONDARY';
}
