/**
 * Doküman Yönetimi izin geçişi. Varsayılan: DRY-RUN (yalnız rapor). Uygulamak: `--apply` (önce yedek).
 *   npx ts-node prisma/migrate-document-permissions.ts [--apply]
 * Plan: prisma/document-permissions.plan.ts
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { DOCUMENT_MIGRATION_KEY, planDocumentPermissions } from './document-permissions.plan';

async function main() {
    const apply = process.argv.includes('--apply');
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
    try {
        const roles = await prisma.role.findMany({ select: { id: true, name: true, permissions: true } });
        const marks = await prisma.auditLog.findMany({ where: { action: 'PERMISSION_MIGRATION', entityType: 'Role' }, select: { entityId: true, newValue: true } });
        const migrated = new Set(marks.filter(m => (m.newValue as any)?.migration === DOCUMENT_MIGRATION_KEY).map(m => m.entityId));
        const plan = planDocumentPermissions(roles, migrated);
        console.log(`Doküman izin geçişi (${DOCUMENT_MIGRATION_KEY}) — ${apply ? 'UYGULA' : 'DRY-RUN'}`);
        for (const r of plan) console.log(`  ${r.role}: ${r.skippedBecauseMigrated ? 'zaten geçti (dokunulmaz)' : r.add.length ? '+ ' + r.add.join(', ') : 'eksik yok'}`);
        if (!apply) { console.log('\nUygulamak için: --apply (yedek sonrası).'); return; }
        for (const r of plan.filter(x => !x.skippedBecauseMigrated)) {
            const role = roles.find(x => x.name === r.role)!;
            await prisma.$transaction(async (tx) => {
                const fresh = await tx.role.findUniqueOrThrow({ where: { id: role.id }, select: { permissions: true } });
                const current = Array.isArray(fresh.permissions) ? (fresh.permissions as string[]) : [];
                const added = r.add.filter(p => !current.includes(p));
                if (added.length) await tx.role.update({ where: { id: role.id }, data: { permissions: [...current, ...added] } });
                await tx.auditLog.create({
                    data: {
                        action: 'PERMISSION_MIGRATION', entityType: 'Role', entityId: role.id, actorType: 'SYSTEM',
                        oldValue: { permissions: current },
                        newValue: { migration: DOCUMENT_MIGRATION_KEY, added, permissions: [...current, ...added] },
                    },
                });
            });
            console.log(`  ✓ ${r.role} işaretlendi`);
        }
    } finally {
        await prisma.$disconnect();
        await pool.end();
    }
}

if (require.main === module) {
    main().catch((e) => { console.error('❌ Doküman izin geçişi hatası:', e); process.exit(1); });
}
