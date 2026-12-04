import { Transform, Type } from 'class-transformer';
import { IsDefined, IsEnum, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { DocumentClassification } from '@prisma/client';

const emptyToUndefined = ({ value }: { value: unknown }) => (value === '' || value === null ? undefined : value);

/** multipart: geçici yükleme alanları. */
export class CreateTempUploadDto {
    @IsOptional() @Transform(emptyToUndefined) @IsEnum(DocumentClassification, { message: 'Geçersiz gizlilik sınıfı' })
    classification?: DocumentClassification;
}

/** Bir taraf: ya kalıcı sürüm ya da kullanıcının geçici yüklemesi (servis tam olarak birini zorunlu kılar). */
export class CompareSideDto {
    @IsOptional() @IsString() @MaxLength(40)
    versionId?: string;

    @IsOptional() @IsString() @MaxLength(40)
    tempUploadId?: string;
}

export class CreateComparisonDto {
    @IsDefined({ message: 'Kaynak seçilmedi' }) @ValidateNested() @Type(() => CompareSideDto)
    source!: CompareSideDto;

    @IsDefined({ message: 'Hedef seçilmedi' }) @ValidateNested() @Type(() => CompareSideDto)
    target!: CompareSideDto;
}

export class ListComparisonsQueryDto {
    @IsOptional() @Type(() => Number) @IsInt() @Min(1)
    page?: number;

    @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100)
    pageSize?: number;
}

export class ReviewChangeDto {
    @IsIn(['OPEN', 'CONFIRMED', 'DISMISSED'], { message: 'Geçersiz değerlendirme' })
    review!: 'OPEN' | 'CONFIRMED' | 'DISMISSED';

    @IsOptional() @IsString() @MaxLength(1000)
    note?: string;
}

export class ComparisonReportQueryDto {
    @IsIn(['html', 'docx', 'xlsx', 'pdf'], { message: 'Geçersiz rapor biçimi (html, docx, xlsx, pdf)' })
    format!: 'html' | 'docx' | 'xlsx' | 'pdf';
}
