import { Transform, Type } from 'class-transformer';
import {
    ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsNotEmpty, IsNumber, IsObject, IsOptional, IsString, Matches, Max, MaxLength, Min,
    ValidateNested,
} from 'class-validator';
import { PARAM_GROUP_CODES } from '../planning-meta';

const toStringArray = ({ value }: { value: unknown }) => {
    if (value === undefined || value === null || value === '') return undefined;
    return Array.isArray(value) ? value : String(value).split(',');
};

export class CreatePlanningYearDto {
    @Type(() => Number) @IsInt() @Min(2000) @Max(2100) year: number;
    /** Parametre seti, tatil dışı ayarlar ve ekip bu yıldan kopyalanır (boşsa en yakın önceki yıl / varsayılanlar). */
    @IsOptional() @Type(() => Number) @IsInt() @Min(2000) @Max(2100) copyFromYear?: number;
    @IsOptional() @IsBoolean() copyTeam?: boolean;
    @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

export class PlanningYearStatusDto {
    @IsIn(['ACTIVE', 'ARCHIVED']) status: 'ACTIVE' | 'ARCHIVED';
    @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

export class ParamListQueryDto {
    @IsOptional() @IsIn(PARAM_GROUP_CODES) group?: string;
}

export class CreatePlanningParamDto {
    @IsIn(PARAM_GROUP_CODES) group: string;
    @IsString() @IsNotEmpty() @MaxLength(40) @Matches(/^[A-Za-z0-9_.\-ÇĞİÖŞÜçğıöşü]+$/, { message: 'Kod yalnız harf, rakam, nokta, tire ve alt çizgi içerebilir' }) code: string;
    @IsString() @IsNotEmpty() @MaxLength(200) name: string;
    @IsOptional() @IsString() @MaxLength(2000) description?: string;
    @IsOptional() @IsString() @MaxLength(40) parentCode?: string;
    /** Grup değer tipine göre servis doğrular (freq/depth/rate/difficulty/number/sys). */
    @IsOptional() value?: unknown;
    @IsOptional() @IsBoolean() isActive?: boolean;
    @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100000) sortOrder?: number;
}

export class UpdatePlanningParamDto {
    @IsOptional() @IsString() @IsNotEmpty() @MaxLength(200) name?: string;
    @IsOptional() @IsString() @MaxLength(2000) description?: string;
    @IsOptional() @IsString() @MaxLength(40) parentCode?: string;
    @IsOptional() value?: unknown;
    @IsOptional() @IsBoolean() isActive?: boolean;
    @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100000) sortOrder?: number;
}

export class HolidayDto {
    @IsDateString() date: string;
    @IsString() @IsNotEmpty() @MaxLength(200) description: string;
    @IsOptional() @IsBoolean() halfDay?: boolean;
}

export class UpdateHolidayDto {
    @IsOptional() @IsString() @IsNotEmpty() @MaxLength(200) description?: string;
    @IsOptional() @IsBoolean() halfDay?: boolean;
}

export class TeamMemberDto {
    @IsString() @IsNotEmpty() @MaxLength(64) userId: string;
    @IsOptional() @IsBoolean() isActive?: boolean;
    @IsOptional() @IsString() @MaxLength(120) roleTitle?: string;
    @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(24) dailyHours?: number | null;
    @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(366) leaveDays?: number | null;
    @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(366) trainingDays?: number | null;
    @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(1) meetingRate?: number | null;
    @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(1) adminRate?: number | null;
    @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(1) otherRate?: number | null;
    @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(1) reserveRate?: number | null;
    @IsOptional() @IsArray() @ArrayMaxSize(30) @IsString({ each: true }) @MaxLength(40, { each: true }) expertiseCodes?: string[];
    @IsOptional() @IsArray() @ArrayMaxSize(60) @IsString({ each: true }) @MaxLength(40, { each: true }) areaCodes?: string[];
    @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

export class AnalysisQueryDto {
    /** plan = taslak + uygulanmış kapsam (etkin plan); actual = yalnız uygulanmış kapsam; approved = son onaylı revizyon snapshot'ı */
    @IsOptional() @IsIn(['plan', 'actual', 'approved']) mode?: 'plan' | 'actual' | 'approved';
}

const toNumberArray = ({ value }: { value: unknown }) => {
    if (value === undefined || value === null || value === '') return undefined;
    return (Array.isArray(value) ? value : String(value).split(',')).map((x) => Number(x));
};

export class CompareQueryDto {
    @Transform(toNumberArray) @IsArray() @ArrayMaxSize(5) @IsInt({ each: true }) @Min(2000, { each: true }) @Max(2100, { each: true }) years: number[];
}

export class ExtraScenarioControlDto {
    @IsString() @MaxLength(200) name: string;
    @IsString() @MaxLength(20) frequency: string;
    @IsOptional() @IsArray() @ArrayMaxSize(12) @IsInt({ each: true }) @Min(1, { each: true }) @Max(12, { each: true }) months?: number[];
    @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10) technicalDepth?: number;
    @IsOptional() @IsString() @MaxLength(64) directorateId?: string;
}

export class ScenarioDto {
    @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(5) m1?: number;
    @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(5) m2?: number;
    @IsOptional() @IsIn(['Dengeli', 'Dönem Sonu']) monthRule?: 'Dengeli' | 'Dönem Sonu';
    @IsOptional() @IsBoolean() autoInclude?: boolean;
    @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(1) autoReal?: number;
    @IsOptional() @IsBoolean() optInclude?: boolean;
    @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(500) teamSize?: number;
    @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(2) monthLimit?: number;
    @IsOptional() @Transform(({ obj }) => obj.freqOverrides) @IsObject() freqOverrides?: Record<string, string>;
    @IsOptional() @Transform(({ obj }) => obj.monthOverrides) @IsObject() monthOverrides?: Record<string, number[]>;
    @IsOptional() @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => ExtraScenarioControlDto) extraControls?: ExtraScenarioControlDto[];
    @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(24) GUNLUK_SAAT?: number;
    @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(366) IZIN?: number;
    @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(366) EGITIM?: number;
    @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(1) TOPLANTI?: number;
    @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(1) IDARI?: number;
    @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(1) DIGER?: number;
    @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(1) REZERV?: number;
}

export class SaveScenarioDto {
    @IsString() @IsNotEmpty() @MaxLength(200) name: string;
    @ValidateNested() @Type(() => ScenarioDto) params: ScenarioDto;
}

export class SuggestAssignmentsDto {
    @IsIn(['missing', 'all']) mode: 'missing' | 'all';
}

export class OrgUnitDto {
    @IsString() @IsNotEmpty() @MaxLength(200) name: string;
    @IsOptional() @IsString() @MaxLength(40) code?: string;
    @IsString() @IsNotEmpty() @MaxLength(64) directorateId: string;
    @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdateOrgUnitDto {
    @IsOptional() @IsString() @IsNotEmpty() @MaxLength(200) name?: string;
    @IsOptional() @IsString() @MaxLength(40) code?: string;
    @IsOptional() @IsBoolean() isActive?: boolean;
}

export class OptimizationGroupDto {
    @IsString() @IsNotEmpty() @MaxLength(40) code: string;
    @IsString() @IsNotEmpty() @MaxLength(300) name: string;
    @IsOptional() @IsString() @MaxLength(4000) currentState?: string;
    @IsOptional() @IsString() @MaxLength(4000) opportunity?: string;
    @IsOptional() @IsString() @MaxLength(4000) proposal?: string;
    @Type(() => Number) @IsNumber() @Min(0) @Max(1) synergyRate: number;
    @IsOptional() @IsString() @MaxLength(40) difficulty?: string;
    @IsOptional() @IsString() @MaxLength(2000) dependency?: string;
    @IsOptional() @IsBoolean() isActive?: boolean;
    /** Gruba atanacak kontrollerin Control.id listesi (tamamı gönderilir). */
    @IsOptional() @IsArray() @ArrayMaxSize(500) @IsString({ each: true }) controlIds?: string[];
}

export class ImportRowsDto {
    @IsIn(['CONTROL_INVENTORY', 'ANNUAL_PLAN']) kind: 'CONTROL_INVENTORY' | 'ANNUAL_PLAN';
    @IsOptional() @Type(() => Number) @IsInt() @Min(2000) @Max(2100) year?: number;
    @IsString() @IsNotEmpty() @MaxLength(255) fileName: string;
    @IsString() @IsNotEmpty() @MaxLength(128) fileHash: string;
    @IsOptional() @IsString() @MaxLength(20) templateVersion?: string;
    /** Ham satırlar: şablon sütun başlığı → hücre metni. Formül/köprü tarayıcıda reddedilir, sunucu yeniden doğrular. */
    // Örtük dönüşüm `Record<…>[]` öğelerini boş diziye çevirir (bkz. control.dto.ts StepObservationDto notu) — ham değer korunur.
    @Transform(({ obj }) => obj.rows) @IsArray() @ArrayMaxSize(5000) @IsObject({ each: true }) rows: Record<string, string>[];
    @IsOptional() @Transform(({ obj }) => obj.links) @IsArray() @ArrayMaxSize(20000) @IsObject({ each: true }) links?: Record<string, string>[];
    /** all = kritik hata varsa hiçbir satır yazılmaz; valid = yalnız geçerli satırlar */
    @IsOptional() @IsIn(['all', 'valid']) mode?: 'all' | 'valid';
    @IsOptional() @IsBoolean() dryRun?: boolean;
}

export const YEAR_TRANSFER_GROUPS = ['INVENTORY', 'PARAMETERS', 'TEAM', 'RISKS', 'REGULATIONS', 'ORGANIZATION', 'CALENDAR', 'ASSIGNMENTS'] as const;
export type YearTransferGroup = typeof YEAR_TRANSFER_GROUPS[number];

export class PlanningYearTransferDto {
    @IsInt() @Min(2000) @Max(2100) sourceYear: number;
    @IsInt() @Min(2000) @Max(2100) targetYear: number;
    @IsArray() @ArrayMaxSize(YEAR_TRANSFER_GROUPS.length) @IsIn(YEAR_TRANSFER_GROUPS, { each: true }) groups: YearTransferGroup[];
    @IsBoolean() preview: boolean;
}

export class UpdatePlanningOrganizationDto {
    @IsIn(['GMY', 'DIRECTORATE', 'UNIT']) kind: 'GMY' | 'DIRECTORATE' | 'UNIT';
    @IsString() @IsNotEmpty() @MaxLength(100) id: string;
    @IsString() @IsNotEmpty() @MaxLength(200) name: string;
    @IsOptional() @IsString() @MaxLength(100) parentId?: string | null;
    @IsOptional() @IsIn(['UNIT', 'SERVICE', 'TEAM']) unitKind?: 'UNIT' | 'SERVICE' | 'TEAM';
    @IsOptional() @IsString() @MaxLength(100) parentUnitId?: string | null;
    @IsBoolean() isActive: boolean;
}
