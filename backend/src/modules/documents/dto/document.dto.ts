import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsEnum, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { DocumentClassification, DocumentStatus, DocumentType } from '@prisma/client';

/** multipart alanları metin gelir: "a, b" veya JSON dizi → string[] */
const toTags = ({ value }: { value: unknown }) => {
    if (value === undefined || value === null || value === '') return undefined;
    if (Array.isArray(value)) return value.map(v => String(v).trim()).filter(Boolean);
    const s = String(value).trim();
    if (s.startsWith('[')) {
        try { const a = JSON.parse(s); if (Array.isArray(a)) return a.map(v => String(v).trim()).filter(Boolean); } catch { /* düz metin olarak işlenir */ }
    }
    return s.split(',').map(t => t.trim()).filter(Boolean);
};
const emptyToUndefined = ({ value }: { value: unknown }) => (value === '' || value === null ? undefined : value);

export class CreateDocumentDto {
    @IsString() @MinLength(3, { message: 'Başlık en az 3 karakter olmalı' }) @MaxLength(300)
    title!: string;

    @IsOptional() @Transform(emptyToUndefined) @IsString() @MaxLength(5000)
    description?: string;

    @IsOptional() @Transform(emptyToUndefined) @IsEnum(DocumentType, { message: 'Geçersiz doküman türü' })
    docType?: DocumentType;

    @IsOptional() @Transform(emptyToUndefined) @IsString() @MaxLength(120)
    category?: string;

    @IsOptional() @Transform(toTags) @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(50, { each: true })
    tags?: string[];

    @IsOptional() @Transform(emptyToUndefined) @IsEnum(DocumentClassification, { message: 'Geçersiz gizlilik sınıfı' })
    classification?: DocumentClassification;

    @IsOptional() @Transform(emptyToUndefined) @IsString() @MaxLength(40)
    ownerId?: string;

    @IsOptional() @Transform(emptyToUndefined) @IsString() @MaxLength(40)
    directorateId?: string;

    @IsOptional() @Transform(emptyToUndefined) @IsDateString({}, { message: 'Geçersiz yürürlük tarihi' })
    effectiveDate?: string;

    @IsOptional() @Transform(emptyToUndefined) @IsDateString({}, { message: 'Geçersiz gözden geçirme tarihi' })
    reviewDate?: string;

    @IsOptional() @Transform(emptyToUndefined) @IsString() @MaxLength(1000)
    changeNote?: string;
}

export class UpdateDocumentDto {
    @IsOptional() @IsString() @MinLength(3) @MaxLength(300)
    title?: string;

    @IsOptional() @IsString() @MaxLength(5000)
    description?: string | null;

    @IsOptional() @IsEnum(DocumentType, { message: 'Geçersiz doküman türü' })
    docType?: DocumentType;

    @IsOptional() @IsString() @MaxLength(120)
    category?: string | null;

    @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(50, { each: true })
    tags?: string[];

    @IsOptional() @IsEnum(DocumentClassification, { message: 'Geçersiz gizlilik sınıfı' })
    classification?: DocumentClassification;

    @IsOptional() @IsString() @MaxLength(40)
    ownerId?: string;

    @IsOptional() @IsString() @MaxLength(40)
    directorateId?: string | null;

    @IsOptional() @IsDateString({}, { message: 'Geçersiz yürürlük tarihi' })
    effectiveDate?: string | null;

    @IsOptional() @IsDateString({}, { message: 'Geçersiz gözden geçirme tarihi' })
    reviewDate?: string | null;
}

export class NewVersionDto {
    @IsOptional() @Transform(emptyToUndefined) @IsString() @MaxLength(1000)
    changeNote?: string;
}

export class DeleteDocumentDto {
    @IsString() @MinLength(5, { message: 'Silme gerekçesi en az 5 karakter olmalı' }) @MaxLength(1000)
    reason!: string;
}

export class ListDocumentsQueryDto {
    @IsOptional() @IsString() @MaxLength(200)
    q?: string;

    @IsOptional() @IsEnum(DocumentStatus)
    status?: DocumentStatus;

    @IsOptional() @IsEnum(DocumentClassification)
    classification?: DocumentClassification;

    @IsOptional() @IsEnum(DocumentType)
    docType?: DocumentType;

    @IsOptional() @IsIn(['updatedAt', 'createdAt', 'title', 'code'])
    sort?: 'updatedAt' | 'createdAt' | 'title' | 'code';

    @IsOptional() @Type(() => Number) @IsInt() @Min(1)
    page?: number;

    @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100)
    pageSize?: number;
}

export class LifecycleNoteDto {
    @IsOptional() @IsString() @MaxLength(1000)
    note?: string;
}

export class LifecycleReasonDto {
    @IsString() @MinLength(5, { message: 'Gerekçe en az 5 karakter olmalı' }) @MaxLength(1000)
    reason!: string;
}

export class GrantAccessDto {
    @IsOptional() @IsString() @MaxLength(40)
    userId?: string;

    @IsOptional() @IsString() @MaxLength(40)
    directorateId?: string;

    @IsOptional() @IsBoolean()
    canEdit?: boolean;
}
