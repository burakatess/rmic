import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Request, Response } from 'express';
import { JwtAuthGuard, RolesGuard } from '../../common/guards';
import { CurrentUser, RequirePermissions } from '../../common/decorators';
import { DocumentsService } from './documents.service';
import type { RequestUser, UploadedDoc } from './documents.service';
import { DocumentPipelineService } from './document-pipeline.service';
import { CreateDocumentDto, DeleteDocumentDto, ListDocumentsQueryDto, NewVersionDto, UpdateDocumentDto } from './dto/document.dto';

/** Mutlak üst sınır (multer). Asıl sınır DocSetting.maxFileMb ile servis katmanında uygulanır. */
const HARD_MAX_BYTES = 50 * 1024 * 1024;
const upload = FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: HARD_MAX_BYTES, files: 1, fields: 30 } });

/**
 * Doküman Deposu API'si.
 * Yetki: izin kataloğu (`document:*`) üzerinden @RequirePermissions — özel roller izinle çalışır.
 * CLAUDE.md'deki @Roles deseni yerine izin kullanılması bilinçli: modül granüler izin istiyor
 * (görüntüleme/yükleme/onay/indirme/AI ayrı). RolesGuard sınıf düzeyinde korunur.
 * Kayıt düzeyi erişim (sınıf tavanı + kapsam) her uçta DocumentsService içinde uygulanır.
 */
@Controller('documents')
@UseGuards(JwtAuthGuard, RolesGuard)
export class DocumentsController {
    constructor(private readonly docs: DocumentsService, private readonly pipeline: DocumentPipelineService) { }

    @Get()
    @RequirePermissions('document:view')
    list(@CurrentUser() user: RequestUser, @Query() q: ListDocumentsQueryDto) {
        return this.docs.list(user, q);
    }

    @Get('meta')
    @RequirePermissions('document:view')
    async meta(@CurrentUser() user: RequestUser) {
        return { ...(await this.docs.meta(user)), scanner: await this.pipeline.scannerStatus() };
    }

    @Get(':id')
    @RequirePermissions('document:view')
    get(@CurrentUser() user: RequestUser, @Param('id') id: string) {
        return this.docs.get(user, id);
    }

    @Post()
    @RequirePermissions('document:create')
    @UseInterceptors(upload)
    create(@CurrentUser() user: RequestUser, @Body() dto: CreateDocumentDto, @UploadedFile() file?: UploadedDoc) {
        return this.docs.create(user, dto, file);
    }

    @Post(':id/versions')
    @RequirePermissions('document:create', 'document:edit')
    @UseInterceptors(upload)
    addVersion(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: NewVersionDto, @UploadedFile() file?: UploadedDoc) {
        return this.docs.addVersion(user, id, dto.changeNote, file);
    }

    @Patch(':id')
    @RequirePermissions('document:edit')
    update(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: UpdateDocumentDto) {
        return this.docs.update(user, id, dto);
    }

    @Delete(':id')
    @RequirePermissions('document:delete')
    remove(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: DeleteDocumentDto) {
        return this.docs.remove(user, id, dto.reason);
    }

    @Post(':id/versions/:versionId/rescan')
    @RequirePermissions('document:settings')
    rescan(@CurrentUser() user: RequestUser, @Param('id') id: string, @Param('versionId') versionId: string) {
        return this.docs.rescan(user, id, versionId);
    }

    @Get(':id/versions/:versionId/preview')
    @RequirePermissions('document:view')
    preview(@CurrentUser() user: RequestUser, @Param('id') id: string, @Param('versionId') versionId: string, @Req() req: Request) {
        return this.docs.preview(user, id, versionId, { ip: req.ip, userAgent: req.headers['user-agent'] });
    }

    /** PDF'in uygulama içinde (tarayıcı görüntüleyicisi) açılması; istemci blob olarak alır. */
    @Get(':id/versions/:versionId/preview/file')
    @RequirePermissions('document:download')
    async previewFile(@CurrentUser() user: RequestUser, @Param('id') id: string, @Param('versionId') versionId: string, @Req() req: Request, @Res() res: Response) {
        const f = await this.docs.previewFile(user, id, versionId, { ip: req.ip, userAgent: req.headers['user-agent'] });
        const ascii = f.fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Length', String(f.data.length));
        res.setHeader('Content-Disposition', `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.fileName)}`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, no-store');
        res.end(f.data);
    }

    @Get(':id/versions/:versionId/download')
    @RequirePermissions('document:download')
    async download(@CurrentUser() user: RequestUser, @Param('id') id: string, @Param('versionId') versionId: string, @Req() req: Request, @Res() res: Response) {
        const f = await this.docs.download(user, id, versionId, { ip: req.ip, userAgent: req.headers['user-agent'] });
        const ascii = f.fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
        res.setHeader('Content-Type', f.mimeType);
        res.setHeader('Content-Length', String(f.data.length));
        res.setHeader('Content-Disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.fileName)}`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, no-store');
        res.end(f.data);
    }
}
