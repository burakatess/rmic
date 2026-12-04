import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { JwtAuthGuard, RolesGuard } from '../../../common/guards';
import { CurrentUser, RequirePermissions } from '../../../common/decorators';
import type { RequestUser, UploadedDoc } from '../documents.service';
import { TempUploadService } from './temp-upload.service';
import { ComparisonService } from './comparison.service';
import { ComparisonAiService } from './ai/comparison-ai.service';
import { CreateComparisonDto, CreateTempUploadDto, ListComparisonsQueryDto, ReviewChangeDto } from './comparison.dto';

const HARD_MAX_BYTES = 50 * 1024 * 1024;
const upload = FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: HARD_MAX_BYTES, files: 1, fields: 5 } });

/**
 * Karşılaştırma için geçici yükleme. Yetki: document:compare (izin kataloğu; DocumentsController ile
 * aynı gerekçe). Kayıt düzeyi: yalnız yükleyen görür/siler.
 */
@Controller('document-temp-uploads')
@UseGuards(JwtAuthGuard, RolesGuard)
export class TempUploadsController {
    constructor(private readonly temps: TempUploadService) { }

    @Post()
    @RequirePermissions('document:compare')
    @UseInterceptors(upload)
    create(@CurrentUser() user: RequestUser, @Body() dto: CreateTempUploadDto, @UploadedFile() file?: UploadedDoc) {
        return this.temps.create(user, file, dto.classification);
    }

    @Get()
    @RequirePermissions('document:compare')
    list(@CurrentUser() user: RequestUser) {
        return this.temps.listMine(user);
    }

    @Get(':id')
    @RequirePermissions('document:compare')
    get(@CurrentUser() user: RequestUser, @Param('id') id: string) {
        return this.temps.get(user, id);
    }

    @Delete(':id')
    @RequirePermissions('document:compare')
    remove(@CurrentUser() user: RequestUser, @Param('id') id: string) {
        return this.temps.remove(user, id);
    }
}

/** Deterministik karşılaştırma. Yalnız oluşturan görür; sürüm taraflarında doküman erişimi her okumada yeniden denetlenir. */
@Controller('document-comparisons')
@UseGuards(JwtAuthGuard, RolesGuard)
export class ComparisonsController {
    constructor(private readonly comparisons: ComparisonService, private readonly ai: ComparisonAiService) { }

    @Post()
    @RequirePermissions('document:compare')
    create(@CurrentUser() user: RequestUser, @Body() dto: CreateComparisonDto) {
        return this.comparisons.create(user, dto);
    }

    @Get()
    @RequirePermissions('document:compare')
    list(@CurrentUser() user: RequestUser, @Query() q: ListComparisonsQueryDto) {
        return this.comparisons.list(user, q);
    }

    @Get(':id')
    @RequirePermissions('document:compare')
    get(@CurrentUser() user: RequestUser, @Param('id') id: string) {
        return this.comparisons.get(user, id);
    }

    /** AI analizi durumu: başlatılabilir mi (politika + yetki), neden değil, son çalıştırma. */
    @Get(':id/ai')
    @RequirePermissions('document:compare')
    aiStatus(@CurrentUser() user: RequestUser, @Param('id') id: string) {
        return this.ai.status(user, id);
    }

    /** AI analizi başlat (Gizli/Çok Gizli hiçbir zaman; harici modele yalnız izinli sınıflar, maskeleme ile). */
    @Post(':id/ai')
    @RequirePermissions('document:compare', 'document:compare:ai')
    aiRequest(@CurrentUser() user: RequestUser, @Param('id') id: string) {
        return this.ai.request(user, id);
    }

    @Patch(':id/changes/:changeId')
    @RequirePermissions('document:compare')
    review(@CurrentUser() user: RequestUser, @Param('id') id: string, @Param('changeId') changeId: string, @Body() dto: ReviewChangeDto) {
        return this.comparisons.review(user, id, changeId, dto);
    }

    @Delete(':id')
    @RequirePermissions('document:compare')
    remove(@CurrentUser() user: RequestUser, @Param('id') id: string) {
        return this.comparisons.remove(user, id);
    }
}
