/**
 * Doküman Yönetimi izin geçişi — PLAN (yan etkisiz). Uygulayıcı: prisma/migrate-document-permissions.ts
 *
 * Mevcut sistem rollerine yalnız `document:*` varsayılanlarını (system-roles.ts) EKLER; hiçbir izni kaldırmaz.
 * Bir rol bu geçişten bir kez geçtiyse (AuditLog PERMISSION_MIGRATION, newValue.migration=KEY) tekrar
 * çalıştırmada o role dokunulmaz — yönetici sonradan bir doküman iznini kaldırdıysa geri eklenmez.
 * Özel roller (Rol Yönetimi) etkilenmez; yönetici ekrandan ekler.
 */
import { matchesPermission } from '../src/common/util/permission-match';
import { SYSTEM_ROLES } from './system-roles';

export const DOCUMENT_MIGRATION_KEY = '2026-12-document-v1';

export interface DocRoleRow { id: string; name: string; permissions: unknown }
export interface DocPlanRow { role: string; add: string[]; skippedBecauseMigrated: boolean }

export function planDocumentPermissions(roles: DocRoleRow[], migratedRoleIds: Set<string>): DocPlanRow[] {
    const out: DocPlanRow[] = [];
    for (const def of SYSTEM_ROLES) {
        const role = roles.find(r => r.name === def.name);
        if (!role) continue;
        const current = Array.isArray(role.permissions) ? role.permissions.filter((p): p is string => typeof p === 'string') : [];
        const wanted = def.permissions.filter(p => p.startsWith('document:'));
        const add = wanted.filter(p => !matchesPermission(current, p) && !current.includes(p));
        out.push({ role: def.name, add, skippedBecauseMigrated: migratedRoleIds.has(role.id) });
    }
    return out;
}
