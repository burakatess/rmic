import { Body, Controller, Delete, Get, Param, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard, RolesGuard } from '../../common/guards';
import { CurrentUser, RequirePermissions } from '../../common/decorators';
import { DocumentLifecycleService } from './document-lifecycle.service';
import type { RequestUser } from './documents.service';
import { GrantAccessDto, LifecycleNoteDto, LifecycleReasonDto } from './dto/document.dto';

/**
 * Doküman yaşam döngüsü, paylaşım, içerik ve geçmiş uçları. İzin kataloğu ile korunur;
 * görev ayrılığı ve kayıt düzeyi erişim DocumentLifecycleService içinde uygulanır.
 */
@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
export class DocumentLifecycleController {
    constructor(private readonly life: DocumentLifecycleService) { }

    @Get('document-reviews/pending')
    @RequirePermissions('document:approve')
    pending(@CurrentUser() user: RequestUser) {
        return this.life.reviewQueue(user);
    }

    @Post('documents/:id/submit')
    @RequirePermissions('document:edit')
    submit(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: LifecycleNoteDto) {
        return this.life.submit(user, id, dto.note);
    }

    @Post('documents/:id/withdraw')
    @RequirePermissions('document:view')
    withdraw(@CurrentUser() user: RequestUser, @Param('id') id: string) {
        return this.life.withdraw(user, id);
    }

    @Post('documents/:id/approve')
    @RequirePermissions('document:approve')
    approve(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: LifecycleNoteDto) {
        return this.life.approve(user, id, dto.note);
    }

    @Post('documents/:id/reject')
    @RequirePermissions('document:approve')
    reject(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: LifecycleReasonDto) {
        return this.life.reject(user, id, dto.reason);
    }

    @Post('documents/:id/archive')
    @RequirePermissions('document:approve')
    archive(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: LifecycleReasonDto) {
        return this.life.archive(user, id, dto.reason);
    }

    @Post('documents/:id/restore')
    @RequirePermissions('document:approve')
    restore(@CurrentUser() user: RequestUser, @Param('id') id: string) {
        return this.life.restore(user, id);
    }

    @Get('documents/:id/approvers')
    @RequirePermissions('document:view')
    approvers(@CurrentUser() user: RequestUser, @Param('id') id: string) {
        return this.life.approversFor(user, id);
    }

    @Post('documents/:id/access')
    @RequirePermissions('document:edit')
    grant(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: GrantAccessDto) {
        return this.life.grantAccess(user, id, dto);
    }

    @Delete('documents/:id/access/:accessId')
    @RequirePermissions('document:edit')
    revoke(@CurrentUser() user: RequestUser, @Param('id') id: string, @Param('accessId') accessId: string) {
        return this.life.revokeAccess(user, id, accessId);
    }

    @Get('documents/:id/versions/:versionId/content')
    @RequirePermissions('document:view')
    content(@CurrentUser() user: RequestUser, @Param('id') id: string, @Param('versionId') versionId: string) {
        return this.life.content(user, id, versionId);
    }

    @Get('documents/:id/history')
    @RequirePermissions('document:view')
    history(@CurrentUser() user: RequestUser, @Param('id') id: string) {
        return this.life.history(user, id);
    }
}
