import { Prisma } from '@prisma/client';
import { nextCounterValue } from '../../common/util/sequential-id';

export const CONTROL_CODE_PATTERN = /^BTK-(?!0000$)(?:\d{4}|[1-9]\d{4,9})$/;
export const CONTROL_CODE_FORMAT_MESSAGE = 'Kontrol kodu BTK-0001 biçiminde olmalıdır.';

/** Ana sayaç bütün planlama yılları tarafından paylaşılır. */
export async function generateControlCode(db: Parameters<typeof nextCounterValue>[0]): Promise<string> {
    const value = await nextCounterValue(db, 'control-code');
    return `BTK-${value.toString().padStart(4, '0')}`;
}

export function isControlCode(code: string): boolean {
    return CONTROL_CODE_PATTERN.test(code) && Number(code.slice(4)) < 2147483647;
}

/** Ayrılmış bir numaranın sonraki otomatik üretimde tekrar kullanılmasını önler. */
export async function reserveControlCode(db: Parameters<typeof nextCounterValue>[0], code: string) {
    const number = Number(code.slice(4));
    await db.$queryRaw(Prisma.sql`
        INSERT INTO "RecordCounter" ("scope", "value", "updatedAt")
        VALUES ('control-code', ${number}, NOW())
        ON CONFLICT ("scope") DO UPDATE
        SET "value" = greatest("RecordCounter"."value", excluded."value"), "updatedAt" = NOW()
        RETURNING "value"
    `);
}
