import { ArrayMaxSize, IsArray, IsIn, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { CUSTOM_ROLE_BASES } from '../../../common/roles/effective-role';

// Anahtar biçimi: "*", "kaynak:eylem", "kaynak:eylem:alt", "kaynak:*". Bilinen anahtar
// kontrolü serviste kanonik kataloğa göre yapılır (permission-catalog.ts).
const PERMISSION_FORMAT = /^(\*|[a-z_]+:(\*|[a-z_]+(:[a-z_]+)?))$/;

/**
 * Özel rol oluşturma: görünen ad + dayandığı yerleşik rol + izinler. Rol kodu (name) sunucuda
 * üretilir (OZEL_…); yerleşik rol adlarıyla çakışamaz.
 */
export class CreateRoleDto {
    @IsString() @MinLength(2, { message: 'Rol adı en az 2 karakter olmalı' }) @MaxLength(60) label: string;
    @IsIn(CUSTOM_ROLE_BASES, { message: 'Temel rol geçersiz' }) baseRole: string;
    @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) @Matches(PERMISSION_FORMAT, { each: true, message: 'Geçersiz izin anahtarı biçimi' })
    permissions: string[];
}

export class UpdateRoleDto {
    @IsOptional() @IsString() @MaxLength(500) description?: string;
    /** Yalnız özel rollerde: görünen ad. */
    @IsOptional() @IsString() @IsNotEmpty() @MinLength(2) @MaxLength(60) label?: string;
    @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) @Matches(PERMISSION_FORMAT, { each: true, message: 'Geçersiz izin anahtarı biçimi' })
    permissions?: string[];
}
