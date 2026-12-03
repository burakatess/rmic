import { IsBoolean, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { EmptyToUndefined } from '../../../common/decorators';

export class CreateDirectorateDto {
    @IsString() @IsNotEmpty() @MaxLength(200) name: string;
    @IsOptional() @EmptyToUndefined() @IsString() @MaxLength(50) code?: string;
    @IsOptional() @EmptyToUndefined() @IsString() @MaxLength(200) gmy?: string;
    @IsOptional() @IsString() @IsNotEmpty() @MaxLength(100) gmyId?: string | null;
}

export class UpdateDirectorateDto {
    @IsOptional() @IsString() @IsNotEmpty() @MaxLength(200) name?: string;
    @IsOptional() @EmptyToUndefined() @IsString() @MaxLength(50) code?: string | null;
    @IsOptional() @EmptyToUndefined() @IsString() @MaxLength(200) gmy?: string;
    @IsOptional() @IsString() @IsNotEmpty() @MaxLength(100) gmyId?: string | null;
    @IsOptional() @IsBoolean() isActive?: boolean;
}
