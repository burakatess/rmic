import { IsObject, IsOptional, IsString, MaxLength, ValidateBy, ValidationOptions } from 'class-validator';
import { OFFBOARD_CATEGORIES } from '../user-offboarding.service';

/** overrides: { [kategori]: devralanUserId } — yalnız bilinen kategoriler ve kısa string id'ler. */
function IsOffboardOverrides(opts?: ValidationOptions) {
    return ValidateBy({
        name: 'isOffboardOverrides',
        validator: {
            validate: (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v)
                && Object.entries(v as Record<string, unknown>).every(([k, id]) =>
                    (OFFBOARD_CATEGORIES as readonly string[]).includes(k) && typeof id === 'string' && id.length > 0 && id.length <= 40),
            defaultMessage: () => 'Geçersiz kategori bazlı devralan seçimi',
        },
    }, opts);
}

export class OffboardUserDto {
    /** Varsayılan devralan — kategori bazlı seçim yapılmayan tüm işler bu kişiye geçer. */
    @IsOptional() @IsString() @MaxLength(40) targetUserId?: string;
    @IsOptional() @IsObject() @IsOffboardOverrides() overrides?: Record<string, string>;
    @IsOptional() @IsString() @MaxLength(500) reason?: string;
}
