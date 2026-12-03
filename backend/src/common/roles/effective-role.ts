import type { Prisma } from '@prisma/client';

/**
 * Özel roller (Rol Yönetimi'nden oluşturulan) bir YERLEŞİK temel role dayanır. Kodda rol adına bakan
 * kurallar (165+ `@Roles(...)`, onaycı listeleri, takip onay kuralları) özel rolü temel rolü gibi görür;
 * ince ayar izin listesiyle yapılır. Böylece "Denetçi tabanlı BT Denetçisi" gibi bir rol, denetçinin
 * yazabildiği uçlarda gerçekten yazabilir.
 *
 * SYSTEM_ADMIN temel rol olamaz: sistem yöneticisi yetkisi tek rolde kalır (kilitlenme/yetki
 * genişlemesi riski). Eski IKS_* rolleri de temel rol olarak önerilmez.
 */
export const CUSTOM_ROLE_BASES = ['RISK_CONTROL_MANAGER', 'AUDITOR', 'AUDITEE', 'RISK_ANALYST'] as const;
export type CustomRoleBase = typeof CUSTOM_ROLE_BASES[number];

/** Rol adına bakan kurallar için etkin rol adı: özel rolde temel rol, yerleşikte kendi adı. */
export function effectiveRoleName(role?: { name?: string | null; baseRole?: string | null } | null): string {
    return role?.baseRole || role?.name || '';
}

/** Prisma `role` filtresi: adı VEYA temel rolü verilen listede olan roller (onaycı/aday listeleri). */
export function roleNameIn(names: readonly string[]): Prisma.RoleWhereInput {
    return { OR: [{ name: { in: [...names] } }, { baseRole: { in: [...names] } }] };
}
