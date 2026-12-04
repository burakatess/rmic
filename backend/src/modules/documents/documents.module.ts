import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isAbsolute, join } from 'path';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';
import { DocumentLifecycleService } from './document-lifecycle.service';
import { DocumentLifecycleController } from './document-lifecycle.controller';
import { DocumentPipelineService } from './document-pipeline.service';
import { DocSettingsService } from './doc-settings.service';
import { DocJobsService } from './jobs/doc-jobs.service';
import { TempUploadService } from './comparison/temp-upload.service';
import { ComparisonService } from './comparison/comparison.service';
import { ComparisonAiService } from './comparison/ai/comparison-ai.service';
import { ComparisonReportService } from './comparison/report/comparison-report.service';
import { AiModule } from '../ai/ai.module';
import { ComparisonsController, TempUploadsController } from './comparison/comparison.controller';
import { LocalDiskStorage, STORAGE_PROVIDER, StorageProvider } from './storage/storage.provider';

/**
 * Doküman Yönetimi (2026-12). Mimari ve kararlar: docs/dokuman-yonetimi/01-mimari-ve-plan.md
 * Depolama sürücüsü: DOCUMENT_STORAGE_DRIVER=local (varsayılan). s3 bu kurulumda yapılandırılmadı —
 * seçilirse uygulama açılışta açık hata verir (sessizce yerel diske düşmez).
 */
export function storageFactory(config: ConfigService): StorageProvider {
    const driver = config.get<string>('DOCUMENT_STORAGE_DRIVER') ?? 'local';
    if (driver !== 'local') throw new Error(`DOCUMENT_STORAGE_DRIVER=${driver} desteklenmiyor (bu kurulumda yalnız "local")`);
    const dir = config.get<string>('DOCUMENT_STORAGE_DIR') ?? 'uploads/documents';
    return new LocalDiskStorage(isAbsolute(dir) ? dir : join(process.cwd(), dir));
}

@Module({
    imports: [AiModule],
    controllers: [DocumentsController, DocumentLifecycleController, TempUploadsController, ComparisonsController],
    providers: [
        DocumentsService, DocumentLifecycleService, DocumentPipelineService, DocSettingsService, DocJobsService,
        TempUploadService, ComparisonService, ComparisonAiService, ComparisonReportService,
        { provide: STORAGE_PROVIDER, useFactory: storageFactory, inject: [ConfigService] },
    ],
    exports: [DocumentsService, DocumentLifecycleService, DocJobsService, TempUploadService, ComparisonService, STORAGE_PROVIDER],
})
export class DocumentsModule { }
