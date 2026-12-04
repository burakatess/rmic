import 'dotenv/config';
import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import * as bcrypt from 'bcrypt';
import { METHODOLOGY_V1 } from '../src/modules/risk-simulation/calculation-engine';
import { computeScopePeriods } from '../src/modules/controls/control-period.util';
import { computePeriodCode } from '../src/modules/controls/period-code.util';
import { inventoryDefinition } from '../src/modules/controls/planning/planning-snapshot';
import { DEFAULT_PLANNING_PARAMS } from '../src/modules/controls/planning/planning-defaults';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

function randOf<T>(arr: T[]): T { return arr[Math.floor(Math.random() * arr.length)]; }
function randInt(min: number, max: number) { return Math.floor(Math.random() * (max - min + 1)) + min; }
function futureDate(days: number): Date { const d = new Date(); d.setDate(d.getDate() + days); return d; }
function pastDate(days: number): Date { const d = new Date(); d.setDate(d.getDate() - days); return d; }

async function main() {
    console.log('🌱 Kapsamlı seed başlıyor...');

    // ── 1. Temizlik ──────────────────────────────────────────────────────────
    console.log('🧹 Temizleniyor...');
    await prisma.findingStatusHistory.deleteMany({});
    await prisma.findingStatusLog.deleteMany({});
    await prisma.followUpAttachment.deleteMany({});
    await prisma.actionAttachment.deleteMany({});
    await prisma.findingAttachment.deleteMany({});
    await prisma.attachment.deleteMany({});
    await prisma.findingFollowUp.deleteMany({});
    await prisma.action.deleteMany({});
    await prisma.finding.deleteMany({});
    await prisma.controlTest.deleteMany({});
    await prisma.controlRiskMapping.deleteMany({});
    await prisma.control.deleteMany({});
    await prisma.controlRegulation.deleteMany({});
    await prisma.riskRegulation.deleteMany({});
    await prisma.regulationArticle.deleteMany({});
    await prisma.regulation.deleteMany({});
    await prisma.riskAssessment.deleteMany({});
    await prisma.riskHistory.deleteMany({});
    await prisma.riskActionRisk.deleteMany({});
    await prisma.riskAction.deleteMany({});
    await prisma.riskControlRisk.deleteMany({});
    await prisma.riskControl.deleteMany({});
    await prisma.risk.deleteMany({});
    await prisma.riskCategory.deleteMany({});
    await prisma.riskEntryRMControl.deleteMany({});
    await prisma.riskManagementControl.deleteMany({});
    await prisma.riskEntry.deleteMany({});
    await prisma.processRisk.deleteMany({});
    await prisma.systemRisk.deleteMany({});
    await prisma.process.deleteMany({});
    await prisma.system.deleteMany({});
    await prisma.riskSimulationTransfer.deleteMany({});
    await prisma.riskSimulationAction.deleteMany({});
    await prisma.riskSimulationControl.deleteMany({});
    await prisma.riskSimulationScenario.deleteMany({});
    await prisma.riskSimulation.deleteMany({});
    await prisma.simulationMethodology.deleteMany({});
    await prisma.auditLog.deleteMany({});
    await prisma.refreshToken.deleteMany({});
    await prisma.planningTeamMember.deleteMany({});
    await prisma.planningParameter.deleteMany({});
    await prisma.planningYear.deleteMany({});
    await prisma.user.deleteMany({});
    await prisma.role.deleteMany({});
    await prisma.directorate.deleteMany({});
    await prisma.gmy.deleteMany({});
    await prisma.systemOption.deleteMany({});
    await prisma.parameter.deleteMany({});
    await prisma.auditExecution.deleteMany({});
    await prisma.auditPlan.deleteMany({});
    console.log('✅ Temizlik tamamlandı');

    // ── 2. Roller ────────────────────────────────────────────────────────────
    const [adminRole, managerRole, auditorRole, analystRole, auditeeRole] = await Promise.all([
        prisma.role.create({ data: { name: 'SYSTEM_ADMIN',         permissions: ['*'], isSystem: true } }),
        prisma.role.create({ data: { name: 'RISK_CONTROL_MANAGER', permissions: ['dashboard:view','finding:view','finding:create','finding:update','action:*','control:*','report:view','report:export','report:org','risk:*','ai:view','ai:run','ai:admin','ai:query','ai:source:restricted','ai:source:confidential'], isSystem: true } }),
        prisma.role.create({ data: { name: 'AUDITOR',              permissions: ['dashboard:view','finding:view','finding:create','action:view','action:create','control:view','control:test','report:view','report:export','ai:view','ai:run','ai:query','ai:source:restricted'], isSystem: true } }),
        prisma.role.create({ data: { name: 'RISK_ANALYST',         permissions: ['dashboard:view','finding:view','control:view','risk:view','risk:sim:view','risk:sim:create','risk:sim:edit','scope:org:risk','evidence:view','ai:query'], isSystem: true } }),
        prisma.role.create({ data: { name: 'AUDITEE',              permissions: ['dashboard:view','finding:view','action:view','action:update','report:view'], isSystem: true } }),
    ]);
    console.log('✅ 5 rol');

    // ── 3. Direktörlükler ────────────────────────────────────────────────────
    // GMY'ler (Genel Müdür Yardımcılıkları) — riskte "İlgili GMY" bu listeden seçilir.
    const [gmyBT, gmyOps, gmyIs] = await Promise.all([
        prisma.gmy.create({ data: { name: 'Bilgi Teknolojileri GMY', code: 'GMY-1' } }),
        prisma.gmy.create({ data: { name: 'Operasyon GMY',           code: 'GMY-2' } }),
        prisma.gmy.create({ data: { name: 'İş Süreçleri GMY',        code: 'GMY-3' } }),
    ]);
    const [dirBTAg, dirBG, dirUG, dirAO, dirISY] = await Promise.all([
        prisma.directorate.create({ data: { name: 'BT Ağ Yönetimi',       code: 'BT-AG', gmy: gmyBT.name,  gmyId: gmyBT.id } }),
        prisma.directorate.create({ data: { name: 'Bilgi Güvenliği',       code: 'BG',    gmy: gmyBT.name,  gmyId: gmyBT.id } }),
        prisma.directorate.create({ data: { name: 'Uygulama Geliştirme',   code: 'UG',    gmy: gmyOps.name, gmyId: gmyOps.id } }),
        prisma.directorate.create({ data: { name: 'Altyapı Operasyonları', code: 'AO',    gmy: gmyOps.name, gmyId: gmyOps.id } }),
        prisma.directorate.create({ data: { name: 'İş Süreçleri Yönetimi', code: 'ISY',   gmy: gmyIs.name,  gmyId: gmyIs.id } }),
    ]);
    const directorates = [dirBTAg, dirBG, dirUG, dirAO, dirISY];
    console.log('✅ 5 direktörlük');

    // ── 4. Kullanıcılar ──────────────────────────────────────────────────────
    const pw = await bcrypt.hash('Test1234!', 10);
    const [uAdmin, uBurak, uMgr1, uMgr2, uAud1, uAud2, uAud3, uAna1, uAna2, uBirim] = await Promise.all([
        prisma.user.create({ data: { email: 'admin@rmic.com',   passwordHash: pw, firstName: 'Sistem', lastName: 'Admin',   department: 'Sistem Yönetimi', roleId: adminRole.id,   isActive: true } }),
        prisma.user.create({ data: { email: 'burak@rmic.com',   passwordHash: pw, firstName: 'Burak',  lastName: 'Ateş',    department: 'İç Kontrol',      roleId: adminRole.id,   isActive: true } }),
        prisma.user.create({ data: { email: 'mgr1@rmic.com',    passwordHash: pw, firstName: 'Ahmet',  lastName: 'Yılmaz',  department: 'İç Kontrol',      roleId: managerRole.id, isActive: true } }),
        prisma.user.create({ data: { email: 'mgr2@rmic.com',    passwordHash: pw, firstName: 'Fatma',  lastName: 'Kaya',    department: 'İç Kontrol',      roleId: managerRole.id, isActive: true } }),
        prisma.user.create({ data: { email: 'aud1@rmic.com',    passwordHash: pw, firstName: 'Mehmet', lastName: 'Demir',   department: 'İç Kontrol',      roleId: auditorRole.id, isActive: true } }),
        prisma.user.create({ data: { email: 'aud2@rmic.com',    passwordHash: pw, firstName: 'Zeynep', lastName: 'Çelik',   department: 'İç Kontrol',      roleId: auditorRole.id, isActive: true } }),
        prisma.user.create({ data: { email: 'aud3@rmic.com',    passwordHash: pw, firstName: 'Ali',    lastName: 'Öztürk',  department: 'İç Kontrol',      roleId: auditorRole.id, isActive: true } }),
        prisma.user.create({ data: { email: 'ana1@rmic.com',    passwordHash: pw, firstName: 'Ayşe',   lastName: 'Şahin',   department: 'Risk Yönetimi',   roleId: analystRole.id, isActive: true } }),
        prisma.user.create({ data: { email: 'ana2@rmic.com',    passwordHash: pw, firstName: 'Emre',   lastName: 'Arslan',  department: 'Risk Yönetimi',   roleId: analystRole.id, isActive: true } }),
        prisma.user.create({ data: { email: 'birim@rmic.com',   passwordHash: pw, firstName: 'Selin',  lastName: 'Doğan',   department: 'BT Ağ Yönetimi', roleId: auditeeRole.id, isActive: true } }),
    ]);
    const auditors = [uAud1, uAud2, uAud3];
    const managers = [uMgr1, uMgr2];
    await prisma.gmy.update({ where: { id: gmyBT.id }, data: { responsibleUserId: uMgr1.id } });
    await prisma.gmy.update({ where: { id: gmyOps.id }, data: { responsibleUserId: uMgr2.id } });
    console.log('✅ 10 kullanıcı');

    // ── 5. Riskler ───────────────────────────────────────────────────────────
    const [catOps, catBT, catUyum, catGuv] = await Promise.all([
        prisma.riskCategory.create({ data: { name: 'Operasyonel Risk', color: '#EF4444' } }),
        prisma.riskCategory.create({ data: { name: 'BT Riski',         color: '#8B5CF6' } }),
        prisma.riskCategory.create({ data: { name: 'Uyum Riski',       color: '#F59E0B' } }),
        prisma.riskCategory.create({ data: { name: 'Güvenlik Riski',   color: '#EC4899' } }),
    ]);

    const riskDefs = [
        { id: 'R-2026-0001', name: 'Yetkisiz Ağ Erişimi',       cat: catBT.id,   p: 3, i: 4, rp: 2, ri: 3 },
        { id: 'R-2026-0002', name: 'Veri Sızıntısı',            cat: catGuv.id,  p: 4, i: 5, rp: 2, ri: 4 },
        { id: 'R-2026-0003', name: 'Sistem Kesintisi',           cat: catOps.id,  p: 3, i: 4, rp: 1, ri: 4 },
        { id: 'R-2026-0004', name: 'Uyumsuzluk Riski',          cat: catUyum.id, p: 2, i: 4, rp: 2, ri: 3 },
        { id: 'R-2026-0005', name: 'İş Sürekliliği Riski',      cat: catOps.id,  p: 2, i: 5, rp: 2, ri: 4 },
        { id: 'R-2026-0006', name: 'Yazılım Güvenlik Açığı',    cat: catBT.id,   p: 4, i: 3, rp: 2, ri: 3 },
        { id: 'R-2026-0007', name: 'Tedarikçi Riski',           cat: catOps.id,  p: 2, i: 3, rp: 2, ri: 2 },
        { id: 'R-2026-0008', name: 'İçeriden Tehdit',           cat: catGuv.id,  p: 3, i: 4, rp: 2, ri: 3 },
        { id: 'R-2026-0009', name: 'Kimlik Avı Saldırısı',      cat: catGuv.id,  p: 4, i: 3, rp: 2, ri: 2 },
        { id: 'R-2026-0010', name: 'Veri Bütünlüğü Riski',      cat: catBT.id,   p: 3, i: 4, rp: 2, ri: 3 },
    ];
    const risks: any[] = [];
    for (const r of riskDefs) {
        const gmy = randOf([gmyBT, gmyOps, gmyIs]);
        const sorumlu = randOf([uAna1, uAna2]);
        risks.push(await prisma.risk.create({ data: {
            riskId: r.id, name: r.name, description: `${r.name} — kapsamlı risk açıklaması`,
            status: 'ASSESSED', ownerId: randOf([uAna1, uAna2, uMgr1]).id, categoryId: r.cat,
            gmyId: gmy.id, ilgiliGmy: gmy.name,
            riskSorumlusuId: sorumlu.id, riskSorumlusu: `${sorumlu.firstName} ${sorumlu.lastName}`,
            inherentProbability: r.p, inherentImpact: r.i, inherentRiskScore: r.p * r.i,
            residualProbability: r.rp, residualImpact: r.ri, residualRiskScore: r.rp * r.ri,
        }}));
    }
    console.log('✅ 10 risk');

    // ── 6. Kontroller ────────────────────────────────────────────────────────
    const cDefs = [
        { name: 'Ağ Erişim Hakları Gözden Geçirmesi',       type: 'BT',     freq: 'MONTHLY',    dir: dirBTAg, mehaz: 'BDDK 7.1.3' },
        { name: 'Güvenlik Duvarı Kural Denetimi',            type: 'BT',     freq: 'MONTHLY',    dir: dirBG,   mehaz: 'ISO 27001 A.13' },
        { name: 'Uygulama Erişim Log Kontrolü',              type: 'BT',     freq: 'MONTHLY',    dir: dirUG,   mehaz: 'BDDK 7.2.1' },
        { name: 'Sunucu Yama Uyum Kontrolü',                 type: 'BT',     freq: 'MONTHLY',    dir: dirAO,   mehaz: 'ISO 27001 A.12.6' },
        { name: 'Yedekleme Doğrulama Testi',                 type: 'BT',     freq: 'MONTHLY',    dir: dirAO,   mehaz: 'BDDK 8.3.1' },
        { name: 'Sızdırmazlık Testi (Penetrasyon)',          type: 'BT',     freq: 'QUARTERLY',  dir: dirBG,   mehaz: 'ISO 27001 A.14.2', months: ['Mart','Haziran','Eylül','Aralık'] },
        { name: 'Veri Sınıflandırma Uyumluluk Kontrolü',    type: 'BT',     freq: 'QUARTERLY',  dir: dirBG,   mehaz: 'GDPR Art.5',       months: ['Mart','Haziran','Eylül','Aralık'] },
        { name: 'Uygulama Güvenlik Kodu Gözden Geçirme',    type: 'BT',     freq: 'QUARTERLY',  dir: dirUG,   mehaz: 'OWASP Top 10',     months: ['Mart','Haziran','Eylül','Aralık'] },
        { name: 'Ağ Bant Genişliği Kapasite Planlaması',    type: 'BT',     freq: 'QUARTERLY',  dir: dirBTAg, mehaz: 'BDDK 8.1',         months: ['Mart','Haziran','Eylül','Aralık'] },
        { name: 'BCP Test Tatbikatı',                        type: 'BT',     freq: 'SEMI_ANNUAL',dir: dirAO,   mehaz: 'ISO 22301',        months: ['Mart','Eylül'] },
        { name: 'Bordro Doğrulama Kontrolü',                 type: 'BT_DISI',freq: 'MONTHLY',    dir: dirISY,  mehaz: 'İK-03' },
        { name: 'Tedarikçi Fatura Mutabakatı',               type: 'BT_DISI',freq: 'MONTHLY',    dir: dirISY,  mehaz: 'SAT-02' },
        { name: 'Nakit Yönetim Limitleri Kontrolü',          type: 'BT_DISI',freq: 'MONTHLY',    dir: dirISY,  mehaz: 'BDDK 5.2' },
        { name: 'Müşteri Şikayet Takip Kontrolü',            type: 'BT_DISI',freq: 'MONTHLY',    dir: dirISY,  mehaz: 'MÜŞ-01' },
        { name: 'Operasyonel Risk Göstergesi Takibi',        type: 'BT_DISI',freq: 'MONTHLY',    dir: dirISY,  mehaz: 'BDDK 3.1' },
        { name: 'Kredi Riski Portföy Değerlendirmesi',       type: 'BT_DISI',freq: 'QUARTERLY',  dir: dirISY,  mehaz: 'Basel III',        months: ['Mart','Haziran','Eylül','Aralık'] },
        { name: 'Yasal Mevzuat Uyum Değerlendirmesi',        type: 'BT_DISI',freq: 'QUARTERLY',  dir: dirISY,  mehaz: 'SPK 5.1',          months: ['Mart','Haziran','Eylül','Aralık'] },
        { name: 'Personel Yetki Matrisi Gözden Geçirme',    type: 'BT_DISI',freq: 'QUARTERLY',  dir: dirISY,  mehaz: 'YET-01',           months: ['Mart','Haziran','Eylül','Aralık'] },
        { name: 'İş Sürekliliği Planı Güncelleme',           type: 'BT_DISI',freq: 'SEMI_ANNUAL',dir: dirISY,  mehaz: 'ISO 22301',        months: ['Haziran','Aralık'] },
        { name: 'KVKK Uyumluluk Değerlendirmesi',            type: 'BT',     freq: 'SEMI_ANNUAL',dir: dirBG,   mehaz: 'KVKK Md.12',       months: ['Haziran','Aralık'] },
        { name: 'ISO 27001 İç Denetim',                      type: 'BT',     freq: 'ANNUAL',     dir: dirBG,   mehaz: 'ISO 27001',        months: ['Mart'] },
        { name: 'Yıllık Risk Değerlendirmesi',               type: 'BT_DISI',freq: 'ANNUAL',     dir: dirISY,  mehaz: 'BDDK 1.1',         months: ['Ocak'] },
        { name: 'Tüm Kullanıcı Hesapları Yıllık Gözden Geçirme', type: 'BT', freq: 'ANNUAL',    dir: dirBTAg, mehaz: 'ISO 27001 A.9',    months: ['Ocak'] },
        { name: 'Kritik Sistem Değişiklik Kontrolü',          type: 'BT',    freq: 'AD_HOC',     dir: dirAO,   mehaz: 'ITIL',             months: ['Ocak'] },
        { name: 'Acil Durum Müdahale Tatbikatı',              type: 'BT',    freq: 'AD_HOC',     dir: dirBG,   mehaz: 'ISO 27001 A.16',   months: ['Şubat'] },
        { name: 'Güvenlik Olay Log Taraması',                 type: 'BT',    freq: 'WEEKLY',     dir: dirBG,   mehaz: 'SOC Prosedürü' },
        { name: 'Yedekleme Tamamlanma Doğrulama',             type: 'BT',    freq: 'WEEKLY',     dir: dirAO,   mehaz: 'YD-01' },
        { name: 'Kritik Servis Sağlık Kontrolü',              type: 'BT',    freq: 'DAILY',      dir: dirAO,   mehaz: 'SLA' },
        { name: 'Fraud Alarm Gözden Geçirme',                 type: 'BT_DISI',freq: 'DAILY',     dir: dirISY,  mehaz: 'MASAK 2.1' },
        { name: 'Döviz Pozisyon Limiti Kontrolü',              type: 'BT_DISI',freq: 'DAILY',     dir: dirISY,  mehaz: 'BDDK 5.3' },
    ];

    let ctrlNum = 1;
    const controls: any[] = [];
    for (const def of cDefs) {
        const owner = randOf([uMgr1, uMgr2, uAud1, uAud2, uAud3]);
        const c = await prisma.control.create({ data: {
            controlId: `BTK-${(ctrlNum++).toString().padStart(4, '0')}`, // ana kod standardı (control-code.util.ts)
            name: def.name,
            description: `${def.name} için kapsamlı test prosedürü. Dayanak: ${def.mehaz}`,
            type: def.type as any,
            nature: randOf(['PREVENTIVE', 'DETECTIVE']) as any,
            automation: randOf(['MANUAL', 'AUTOMATED', 'SEMI_AUTOMATED']) as any,
            frequency: def.freq as any,
            status: 'ACTIVE',
            directorateId: def.dir.id,
            directorate: def.dir.name,
            gmy: def.dir.gmy,
            mehaz: def.mehaz,
            selectedMonths: (def as any).months || [],
            technicalDepth: ((ctrlNum - 2) % 3) + 1, // DERINLIK 1-3 → takvimde varsayılan tahmini süre/iş yükü
            ownerId: owner.id,
            testPerformerId: randOf(auditors).id,
            reviewerId: randOf(managers).id,
            effectivenessStatus: randOf(['NOT_TESTED','EFFECTIVE','PARTIALLY_EFFECTIVE','INEFFECTIVE']) as any,
            testSteps: `1. İlgili sisteme erişin\n2. Kayıtları gözden geçirin\n3. Anormallikleri raporlayın`,
        }});
        controls.push(c);
    }
    console.log(`✅ ${controls.length} kontrol`);

    // Risk-Kontrol eşleştirme
    for (let i = 0; i < controls.length; i++) {
        try {
            await prisma.controlRiskMapping.create({ data: { controlId: controls[i].id, riskId: risks[i % risks.length].id, mappingType: 'PRIMARY' } });
        } catch { /* duplicate ok */ }
    }

    // ── Risk Yönetimi Kontrolleri (RiskControl) & Aksiyonları (RiskAction) ───
    console.log('🎯 Risk Yönetimi Kontrolleri ve Aksiyonları ekleniyor...');
    const riskR10 = risks.find(r => r.riskId === 'R-2026-0010');
    if (riskR10) {
        const rc1 = await prisma.riskControl.create({
            data: {
                kontrolId: 'RC-2026-0001',
                kontrolTanimi: 'Veri tabanı bütünlük kısıtlarının günlük otomatik kontrolü ve raporlanması.',
                kontrolTuru: 'Önleyici',
                kontrolIslevi: 'Otomatik',
                birSeviyeKontrolSikligi: 'Günlük',
                kontrolPuani: 4.0,
                kontrolSkoru: '16',
                butunlesikKontrolSeviyesi: 'YÜKSEK',
                status: 'AKTIF',
                risks: {
                    create: {
                        riskId: riskR10.id
                    }
                }
            }
        });

        const rc2 = await prisma.riskControl.create({
            data: {
                kontrolId: 'RC-2026-0002',
                kontrolTanimi: 'Kritik veri tablolarındaki şüpheli değişiklikler için günlük audit log analizi yapılması.',
                kontrolTuru: 'Tespit Edici',
                kontrolIslevi: 'Yarı Otomatik',
                birSeviyeKontrolSikligi: 'Günlük',
                kontrolPuani: 3.0,
                kontrolSkoru: '12',
                butunlesikKontrolSeviyesi: 'ORTA',
                status: 'AKTIF',
                risks: {
                    create: {
                        riskId: riskR10.id
                    }
                }
            }
        });

        await prisma.riskAction.create({
            data: {
                aksiyonId: 'RA-2026-0001',
                aksiyonTanimi: 'Veri bütünlüğü kontrolü raporlama şablonlarının otomatik maile bağlanması.',
                aksiyonSahibi: 'Ayşe Şahin',
                status: 'DEVAM_EDIYOR',
                hedeflenenTamamlanmaTarihi: futureDate(45),
                riskControlId: rc1.id,
                risks: {
                    create: {
                        riskId: riskR10.id
                    }
                }
            }
        });

        await prisma.riskAction.create({
            data: {
                aksiyonId: 'RA-2026-0002',
                aksiyonTanimi: 'Şüpheli değişiklik audit alarm limitlerinin revize edilmesi.',
                aksiyonSahibi: 'Ahmet Yılmaz',
                status: 'ACIK',
                hedeflenenTamamlanmaTarihi: futureDate(60),
                riskControlId: rc2.id,
                risks: {
                    create: {
                        riskId: riskR10.id
                    }
                }
            }
        });
        console.log('✅ Risk Yönetimi RYK Kontrolleri ve Aksiyonları eklendi.');
    }

    // ── 7. Kontrol Testleri (Frekansa Dayalı Üretim) ─────────────────────────
    // Test kodu: {yıl}-{ana kod}-T{sıra}; sıra kontrol+yıl bazında (test-code.util.ts ile aynı).
    const controlTests: any[] = [];
    const currentYear = 2026;
    const now = new Date();
    const currentMonth = now.getMonth(); // 0-indexed

    for (const ctrl of controls) {
        // Gerçek akışla aynı yapı: kontrol → yıl kapsamı (ControlYearScope) → dönem görevleri.
        // Dönemler uygulamanın kendi motoruyla (computeScopePeriods) hesaplanır; testler
        // year/scopeId/periodKey ile kapsama bağlanır. Böylece Kontrol Testi listesi (yıl süzgeci),
        // Dönem Kontrolleri ve Yıllık Kontrol Takvimi (uygulanan plan) örnek veriyi gösterir.
        const assigneeId = ctrl.testPerformerId || ctrl.ownerId;
        // Yıllık envanter kaydı: Kontrol Envanteri yıl bağlamında yalnız bu kaydı olan kontrolleri listeler.
        await prisma.controlInventoryYear.create({ data: { controlId: ctrl.id, year: currentYear, definition: inventoryDefinition(ctrl) as any } });
        let testSeq = 0;
        const scope = await prisma.controlYearScope.create({ data: {
            controlId: ctrl.id, year: currentYear, status: 'ACTIVE',
            code: computePeriodCode(ctrl.controlId, currentYear),
            controlVersion: ctrl.version ?? 1,
            frequency: ctrl.frequency, selectedMonths: ctrl.selectedMonths ?? [], controlDate: ctrl.controlDate ?? null,
            assigneeId, secondControllerId: ctrl.reviewerId && ctrl.reviewerId !== assigneeId ? ctrl.reviewerId : null,
            addedById: uAdmin.id,
        } });
        // Günlük kontroller için motor görev üretmez (uygulamayla aynı).
        const periods = computeScopePeriods(ctrl.frequency, currentYear, { selectedMonths: ctrl.selectedMonths ?? [], controlDate: ctrl.controlDate ?? null })
            .sort((a, b) => a.targetDate.getTime() - b.targetDate.getTime());
        const plannedDates = periods.map(pr => pr.targetDate);

        // Her planlanan tarih için test kaydı oluştur
        let hasIssueFinding = false; // En az 1 bulgulu test olsun
        for (let di = 0; di < plannedDates.length; di++) {
            const plannedDate = plannedDates[di];
            const testMonth = plannedDate.getMonth();
            const isPast = plannedDate < now;
            const isCurrentMonth = testMonth === currentMonth && plannedDate.getFullYear() === now.getFullYear();
            const isFuture = !isPast && !isCurrentMonth;

            let status: string;
            let findingStatus: string | null = null;
            let resultText: string | null = null;
            let evidenceSummary: string | null = null;
            let completedAt: Date | null = null;
            let approvedAt: Date | null = null;
            let approvedById: string | null = null;

            if (isPast && !isCurrentMonth) {
                // Geçmiş ay testleri — gerçekçi dağılım
                const roll = Math.random();
                if (!hasIssueFinding && di === Math.min(2, plannedDates.length - 1)) {
                    // İlk birkaç testten birinde bulgu olsun
                    status = 'TAMAMLANDI';
                    findingStatus = 'BULGUSU_VAR';
                    resultText = 'Test sırasında kontrol zayıflığı tespit edildi.';
                    evidenceSummary = 'Eksiklik kanıtları doküman halinde hazır.';
                    completedAt = new Date(plannedDate.getTime() + randInt(1, 5) * 86400000);
                    hasIssueFinding = true;
                } else if (roll < 0.65) {
                    status = 'ONAYLANDI';
                    findingStatus = 'BULGUSU_YOK';
                    resultText = 'Test başarıyla tamamlandı, bulgu tespit edilmedi.';
                    evidenceSummary = 'Sistem kayıtları kontrol edildi.';
                    completedAt = new Date(plannedDate.getTime() + randInt(1, 5) * 86400000);
                    approvedAt = new Date(completedAt.getTime() + randInt(1, 3) * 86400000);
                    approvedById = randOf(managers).id;
                } else if (roll < 0.85) {
                    status = 'TAMAMLANDI';
                    findingStatus = 'BULGUSU_YOK';
                    resultText = 'Kontrol testi tamamlandı, onay bekliyor.';
                    evidenceSummary = 'İlgili belgeler incelendi.';
                    completedAt = new Date(plannedDate.getTime() + randInt(1, 5) * 86400000);
                } else {
                    status = 'DEVAM_EDIYOR';
                }
            } else if (isCurrentMonth) {
                // Mevcut ay — çoğunlukla bekliyor veya devam ediyor
                status = Math.random() < 0.6 ? 'BEKLIYOR' : 'DEVAM_EDIYOR';
            } else {
                // Gelecek aylar — hepsi bekliyor
                status = 'BEKLIYOR';
            }

            const period = periods[di];
            const occurrence = await prisma.controlPlanningOccurrence.create({ data: { scopeId: scope.id, periodKey: period.periodKey } });
            testSeq += 1;
            const test = await prisma.controlTest.create({ data: {
                testNo: `${computePeriodCode(ctrl.controlId, currentYear)}-T${testSeq}`,
                testSequence: testSeq,
                planningOccurrenceId: occurrence.id,
                controlId: ctrl.id,
                isAutoGenerated: true,
                plannedDate,
                year: currentYear,
                scopeId: scope.id,
                periodKey: period.periodKey,
                periodLabel: period.periodLabel,
                periodStart: period.start,
                periodEnd: period.end,
                secondControllerId: scope.secondControllerId,
                status: status as any,
                findingStatus: findingStatus as any,
                resultText,
                evidenceSummary,
                completedAt,
                approvedAt,
                approvedById,
                assigneeId,
                directorateId: ctrl.directorateId,
            }});
            controlTests.push(test);
        }

        // Kontrolün son test tarihini güncelle
        const lastCompleted = controlTests
            .filter(t => t.controlId === ctrl.id && t.completedAt)
            .sort((a, b) => new Date(b.completedAt).getTime() - new Date(a.completedAt).getTime())[0];
        if (lastCompleted) {
            await prisma.control.update({ where: { id: ctrl.id }, data: { lastTestDate: lastCompleted.completedAt } });
        }
    }
    console.log(`✅ ${controlTests.length} kontrol testi`);

    // ── 8. Bulgular ──────────────────────────────────────────────────────────
    const issueTests = controlTests.filter(t => t.findingStatus === 'BULGUSU_VAR');
    const fTemplates = [
        { summary: 'Ağ Erişim Hakları Gözden Geçirme Eksikliği',   desc: 'Ağ erişim hakları periyodik gözden geçirilmemektedir.' },
        { summary: 'Yetkisiz Güvenlik Duvarı Değişikliği',          desc: 'Güvenlik duvarı kurallarında yetkisiz değişiklik tespit edildi.' },
        { summary: 'Yetersiz Log Yönetimi',                          desc: 'Kritik sistemlerde loglama mekanizması yetersiz kalmaktadır.' },
        { summary: 'Yama Yönetim Gecikmesi',                         desc: 'Kritik yamalar belirlenen sürede uygulanmamaktadır.' },
        { summary: 'Yedekleme Test Eksikliği',                       desc: 'Yedekleme restore testleri planlandığı şekilde yapılmamaktadır.' },
        { summary: 'Kullanıcı Hesap Kontrolü Eksikliği',             desc: 'Kullanıcı hesapları yıllık gözden geçirilmemektedir.' },
        { summary: 'Tedarikçi Sözleşme Eksikliği',                   desc: 'Tedarikçi sözleşmelerinde bilgi güvenliği maddeleri eksik.' },
        { summary: 'Zayıf Kimlik Doğrulama Politikası',              desc: 'Kimlik doğrulama politikası güncel standartları karşılamamaktadır.' },
        { summary: 'BCP Tatbikat Eksikliği',                         desc: 'BCP tatbikatları planlandığı şekilde gerçekleştirilmemiştir.' },
        { summary: 'Güvenlik Farkındalık Eğitimi Eksikliği',         desc: 'Personel güvenlik farkındalık eğitimleri tamamlanmamıştır.' },
        { summary: 'Bordro Hesaplama Tutarsızlığı',                   desc: 'Bordro hesaplamalarında tutarsızlık tespit edilmiştir.' },
        { summary: 'Müşteri Şikayet Takip Eksikliği',                desc: 'Müşteri şikayet kayıt süreci takip edilmemektedir.' },
        { summary: 'ORI Raporlama Gecikmesi',                        desc: 'Operasyonel risk göstergeleri zamanında raporlanmamaktadır.' },
        { summary: 'Onay Limiti Aşımı',                              desc: 'Belirlenen eşiklerin üzerinde onay mekanizması bypass edilmiş.' },
        { summary: 'Değişiklik Yönetimi Uyumsuzluğu',               desc: 'Sistem değişiklik yönetimi prosedürüne uyulmamıştır.' },
        { summary: 'Döviz Pozisyon Limiti Aşımı',                    desc: 'Günlük döviz pozisyon limiti aşılmıştır.' },
        { summary: 'KVKK Uyumsuzluğu',                               desc: 'KVKK kapsamında veri işleme süreçlerinde eksiklik tespit edildi.' },
        { summary: 'ISO 27001 Gereklilik Eksikliği',                  desc: 'ISO 27001 gerekliliklerinin bir bölümü karşılanmamaktadır.' },
        { summary: 'Penetrasyon Testi Bulgularının Kapatılmaması',   desc: 'Penetrasyon testi sonuçlarındaki bulgular giderilmemiş.' },
        { summary: 'Yetersiz Uygulama Erişim Yetkilendirmesi',       desc: 'Kritik uygulama kaynakları için erişim yetkilendirmesi yetersiz.' },
    ];

    let fNum = 1;
    const genFId = (t?: string) => `B-2026-${(fNum++).toString().padStart(4, '0')}`;

    const wflows = ['TASLAK','MUTABAKATA_GONDERILDI','IC_KONTROL_ONAYINA_GONDERILDI','MUTABAKAT_YAPILDI'];
    const rstats = ['DEVAM_EDIYOR','KISMEN_KAPATILDI','KAPATILDI'];
    const sevs = ['CRITICAL','HIGH','MEDIUM','LOW'];

    const findings: any[] = [];
    for (let i = 0; i < Math.min(issueTests.length, 20); i++) {
        const test = issueTests[i];
        const ctrl = controls.find(c => c.id === test.controlId);
        const tmpl = fTemplates[i % fTemplates.length];
        const ftype = ctrl?.type === 'BT_DISI' ? 'IB' : 'BT';
        const sev = sevs[i % sevs.length];
        const wf = wflows[i % wflows.length];
        const rs = wf === 'MUTABAKAT_YAPILDI' ? 'KAPATILDI' : rstats[i % 3];

        const f = await prisma.finding.create({ data: {
            findingId: genFId(ftype),
            description: tmpl.desc,
            summary: tmpl.summary,
            impact: 'Kontrol zayıflığı operasyonel ve uyum risklerini artırabilir.',
            severity: sev as any,
            findingType: ftype as any,
            workflowStatus: wf as any,
            resolutionStatus: rs as any,
            status: rs === 'KAPATILDI' ? 'CLOSED' : rs === 'KISMEN_KAPATILDI' ? 'PARTIALLY_CLOSED' : 'IN_PROGRESS',
            controlId: ctrl?.id || null,
            controlTestId: test.id,
            directorateId: ctrl?.directorateId || null,
            relatedDepartment: ctrl?.directorate || null,
            gmy: ctrl?.gmy || null,
            iletisimKisisi: `${randOf(['Ahmet','Mehmet','Ayşe','Fatma'])} ${randOf(['Yılmaz','Kaya','Demir'])}`,
            assigneeId: randOf(auditors).id,
            birimCevabi: wf !== 'TASLAK' ? `Birim değerlendirmesi: ${tmpl.summary} konusunda gerekli aksiyonlar planlanmaktadır.` : null,
            internalControlAssessment: ['MUTABAKAT_YAPILDI','IC_KONTROL_ONAYINA_GONDERILDI'].includes(wf) ? `İKS değerlendirmesi: Bulgu geçerliliği teyit edilmiş, aksiyon takibi yapılmaktadır.` : null,
            closedDate: rs === 'KAPATILDI' ? pastDate(randInt(1, 15)) : null,
            testDate: rs !== 'KAPATILDI' ? futureDate(randInt(30, 90)) : null,
            source: 'CONTROL_TEST' as any,
        }});
        findings.push(f);

        // Risk eşleştirme
        try {
            await prisma.finding.update({ where: { id: f.id }, data: { linkedRisks: { connect: { id: risks[i % risks.length].id } } } });
        } catch { /* ok */ }
    }
    console.log(`✅ ${findings.length} bulgu`);

    // ── 9. Aksiyonlar ────────────────────────────────────────────────────────
    const actionSeqByFinding = new Map<string, number>();
    const genAId = (finding: { id: string; findingId: string }) => {
        const next = (actionSeqByFinding.get(finding.id) ?? 0) + 1;
        actionSeqByFinding.set(finding.id, next);
        return `A-${finding.findingId.slice(2)}-${next.toString().padStart(2, '0')}`;
    };
    const aDescs = [
        'Erişim hakları gözden geçirilecek, gereksiz yetkiler kaldırılacaktır.',
        'Güvenlik duvarı kuralları denetlenecek ve revize edilecektir.',
        'Loglama kapsamı genişletilecek, merkezi log yönetim sistemi kurulacaktır.',
        'Yama uygulaması için acil eylem planı hazırlanacaktır.',
        'Yedekleme prosedürü güncellenecek, test sıklığı artırılacaktır.',
        'Kullanıcı hesapları gözden geçirilecek, atıl hesaplar kapatılacaktır.',
        'Tedarikçi sözleşmeleri güvenlik maddeleri eklenerek yenilenecektir.',
        'Parola politikası güçlendirilecek, MFA devreye alınacaktır.',
        'BCP tatbikatı yeniden planlanacak ve tamamlanacaktır.',
        'Güvenlik farkındalık eğitim programı tüm personele verilecektir.',
    ];

    const actions: any[] = [];
    for (let i = 0; i < Math.min(findings.length, 20); i++) {
        const f = findings[i];
        const isClosed = f.resolutionStatus === 'KAPATILDI';
        const aStat = isClosed ? 'KAPATILDI' : f.resolutionStatus === 'KISMEN_KAPATILDI' ? 'TAMAMLANDI' : ['BEKLIYOR','DEVAM_EDIYOR'][i % 2];
        const dueDate = aStat === 'KAPATILDI' ? pastDate(randInt(1, 30)) : futureDate(randInt(30, 120));

        const a1 = await prisma.action.create({ data: {
            actionId: genAId(f), findingId: f.id,
            description: aDescs[i % aDescs.length],
            ownerId: randOf([uMgr1, uMgr2, ...auditors]).id,
            directorateId: f.directorateId, responsibleDepartment: f.relatedDepartment,
            status: aStat as any, dueDate,
            completedAt: aStat === 'KAPATILDI' ? pastDate(randInt(1, 15)) : null,
            notes: 'Aksiyon öncelikli takip edilmektedir.', controlId: f.controlId,
            // Örnek veri: maker-checker öncesi akışı temsil eder — onaylı başlar (migration 20261118100000 ile aynı).
            approvalState: 'ONAYLANDI', approvedAt: new Date(),
        }});
        actions.push(a1);

        if (i % 3 === 0) {
            const a2 = await prisma.action.create({ data: {
                actionId: genAId(f), findingId: f.id,
                description: `Ek düzeltici aksiyon: ${f.summary} için süreç iyileştirme çalışması.`,
                ownerId: randOf(managers).id,
                directorateId: f.directorateId,
                status: 'BEKLIYOR', dueDate: futureDate(randInt(60, 180)), controlId: f.controlId,
                approvalState: 'ONAYLANDI', approvedAt: new Date(),
            }});
            actions.push(a2);
        }

        // targetResolutionDate hesapla
        const openActs = await prisma.action.findMany({ where: { findingId: f.id, status: { not: 'KAPATILDI' } }, select: { dueDate: true } });
        if (openActs.length > 0) {
            const maxD = new Date(Math.max(...openActs.map(a => new Date(a.dueDate).getTime())));
            await prisma.finding.update({ where: { id: f.id }, data: { targetResolutionDate: maxD } });
        }
    }
    console.log(`✅ ${actions.length} aksiyon`);

    // ── 10. Bulgu Takip Çalışmaları ──────────────────────────────────────────
    const followUpSeqByAction = new Map<string, number>();
    const genFuId = (action: { id: string; actionId: string }) => {
        const next = (followUpSeqByAction.get(action.id) ?? 0) + 1;
        followUpSeqByAction.set(action.id, next);
        return `T-${action.actionId.slice(2)}-${next.toString().padStart(2, '0')}`;
    };
    const followUps: any[] = [];

    for (const action of actions.slice(0, 30)) {
        const f = findings.find(fi => fi.id === action.findingId);
        if (!f) continue;

        const fuStat = action.status === 'KAPATILDI' ? 'ONAYLANDI' : action.status === 'TAMAMLANDI' ? 'TAMAMLANDI' : 'BEKLIYOR';
        const result = fuStat === 'ONAYLANDI' ? 'YETERLI' : fuStat === 'TAMAMLANDI' ? 'YETERSIZ' : null;
        const resOut = result === 'YETERLI' ? 'KAPATILDI' : result === 'YETERSIZ' ? 'YENI_AKSIYON_GEREKLI' : 'DEVAM_EDIYOR';

        const fu = await prisma.findingFollowUp.create({ data: {
            followUpId: genFuId(action), findingId: f.id, actionId: action.id,
            status: fuStat as any, plannedDate: action.dueDate, directorateId: f.directorateId,
            birimCevabi: fuStat !== 'BEKLIYOR' ? 'Birim aksiyonları değerlendirdi ve ilerleme bildirdi.' : null,
            currentStatusDetail: fuStat !== 'BEKLIYOR' ? `${f.summary} konusunda alınan aksiyonlar devam etmektedir.` : null,
            internalControlAssessment: ['ONAYLANDI','TAMAMLANDI'].includes(fuStat) ? 'İKS değerlendirmesi tamamlandı.' : null,
            result: result as any, resolutionOutcome: resOut as any,
            evaluatorId: ['ONAYLANDI','TAMAMLANDI'].includes(fuStat) ? randOf(managers).id : null,
            evaluatedAt: ['ONAYLANDI','TAMAMLANDI'].includes(fuStat) ? pastDate(randInt(1,10)) : null,
            approvalStatus: fuStat === 'ONAYLANDI' ? 'ONAYLANDI' : 'BEKLIYOR',
            approvedBy: fuStat === 'ONAYLANDI' ? randOf(managers).id : null,
            approvedAt: fuStat === 'ONAYLANDI' ? pastDate(randInt(1,5)) : null,
        }});
        followUps.push(fu);
    }
    console.log(`✅ ${followUps.length} takip çalışması`);

    await prisma.recordCounter.upsert({ where: { scope: 'finding:2026' }, update: { value: fNum - 1 }, create: { scope: 'finding:2026', value: fNum - 1 } });
    for (const [findingId, value] of actionSeqByFinding) {
        const scope = `action:${findingId}`;
        await prisma.recordCounter.upsert({ where: { scope }, update: { value }, create: { scope, value } });
    }
    for (const [actionId, value] of followUpSeqByAction) {
        const scope = `followup:${actionId}`;
        await prisma.recordCounter.upsert({ where: { scope }, update: { value }, create: { scope, value } });
    }
    console.log('✅ Hiyerarşik RecordCounter kapsamları seed verisiyle senkronize edildi');

    // ── 11. Audit Trail & StatusLog ──────────────────────────────────────────
    for (const f of findings.slice(0, 10)) {
        await prisma.findingStatusLog.create({ data: {
            findingId: f.id,
            text: `${f.summary} için ilk değerlendirme tamamlandı. Aksiyon planı hazırlanmaktadır.`,
            authorId: randOf(auditors).id, authorName: 'İKS Çalışanı',
        }});
        await prisma.findingStatusHistory.create({ data: {
            findingId: f.id, operation: 'FINDING_CREATED', changeType: 'FINDING_CREATED',
            userId: randOf(auditors).id, evaluator: 'Sistem',
            explanation: `Bulgu kaydı oluşturuldu: ${f.findingId}`,
            workflowStatus: 'TASLAK' as any,
        }});
    }

    // ── 12. Attachments ──────────────────────────────────────────────────────
    for (let i = 0; i < 10; i++) {
        await prisma.attachment.create({ data: {
            fileName: `kanit-${i+1}-${Date.now()}.pdf`, originalName: `Kanıt Belgesi ${i+1}.pdf`,
            mimeType: 'application/pdf', sizeBytes: randInt(50000, 2000000),
            entityType: i % 2 === 0 ? 'FINDING' : 'CORRECTIVE_ACTION',
            entityId: i % 2 === 0 ? (findings[i % findings.length]?.id || 'na') : (actions[i % actions.length]?.id || 'na'),
            uploadedById: randOf(auditors).id,
        }});
    }

    // ── Risk Simülasyonu: SIM_METHODOLOGY_V1 (aktif sürüm) ──────────────────
    await prisma.simulationMethodology.create({ data: {
        version: METHODOLOGY_V1.version, config: METHODOLOGY_V1 as any, isActive: true,
        changeNote: 'İlk sürüm — calculation-engine.ts::METHODOLOGY_V1 ile birebir.',
        createdById: uAdmin.id,
    }});
    console.log('✅ SIM_METHODOLOGY_V1 (Risk Simülasyonu) aktif sürüm olarak eklendi');

    // ── 13. Parametreler ─────────────────────────────────────────────────────
    await prisma.parameter.createMany({ data: [
        { category: 'SLA', key: 'finding_close_days_critical', value: 30, description: 'KZ kapanma SLA (gün)' },
        { category: 'SLA', key: 'finding_close_days_high',     value: 60, description: 'KD kapanma SLA (gün)' },
        { category: 'SLA', key: 'finding_close_days_medium',   value: 90, description: 'ÖK kapanma SLA (gün)' },
        { category: 'GENERAL', key: 'app_name',    value: 'RMIC - İç Kontrol Sistemi' },
        { category: 'GENERAL', key: 'current_year', value: 2026 },
    ]});

    // ── Planlama yılı, parametreler ve ekip/kapasite ─────────────────────────
    // Takvimde iş yükü/kapasite göstergeleri ve kontrolcü seçimi ekip üyeliğine dayanır.
    for (const planYear of [currentYear, currentYear + 1]) {
        await prisma.planningYear.create({ data: { year: planYear, status: 'ACTIVE', createdById: uAdmin.id, note: 'Seed' } });
        await prisma.planningParameter.createMany({
            data: DEFAULT_PLANNING_PARAMS.map(p => ({
                year: planYear, group: p.group, code: p.code, name: p.name, description: p.description ?? null, parentCode: p.parentCode ?? null,
                value: p.value === null || p.value === undefined ? Prisma.JsonNull : (p.value as Prisma.InputJsonValue), isActive: p.isActive !== false, isSystem: !!p.isSystem, sortOrder: p.sortOrder ?? 0,
            })),
            skipDuplicates: true,
        });
        await prisma.planningTeamMember.createMany({
            data: [...auditors, ...managers, uBurak].map(u => ({ year: planYear, userId: u.id, isActive: true, roleTitle: managers.includes(u) ? 'Yönetici' : 'İç Kontrol Uzmanı', expertiseCodes: [], areaCodes: [] })),
        });
    }
    console.log('✅ Planlama yılları, parametreler ve ekip/kapasite');

    // ── Özet ─────────────────────────────────────────────────────────────────
    console.log('\n🎉 Seed tamamlandı!');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log(`👥 Kullanıcılar:         10`);
    console.log(`🏢 Direktörlükler:        5`);
    console.log(`🔒 Kontroller:           ${controls.length}`);
    console.log(`🧪 Kontrol Testleri:     ${controlTests.length}`);
    console.log(`🔍 Bulgular:             ${findings.length}`);
    console.log(`⚡ Aksiyonlar:           ${actions.length}`);
    console.log(`📋 Takip Çalışmaları:    ${followUps.length}`);
    console.log(`⚠️  Riskler:              ${risks.length}`);
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('\n🔑 Giriş bilgileri:');
    console.log('   admin@rmic.com  |  burak@rmic.com  →  Test1234!');
}

main()
    .catch(e => { console.error('❌ Seed hatası:', e); process.exit(1); })
    .finally(async () => { await prisma.$disconnect(); await pool.end(); });
