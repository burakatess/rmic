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
    controllers: [DocumentsController, DocumentLifecycleController],
    providers: [
        DocumentsService, DocumentLifecycleService, DocumentPipelineService, DocSettingsService, DocJobsService,
        { provide: STORAGE_PROVIDER, useFactory: storageFactory, inject: [ConfigService] },
    ],
    exports: [DocumentsService, DocumentLifecycleService, DocJobsService, STORAGE_PROVIDER],
})
export class DocumentsModule { }
