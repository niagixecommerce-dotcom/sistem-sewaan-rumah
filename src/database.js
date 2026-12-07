const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const vault = require('./cryptoVault');
const { analyzeContract } = require('./aiAnalyzer');
const { generateFormalAgreement } = require('./agreementGenerator');

const DATA_DIR = path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'rentguard.db');
let db = new DatabaseSync(DB_PATH);

const PLANS = {
  starter: {
    id: 'starter',
    name: 'Starter (Percuma)',
    priceMyr: 0,
    maxContracts: 2,
    features: [
      'Maksimum 2 kontrak aktif',
      'Penjana surat perjanjian sedia mati setem',
      'Enkripsi AES-256-GCM & tandatangan Ed25519',
      'Rekod bayaran sewa bulanan asas'
    ]
  },
  pro: {
    id: 'pro',
    name: 'Pro Landlord',
    priceMyr: 49,
    maxContracts: 15,
    features: [
      'Sehingga 15 kontrak aktif',
      'Analisis klausa AI penuh & pengesanan risiko',
      'Sokongan Agen Hartanah & saksi digital',
      'Pemantauan & pengesahan bayaran sewa bulanan'
    ]
  },
  enterprise: {
    id: 'enterprise',
    name: 'Enterprise Agensi',
    priceMyr: 199,
    maxContracts: 9999,
    features: [
      'Kontrak & hartanah tanpa had',
      'Kawalan akses berbilang agen (RBAC)',
      'Pemantauan kutipan sewa portfolio',
      'Keutamaan pematuhan LHDN & log audit'
    ]
  }
};

function initSchema() {
  // Check if existing schema lacks 'agent' role or 'rent_payments' table (upgrade from v1)
  const usersTable = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'").get();
  if (usersTable && !usersTable.sql.includes("'agent'")) {
    db.close();
    if (fs.existsSync(DB_PATH)) fs.unlinkSync(DB_PATH);
    db = new DatabaseSync(DB_PATH);
  }

  db.exec(`
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('landlord', 'agent', 'tenant', 'admin')),
      subscription_plan TEXT NOT NULL DEFAULT 'starter',
      public_key_pem TEXT NOT NULL,
      private_key_enc TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS properties (
      id TEXT PRIMARY KEY,
      landlord_id TEXT NOT NULL,
      agent_id TEXT,
      title TEXT NOT NULL,
      address TEXT NOT NULL,
      monthly_rent REAL NOT NULL,
      deposit_months REAL NOT NULL DEFAULT 2.5,
      status TEXT NOT NULL DEFAULT 'available',
      created_at TEXT NOT NULL,
      FOREIGN KEY(landlord_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS contracts (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL,
      landlord_id TEXT NOT NULL,
      agent_id TEXT,
      agent_email TEXT,
      tenant_id TEXT,
      tenant_email TEXT NOT NULL,
      tenant_profile_json TEXT NOT NULL DEFAULT '{}',
      rental_terms_json TEXT NOT NULL DEFAULT '{}',
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      encrypted_content TEXT NOT NULL,
      iv TEXT NOT NULL,
      auth_tag TEXT NOT NULL,
      content_hash_sha256 TEXT NOT NULL,
      risk_score INTEGER NOT NULL DEFAULT 0,
      risk_level TEXT NOT NULL DEFAULT 'low',
      protection_grade TEXT NOT NULL DEFAULT 'A',
      ai_summary TEXT NOT NULL,
      ai_analysis_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      stamped_doc_name TEXT,
      stamped_doc_data TEXT,
      stamped_adjudication_no TEXT,
      stamped_at TEXT,
      stamped_by TEXT,
      FOREIGN KEY(property_id) REFERENCES properties(id),
      FOREIGN KEY(landlord_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS signatures (
      id TEXT PRIMARY KEY,
      contract_id TEXT NOT NULL,
      signer_id TEXT NOT NULL,
      signer_name TEXT NOT NULL,
      signer_email TEXT NOT NULL,
      signer_role TEXT NOT NULL,
      signature_b64 TEXT NOT NULL,
      signed_hash_sha256 TEXT NOT NULL,
      public_key_pem TEXT NOT NULL,
      signed_at TEXT NOT NULL,
      FOREIGN KEY(contract_id) REFERENCES contracts(id),
      FOREIGN KEY(signer_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS rent_payments (
      id TEXT PRIMARY KEY,
      contract_id TEXT NOT NULL,
      tenant_id TEXT,
      tenant_email TEXT NOT NULL,
      month_label TEXT NOT NULL,
      amount_myr REAL NOT NULL,
      payment_method TEXT NOT NULL,
      reference_no TEXT NOT NULL,
      paid_date TEXT NOT NULL,
      receipt_name TEXT,
      receipt_data TEXT,
      notes TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'verified', 'rejected')),
      verified_by TEXT,
      verified_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY(contract_id) REFERENCES contracts(id)
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      user_email TEXT,
      action TEXT NOT NULL,
      resource_type TEXT NOT NULL,
      resource_id TEXT,
      details TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'SUCCESS',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS subscriptions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      plan TEXT NOT NULL,
      price_myr REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      renewed_at TEXT NOT NULL,
      FOREIGN KEY(user_id) REFERENCES users(id)
    );
  `);

  // Safe migration for existing DBs lacking stamped_doc_* columns
  const cols = db.prepare('PRAGMA table_info(contracts)').all().map((c) => c.name);
  const stampedCols = [
    ['stamped_doc_name', 'TEXT'],
    ['stamped_doc_data', 'TEXT'],
    ['stamped_adjudication_no', 'TEXT'],
    ['stamped_at', 'TEXT'],
    ['stamped_by', 'TEXT']
  ];
  for (const [col, type] of stampedCols) {
    if (!cols.includes(col)) {
      db.exec(`ALTER TABLE contracts ADD COLUMN ${col} ${type}`);
    }
  }
}

function logAudit({ userId = null, userEmail = 'system', action, resourceType, resourceId = null, details, status = 'SUCCESS' }) {
  db.prepare(`
    INSERT INTO audit_logs (id, user_id, user_email, action, resource_type, resource_id, details, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    crypto.randomUUID(),
    userId,
    userEmail,
    action,
    resourceType,
    resourceId,
    details,
    status,
    new Date().toISOString()
  );
}

function seedDemoData() {
  const existing = db.prepare('SELECT COUNT(*) as cnt FROM users').get();
  if (existing.cnt > 0) return;

  const now = new Date().toISOString();
  const nextYear = new Date(Date.now() + 365 * 24 * 3600 * 1000).toISOString();

  const usersToCreate = [
    { id: 'usr-landlord-1', name: 'Ahmad Razak (Tuan Rumah)', email: 'ahmad@rentguard.my', role: 'landlord', plan: 'pro' },
    { id: 'usr-agent-1', name: 'Farid Kamil (Agen REN 48210)', email: 'farid@agent.my', role: 'agent', plan: 'pro' },
    { id: 'usr-tenant-1', name: 'Siti Nurhaliza (Penyewa)', email: 'siti@tenant.my', role: 'tenant', plan: 'starter' },
    { id: 'usr-admin-1', name: 'Admin Keselamatan', email: 'admin@rentguard.my', role: 'admin', plan: 'enterprise' }
  ];

  const insertUser = db.prepare(`
    INSERT INTO users (id, name, email, password_hash, role, subscription_plan, public_key_pem, private_key_enc, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const userKeys = {};
  for (const u of usersToCreate) {
    const kp = vault.generateSigningKeypair();
    userKeys[u.id] = kp;
    insertUser.run(
      u.id,
      u.name,
      u.email,
      vault.hashPassword('RentGuard2026!'),
      u.role,
      u.plan,
      kp.publicKeyPem,
      kp.encryptedPrivateKeyJson,
      now
    );
  }

  db.prepare(`
    INSERT INTO subscriptions (id, user_id, plan, price_myr, status, renewed_at)
    VALUES (?, ?, ?, ?, 'active', ?)
  `).run(crypto.randomUUID(), 'usr-landlord-1', 'pro', 49, now);

  const prop1 = {
    id: 'prop-1',
    landlord_id: 'usr-landlord-1',
    agent_id: 'usr-agent-1',
    title: 'Kondominium Residensi Harmoni, Bangsar',
    address: 'Unit A-12-05, Jalan Maarof, 59000 Bangsar, Kuala Lumpur',
    monthly_rent: 2400,
    deposit_months: 2.5
  };
  const prop2 = {
    id: 'prop-2',
    landlord_id: 'usr-landlord-1',
    agent_id: 'usr-agent-1',
    title: 'Rumah Teres 2 Tingkat, Seksyen 7',
    address: 'No. 18, Jalan Kristal 7/68, 40000 Shah Alam, Selangor',
    monthly_rent: 1850,
    deposit_months: 4.0
  };

  const insertProp = db.prepare(`
    INSERT INTO properties (id, landlord_id, agent_id, title, address, monthly_rent, deposit_months, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertProp.run(prop1.id, prop1.landlord_id, prop1.agent_id, prop1.title, prop1.address, prop1.monthly_rent, prop1.deposit_months, 'occupied', now);
  insertProp.run(prop2.id, prop2.landlord_id, prop2.agent_id, prop2.title, prop2.address, prop2.monthly_rent, prop2.deposit_months, 'available', now);

  // Contract 1: Formal LHDN-ready agreement generated with full tenant profile
  const tenantProfile1 = {
    fullName: 'Siti Nurhaliza binti Tarudin',
    icNumber: '920415-10-5432',
    phone: '012-345 6789',
    email: 'siti@tenant.my',
    originAddress: 'No. 45, Taman Melawati, 53100 Kuala Lumpur',
    employer: 'Petronas Digital Sdn Bhd',
    emergencyContact: 'Pn. Salmah (019-888 7766)'
  };
  const terms1 = {
    startDate: '2026-10-01',
    durationMonths: 12,
    monthlyRent: 2400,
    securityDepositMonths: 2,
    utilityDepositMonths: 0.5,
    paymentDueDay: 5,
    landlordIc: '800101-14-5521',
    bankInfo: 'Maybank Islamic — 5640 1234 8890 (Ahmad Razak)',
    agentRen: 'REN 48210'
  };

  const safeContractText = generateFormalAgreement({
    property: prop1,
    landlord: usersToCreate[0],
    agent: usersToCreate[1],
    tenant: tenantProfile1,
    terms: terms1
  });
  const enc1 = vault.encryptDocument(safeContractText);
  const ai1 = analyzeContract(safeContractText);

  db.prepare(`
    INSERT INTO contracts (
      id, property_id, landlord_id, agent_id, agent_email, tenant_id, tenant_email,
      tenant_profile_json, rental_terms_json, title, status,
      encrypted_content, iv, auth_tag, content_hash_sha256,
      risk_score, risk_level, protection_grade, ai_summary, ai_analysis_json,
      created_at, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    'ctr-1001',
    'prop-1',
    'usr-landlord-1',
    'usr-agent-1',
    'farid@agent.my',
    'usr-tenant-1',
    'siti@tenant.my',
    JSON.stringify(tenantProfile1),
    JSON.stringify(terms1),
    'Perjanjian Sewaan Bangsar (Unit A-12-05)',
    'active',
    enc1.encryptedHex,
    enc1.ivHex,
    enc1.authTagHex,
    enc1.sha256Hex,
    ai1.riskScore,
    ai1.riskLevel,
    ai1.protectionGrade,
    ai1.executiveSummary,
    JSON.stringify(ai1),
    now,
    nextYear
  );

  const sigLandlord = vault.signDocumentHash(enc1.sha256Hex, userKeys['usr-landlord-1'].encryptedPrivateKeyJson);
  const sigTenant = vault.signDocumentHash(enc1.sha256Hex, userKeys['usr-tenant-1'].encryptedPrivateKeyJson);
  const sigAgent = vault.signDocumentHash(enc1.sha256Hex, userKeys['usr-agent-1'].encryptedPrivateKeyJson);

  const insertSig = db.prepare(`
    INSERT INTO signatures (id, contract_id, signer_id, signer_name, signer_email, signer_role, signature_b64, signed_hash_sha256, public_key_pem, signed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertSig.run(crypto.randomUUID(), 'ctr-1001', 'usr-landlord-1', usersToCreate[0].name, usersToCreate[0].email, 'landlord', sigLandlord, enc1.sha256Hex, userKeys['usr-landlord-1'].publicKeyPem, now);
  insertSig.run(crypto.randomUUID(), 'ctr-1001', 'usr-tenant-1', usersToCreate[2].name, usersToCreate[2].email, 'tenant', sigTenant, enc1.sha256Hex, userKeys['usr-tenant-1'].publicKeyPem, now);
  insertSig.run(crypto.randomUUID(), 'ctr-1001', 'usr-agent-1', usersToCreate[1].name, usersToCreate[1].email, 'agent', sigAgent, enc1.sha256Hex, userKeys['usr-agent-1'].publicKeyPem, now);

  // Contract 2: High Risk Draft
  const riskyContractText = `DRAF PERJANJIAN SEWAAN RUMAH TERES SEKSYEN 7
Premis: No. 18, Jalan Kristal 7/68, Seksyen 7, Shah Alam.
1. Sewa & Deposit: Sewa bulanan ialah RM 1,850. Penyewa dikehendaki membayar 4 bulan deposit sekuriti sebelum masuk. Sekiranya berlaku kelewatan bayaran melebihi 3 hari, denda lewat RM 150 sehari dikenakan dan deposit akan hangus sepenuhnya.
2. Pengusiran & Akses: Tuan rumah berhak masuk ke premis bila-bila masa tanpa notis awal untuk pemeriksaan. Jika sewa tertunggak, tuan rumah boleh halau serta-merta dan potong bekalan air dan elektrik tanpa perintah mahkamah.
3. Pembaikan: Penyewa bertanggungjawab menanggung semua pembaikan struktur termasuk bumbung bocor dan paip utama sepanjang tempoh sewaan.`;

  const enc2 = vault.encryptDocument(riskyContractText);
  const ai2 = analyzeContract(riskyContractText);

  db.prepare(`
    INSERT INTO contracts (
      id, property_id, landlord_id, agent_id, agent_email, tenant_id, tenant_email,
      tenant_profile_json, rental_terms_json, title, status,
      encrypted_content, iv, auth_tag, content_hash_sha256,
      risk_score, risk_level, protection_grade, ai_summary, ai_analysis_json,
      created_at, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    'ctr-1002',
    'prop-2',
    'usr-landlord-1',
    'usr-agent-1',
    'farid@agent.my',
    'usr-tenant-1',
    'siti@tenant.my',
    JSON.stringify(tenantProfile1),
    JSON.stringify({ monthlyRent: 1850, durationMonths: 12 }),
    'Draf Sewaan Seksyen 7 Shah Alam (Semakan Risiko)',
    'pending_signature',
    enc2.encryptedHex,
    enc2.ivHex,
    enc2.authTagHex,
    enc2.sha256Hex,
    ai2.riskScore,
    ai2.riskLevel,
    ai2.protectionGrade,
    ai2.executiveSummary,
    JSON.stringify(ai2),
    now,
    nextYear
  );

  // Seed monthly rent payments for ctr-1001
  const insertPay = db.prepare(`
    INSERT INTO rent_payments (id, contract_id, tenant_id, tenant_email, month_label, amount_myr, payment_method, reference_no, paid_date, receipt_name, notes, status, verified_by, verified_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertPay.run(
    'pay-101',
    'ctr-1001',
    'usr-tenant-1',
    'siti@tenant.my',
    'Oktober 2026',
    2400,
    'DuitNow / FPX',
    'DN-20261003-8821',
    '2026-10-03',
    'resit_okt_2026.pdf',
    'Bayaran sewa bulan pertama tepat pada masa.',
    'verified',
    'Ahmad Razak (Tuan Rumah)',
    '2026-10-04T09:15:00.000Z',
    '2026-10-03T14:20:00.000Z'
  );
  insertPay.run(
    'pay-102',
    'ctr-1001',
    'usr-tenant-1',
    'siti@tenant.my',
    'November 2026',
    2400,
    'Pemindahan Bank (Maybank2u)',
    'MBB-20261104-1190',
    '2026-11-04',
    'resit_nov_2026.png',
    'Sewa bulan November.',
    'verified',
    'Ahmad Razak (Tuan Rumah)',
    '2026-11-05T10:00:00.000Z',
    '2026-11-04T11:30:00.000Z'
  );
  insertPay.run(
    'pay-103',
    'ctr-1001',
    'usr-tenant-1',
    'siti@tenant.my',
    'Disember 2026',
    2400,
    'DuitNow / FPX',
    'DN-20261205-4492',
    '2026-12-05',
    'resit_dis_2026.jpg',
    'Bayaran sewa Disember 2026, mohon tuan rumah sahkan.',
    'pending',
    null,
    null,
    now
  );

  logAudit({
    userId: 'usr-admin-1',
    userEmail: 'system@rentguard.my',
    action: 'SYSTEM_SEED',
    resourceType: 'database',
    details: 'Initialized RentGuard v2 (Tuan Rumah, Agen, Penyewa, Surat LHDN & Rekod Sewa Bulanan).'
  });
}

initSchema();
seedDemoData();

module.exports = {
  get db() {
    return db;
  },
  PLANS,
  logAudit
};
