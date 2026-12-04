import { Module } from '@nestjs/common';
import { WorkflowApprovalsController } from './approvals.controller';
import { ApprovalsService } from './approvals.service';
import { DocumentsModule } from '../documents/documents.module';

@Module({
    // Doküman yayın onayları da iş kutusuna düşer (2026-12).
    imports: [DocumentsModule],
    controllers: [WorkflowApprovalsController],
    providers: [ApprovalsService],
    exports: [ApprovalsService],
})
export class ApprovalsModule { }
