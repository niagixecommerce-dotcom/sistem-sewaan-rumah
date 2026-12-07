const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { URL } = require('node:url');

const { db, PLANS, logAudit } = require('./src/database');
const vault = require('./src/cryptoVault');
const { analyzeContract } = require('./src/aiAnalyzer');
const { generateFormalAgreement } = require('./src/agreementGenerator');

const PORT = Number(process.env.PORT) || 3080;
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png'
};

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 5 * 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function authenticate(req) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const payload = vault.verifyToken(token);
  if (!payload || !payload.userId) return null;
  const user = db.prepare('SELECT id, name, email, role, subscription_plan, public_key_pem, created_at FROM users WHERE id = ?').get(payload.userId);
  return user || null;
}

function canAccessContract(user, contract) {
  if (!user || !contract) return false;
  if (user.role === 'admin') return true;
  if (user.role === 'landlord' && contract.landlord_id === user.id) return true;
  if (
    user.role === 'agent' &&
    (contract.agent_id === user.id || (contract.agent_email && contract.agent_email.toLowerCase() === user.email.toLowerCase()))
  ) {
    return true;
  }
  if (
    user.role === 'tenant' &&
    (contract.tenant_id === user.id || contract.tenant_email.toLowerCase() === user.email.toLowerCase())
  ) {
    return true;
  }
  return false;
}

function getLandlordUsage(userId) {
  const row = db.prepare("SELECT COUNT(*) as cnt FROM contracts WHERE landlord_id = ? AND status != 'expired'").get(userId);
  return row ? row.cnt : 0;
}

function serveStatic(req, res, pathname) {
  const safePath = path.normalize(pathname === '/' ? '/index.html' : pathname).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(PUBLIC_DIR, safePath);
  if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    const indexFallback = path.join(PUBLIC_DIR, 'index.html');
    if (fs.existsSync(indexFallback)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      fs.createReadStream(indexFallback).pipe(res);
      return;
    }
    res.writeHead(404);
    res.end('Not Found');
    return;
  }
  const ext = path.extname(fullPath);
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(fullPath).pipe(res);
}

async function handleApi(req, res, pathname) {
  if (req.method === 'GET' && pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, service: 'RentGuard API v2', timestamp: new Date().toISOString() });
  }

  if (req.method === 'GET' && pathname === '/api/plans') {
    return sendJson(res, 200, { plans: Object.values(PLANS) });
  }

  if (req.method === 'POST' && pathname === '/api/auth/register') {
    const body = await readJsonBody(req);
    const name = String(body.name || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const role = ['landlord', 'agent', 'tenant'].includes(body.role) ? body.role : 'tenant';

    if (!name || !email || password.length < 6) {
      return sendJson(res, 400, { error: 'Nama, emel sah, dan kata laluan (min 6 aksara) diperlukan.' });
    }

    const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (exists) return sendJson(res, 409, { error: 'Emel ini sudah berdaftar.' });

    const id = 'usr-' + crypto.randomUUID().slice(0, 8);
    const kp = vault.generateSigningKeypair();
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO users (id, name, email, password_hash, role, subscription_plan, public_key_pem, private_key_enc, created_at)
      VALUES (?, ?, ?, ?, ?, 'starter', ?, ?, ?)
    `).run(id, name, email, vault.hashPassword(password), role, kp.publicKeyPem, kp.encryptedPrivateKeyJson, now);

    if (role === 'tenant') {
      db.prepare('UPDATE contracts SET tenant_id = ? WHERE lower(tenant_email) = ? AND tenant_id IS NULL').run(id, email);
    }
    if (role === 'agent') {
      db.prepare('UPDATE contracts SET agent_id = ? WHERE lower(agent_email) = ? AND agent_id IS NULL').run(id, email);
    }

    logAudit({
      userId: id,
      userEmail: email,
      action: 'USER_REGISTER',
      resourceType: 'user',
      resourceId: id,
      details: `Akaun baharu (${role}) didaftarkan dengan pasangan kunci Ed25519.`
    });

    const token = vault.signToken({ userId: id, role });
    const user = db.prepare('SELECT id, name, email, role, subscription_plan, public_key_pem, created_at FROM users WHERE id = ?').get(id);
    return sendJson(res, 201, { token, user });
  }

  if (req.method === 'POST' && pathname === '/api/auth/login') {
    const body = await readJsonBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const userRow = db.prepare('SELECT * FROM users WHERE lower(email) = ?').get(email);

    if (!userRow || !vault.verifyPassword(password, userRow.password_hash)) {
      logAudit({
        userEmail: email || 'unknown',
        action: 'AUTH_LOGIN_FAILED',
        resourceType: 'auth',
        details: 'Percubaan log masuk gagal.',
        status: 'DENIED'
      });
      return sendJson(res, 401, { error: 'Emel atau kata laluan tidak sah.' });
    }

    logAudit({
      userId: userRow.id,
      userEmail: userRow.email,
      action: 'AUTH_LOGIN',
      resourceType: 'auth',
      details: `Log masuk berjaya sebagai ${userRow.role}.`
    });

    const token = vault.signToken({ userId: userRow.id, role: userRow.role });
    return sendJson(res, 200, {
      token,
      user: {
        id: userRow.id,
        name: userRow.name,
        email: userRow.email,
        role: userRow.role,
        subscription_plan: userRow.subscription_plan,
        public_key_pem: userRow.public_key_pem,
        created_at: userRow.created_at
      }
    });
  }

  const user = authenticate(req);
  if (!user) {
    return sendJson(res, 401, { error: 'Sesi tidak sah atau telah tamat. Sila log masuk.' });
  }

  if (req.method === 'GET' && pathname === '/api/auth/me') {
    const plan = PLANS[user.subscription_plan] || PLANS.starter;
    const activeContracts = user.role === 'landlord' ? getLandlordUsage(user.id) : 0;
    const keyFingerprint = vault.sha256(user.public_key_pem).slice(0, 24).toUpperCase();
    return sendJson(res, 200, {
      user,
      plan,
      usage: { activeContracts, maxContracts: plan.maxContracts },
      keyFingerprint
    });
  }

  // List registered agents (for landlord dropdown)
  if (req.method === 'GET' && pathname === '/api/agents') {
    const agents = db.prepare("SELECT id, name, email FROM users WHERE role = 'agent' ORDER BY name ASC").all();
    return sendJson(res, 200, { agents });
  }

  if (req.method === 'POST' && pathname === '/api/subscriptions/upgrade') {
    if (!['landlord', 'agent', 'admin'].includes(user.role)) {
      return sendJson(res, 403, { error: 'Hanya pemilik hartanah atau agen boleh mengurus langganan komersial.' });
    }
    const body = await readJsonBody(req);
    const planId = String(body.plan || '').toLowerCase();
    const targetPlan = PLANS[planId];
    if (!targetPlan) return sendJson(res, 400, { error: 'Pelan langganan tidak sah.' });

    const now = new Date().toISOString();
    db.prepare('UPDATE users SET subscription_plan = ? WHERE id = ?').run(planId, user.id);
    db.prepare(`
      INSERT INTO subscriptions (id, user_id, plan, price_myr, status, renewed_at)
      VALUES (?, ?, ?, ?, 'active', ?)
    `).run(crypto.randomUUID(), user.id, planId, targetPlan.priceMyr, now);

    logAudit({
      userId: user.id,
      userEmail: user.email,
      action: 'SUBSCRIPTION_UPGRADE',
      resourceType: 'subscription',
      resourceId: planId,
      details: `Pelan dikemas kini kepada ${targetPlan.name} (RM ${targetPlan.priceMyr}/bln).`
    });
    return sendJson(res, 200, { message: `Langganan berjaya ditukar ke pelan ${targetPlan.name}.`, plan: targetPlan });
  }

  if (req.method === 'GET' && pathname === '/api/properties') {
    let rows;
    if (user.role === 'admin') {
      rows = db.prepare('SELECT * FROM properties ORDER BY created_at DESC').all();
    } else if (user.role === 'landlord') {
      rows = db.prepare('SELECT * FROM properties WHERE landlord_id = ? ORDER BY created_at DESC').all(user.id);
    } else if (user.role === 'agent') {
      rows = db.prepare(`
        SELECT DISTINCT p.* FROM properties p
        LEFT JOIN contracts c ON c.property_id = p.id
        WHERE p.agent_id = ? OR c.agent_id = ? OR lower(c.agent_email) = ?
        ORDER BY p.created_at DESC
      `).all(user.id, user.id, user.email.toLowerCase());
    } else {
      rows = db.prepare(`
        SELECT DISTINCT p.* FROM properties p
        JOIN contracts c ON c.property_id = p.id
        WHERE c.tenant_id = ? OR lower(c.tenant_email) = ?
        ORDER BY p.created_at DESC
      `).all(user.id, user.email.toLowerCase());
    }
    return sendJson(res, 200, { properties: rows });
  }

  if (req.method === 'POST' && pathname === '/api/properties') {
    if (!['landlord', 'agent', 'admin'].includes(user.role)) {
      logAudit({
        userId: user.id,
        userEmail: user.email,
        action: 'PROPERTY_CREATE_DENIED',
        resourceType: 'property',
        details: 'Penyewa cuba mencipta rekod hartanah (disekat RBAC).',
        status: 'DENIED'
      });
      return sendJson(res, 403, { error: 'Akses ditolak: Hanya pemilik hartanah atau agen boleh menambah unit.' });
    }
    const body = await readJsonBody(req);
    const title = String(body.title || '').trim();
    const address = String(body.address || '').trim();
    const monthlyRent = Number(body.monthlyRent) || 0;
    const depositMonths = Number(body.depositMonths) || 2.5;
    const agentId = body.agentId || (user.role === 'agent' ? user.id : null);
    const landlordId = user.role === 'landlord' ? user.id : (body.landlordId || 'usr-landlord-1');

    if (!title || !address || monthlyRent <= 0) {
      return sendJson(res, 400, { error: 'Nama unit, alamat, dan sewa bulanan yang sah diperlukan.' });
    }
    const id = 'prop-' + crypto.randomUUID().slice(0, 8);
    db.prepare(`
      INSERT INTO properties (id, landlord_id, agent_id, title, address, monthly_rent, deposit_months, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'available', ?)
    `).run(id, landlordId, agentId, title, address, monthlyRent, depositMonths, new Date().toISOString());

    logAudit({
      userId: user.id,
      userEmail: user.email,
      action: 'PROPERTY_CREATE',
      resourceType: 'property',
      resourceId: id,
      details: `Hartanah ditambah: ${title} (RM ${monthlyRent}/bln).`
    });
    const property = db.prepare('SELECT * FROM properties WHERE id = ?').get(id);
    return sendJson(res, 201, { property });
  }

  // Edit or Delete Property
  const propItemMatch = pathname.match(/^\/api\/properties\/([^/]+)$/);
  if (propItemMatch && (req.method === 'PUT' || req.method === 'DELETE')) {
    if (!['landlord', 'agent', 'admin'].includes(user.role)) {
      return sendJson(res, 403, { error: 'Akses ditolak: Hanya tuan rumah atau agen boleh mengubah hartanah.' });
    }
    const propId = propItemMatch[1];
    const prop = db.prepare('SELECT * FROM properties WHERE id = ?').get(propId);
    if (!prop) return sendJson(res, 404, { error: 'Hartanah tidak ditemui.' });
    if (user.role === 'landlord' && prop.landlord_id !== user.id) {
      return sendJson(res, 403, { error: 'Akses ditolak: Hartanah bukan milik anda.' });
    }

    if (req.method === 'PUT') {
      const body = await readJsonBody(req);
      const title = String(body.title || prop.title).trim();
      const address = String(body.address || prop.address).trim();
      const monthlyRent = Number(body.monthlyRent) || prop.monthly_rent;
      const depositMonths = Number(body.depositMonths ?? prop.deposit_months);
      const status = ['available', 'occupied', 'maintenance'].includes(body.status) ? body.status : prop.status;

      db.prepare(`
        UPDATE properties SET title = ?, address = ?, monthly_rent = ?, deposit_months = ?, status = ?
        WHERE id = ?
      `).run(title, address, monthlyRent, depositMonths, status, propId);

      logAudit({
        userId: user.id,
        userEmail: user.email,
        action: 'PROPERTY_UPDATE',
        resourceType: 'property',
        resourceId: propId,
        details: `Maklumat hartanah dikemas kini: ${title} (RM ${monthlyRent}/bln).`
      });
      const updated = db.prepare('SELECT * FROM properties WHERE id = ?').get(propId);
      return sendJson(res, 200, { property: updated });
    }

    if (req.method === 'DELETE') {
      const linked = db.prepare('SELECT COUNT(*) as cnt FROM contracts WHERE property_id = ?').get(propId);
      if (linked && linked.cnt > 0) {
        return sendJson(res, 409, { error: 'Hartanah ini mempunyai kontrak sewaan aktif/rekod. Sila kekalkan atau padam kontrak berkaitan dahulu.' });
      }
      db.prepare('DELETE FROM properties WHERE id = ?').run(propId);
      logAudit({
        userId: user.id,
        userEmail: user.email,
        action: 'PROPERTY_DELETE',
        resourceType: 'property',
        resourceId: propId,
        details: `Hartanah dipadam: ${prop.title}.`
      });
      return sendJson(res, 200, { message: 'Hartanah berjaya dihapuskan.' });
    }
  }

  // Generate formal LHDN-ready agreement preview
  if (req.method === 'POST' && pathname === '/api/contracts/generate') {
    if (!['landlord', 'agent', 'admin'].includes(user.role)) {
      return sendJson(res, 403, { error: 'Hanya pemilik hartanah atau agen boleh menjana surat perjanjian.' });
    }
    const body = await readJsonBody(req);
    const prop = db.prepare('SELECT * FROM properties WHERE id = ?').get(body.propertyId);
    if (!prop) return sendJson(res, 404, { error: 'Hartanah tidak ditemui.' });

    const landlord = db.prepare('SELECT id, name, email FROM users WHERE id = ?').get(prop.landlord_id) || user;
    const agent = body.agentEmail
      ? db.prepare("SELECT id, name, email FROM users WHERE lower(email) = ? AND role = 'agent'").get(String(body.agentEmail).toLowerCase())
      : (prop.agent_id ? db.prepare('SELECT id, name, email FROM users WHERE id = ?').get(prop.agent_id) : null);

    const generatedText = generateFormalAgreement({
      property: prop,
      landlord,
      agent,
      tenant: body.tenantProfile || {},
      terms: body.rentalTerms || {}
    });
    const analysis = analyzeContract(generatedText);
    return sendJson(res, 200, { generatedText, analysis });
  }

  if (req.method === 'POST' && pathname === '/api/contracts/analyze') {
    const body = await readJsonBody(req);
    const content = String(body.content || '');
    if (content.trim().length < 30) {
      return sendJson(res, 400, { error: 'Sila masukkan teks kontrak sekurang-kurangnya 30 aksara.' });
    }
    return sendJson(res, 200, { analysis: analyzeContract(content) });
  }

  if (req.method === 'GET' && pathname === '/api/contracts') {
    const baseQuery = `
      SELECT c.id, c.property_id, c.landlord_id, c.agent_id, c.agent_email, c.tenant_id, c.tenant_email,
             c.title, c.status, c.content_hash_sha256, c.risk_score, c.risk_level, c.protection_grade,
             c.ai_summary, c.created_at, c.expires_at,
             (CASE WHEN c.stamped_doc_name IS NOT NULL THEN 1 ELSE 0 END) as has_stamped_doc,
             p.title as property_title, p.address as property_address, p.monthly_rent,
             u.name as landlord_name, u.email as landlord_email
      FROM contracts c
      JOIN properties p ON p.id = c.property_id
      JOIN users u ON u.id = c.landlord_id
    `;
    let rows;
    if (user.role === 'admin') {
      rows = db.prepare(`${baseQuery} ORDER BY c.created_at DESC`).all();
    } else if (user.role === 'landlord') {
      rows = db.prepare(`${baseQuery} WHERE c.landlord_id = ? ORDER BY c.created_at DESC`).all(user.id);
    } else if (user.role === 'agent') {
      rows = db.prepare(`${baseQuery} WHERE c.agent_id = ? OR lower(c.agent_email) = ? ORDER BY c.created_at DESC`)
        .all(user.id, user.email.toLowerCase());
    } else {
      rows = db.prepare(`${baseQuery} WHERE c.tenant_id = ? OR lower(c.tenant_email) = ? ORDER BY c.created_at DESC`)
        .all(user.id, user.email.toLowerCase());
    }
    const sigStmt = db.prepare('SELECT id, signer_name, signer_email, signer_role, signed_at FROM signatures WHERE contract_id = ?');
    return sendJson(res, 200, {
      contracts: rows.map((r) => ({ ...r, signatures: sigStmt.all(r.id) }))
    });
  }

  if (req.method === 'POST' && pathname === '/api/contracts') {
    if (!['landlord', 'agent', 'admin'].includes(user.role)) {
      return sendJson(res, 403, { error: 'Hanya pemilik hartanah atau agen boleh mencipta kontrak sewaan.' });
    }

    const body = await readJsonBody(req);
    const propertyId = String(body.propertyId || '').trim();
    const prop = db.prepare('SELECT * FROM properties WHERE id = ?').get(propertyId);
    if (!prop) return sendJson(res, 404, { error: 'Hartanah tidak ditemui.' });

    const tenantProfile = body.tenantProfile || {};
    const rentalTerms = body.rentalTerms || {};
    const tenantEmail = String(body.tenantEmail || tenantProfile.email || '').trim().toLowerCase();
    const title = String(body.title || `Perjanjian Sewaan ${prop.title}`).trim();

    if (!tenantEmail) {
      return sendJson(res, 400, { error: 'Emel penyewa diperlukan.' });
    }

    const landlord = db.prepare('SELECT id, name, email FROM users WHERE id = ?').get(prop.landlord_id) || user;
    const agentEmail = String(body.agentEmail || (user.role === 'agent' ? user.email : '')).trim().toLowerCase() || null;
    const agentUser = agentEmail
      ? db.prepare("SELECT id, name, email FROM users WHERE lower(email) = ? AND role = 'agent'").get(agentEmail)
      : (prop.agent_id ? db.prepare('SELECT id, name, email FROM users WHERE id = ?').get(prop.agent_id) : null);

    let content = String(body.content || '').trim();
    if (!content || body.autoGenerate) {
      content = generateFormalAgreement({
        property: prop,
        landlord,
        agent: agentUser,
        tenant: { ...tenantProfile, email: tenantEmail },
        terms: rentalTerms
      });
    }

    const tenantUser = db.prepare('SELECT id FROM users WHERE lower(email) = ?').get(tenantEmail);
    const encrypted = vault.encryptDocument(content);
    const ai = analyzeContract(content);
    const id = 'ctr-' + crypto.randomUUID().slice(0, 8);
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 365 * 24 * 3600 * 1000).toISOString();

    db.prepare(`
      INSERT INTO contracts (
        id, property_id, landlord_id, agent_id, agent_email, tenant_id, tenant_email,
        tenant_profile_json, rental_terms_json, title, status,
        encrypted_content, iv, auth_tag, content_hash_sha256,
        risk_score, risk_level, protection_grade, ai_summary, ai_analysis_json,
        created_at, expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_signature', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      propertyId,
      landlord.id,
      agentUser ? agentUser.id : null,
      agentUser ? agentUser.email : agentEmail,
      tenantUser ? tenantUser.id : null,
      tenantEmail,
      JSON.stringify(tenantProfile),
      JSON.stringify(rentalTerms),
      title,
      encrypted.encryptedHex,
      encrypted.ivHex,
      encrypted.authTagHex,
      encrypted.sha256Hex,
      ai.riskScore,
      ai.riskLevel,
      ai.protectionGrade,
      ai.executiveSummary,
      JSON.stringify(ai),
      now,
      expiresAt
    );

    logAudit({
      userId: user.id,
      userEmail: user.email,
      action: 'CONTRACT_CREATE_ENCRYPTED',
      resourceType: 'contract',
      resourceId: id,
      details: `Surat perjanjian LHDN "${title}" dijana, dienkripsi (AES-256-GCM) & diimbas AI.`
    });

    return sendJson(res, 201, { id, status: 'pending_signature', analysis: ai });
  }

  const detailMatch = pathname.match(/^\/api\/contracts\/([^/]+)$/);
  if (req.method === 'GET' && detailMatch) {
    const contractId = detailMatch[1];
    const contract = db.prepare(`
      SELECT c.*, p.title as property_title, p.address as property_address, p.monthly_rent,
             u.name as landlord_name, u.email as landlord_email
      FROM contracts c
      JOIN properties p ON p.id = c.property_id
      JOIN users u ON u.id = c.landlord_id
      WHERE c.id = ?
    `).get(contractId);

    if (!contract) return sendJson(res, 404, { error: 'Kontrak tidak ditemui.' });
    if (!canAccessContract(user, contract)) {
      logAudit({
        userId: user.id,
        userEmail: user.email,
        action: 'CONTRACT_ACCESS_DENIED',
        resourceType: 'contract',
        resourceId: contractId,
        details: 'Percubaan akses kontrak tanpa kebenaran disekat oleh RBAC.',
        status: 'DENIED'
      });
      return sendJson(res, 403, { error: 'Akses ditolak: Anda tidak dibenarkan melihat kontrak ini.' });
    }

    let decryptedText = '';
    let integrityValid = false;
    try {
      decryptedText = vault.decryptDocument(contract.encrypted_content, contract.iv, contract.auth_tag);
      integrityValid = vault.sha256(decryptedText) === contract.content_hash_sha256;
    } catch {
      integrityValid = false;
    }

    const sigRows = db.prepare('SELECT * FROM signatures WHERE contract_id = ? ORDER BY signed_at ASC').all(contractId);
    const signatures = sigRows.map((s) => ({
      id: s.id,
      signerId: s.signer_id,
      signerName: s.signer_name,
      signerEmail: s.signer_email,
      signerRole: s.signer_role,
      signedHashSha256: s.signed_hash_sha256,
      publicKeyFingerprint: vault.sha256(s.public_key_pem).slice(0, 20).toUpperCase(),
      verified: integrityValid && vault.verifyDocumentSignature(contract.content_hash_sha256, s.signature_b64, s.public_key_pem),
      signedAt: s.signed_at
    }));

    return sendJson(res, 200, {
      contract: {
        id: contract.id,
        title: contract.title,
        status: contract.status,
        propertyTitle: contract.property_title,
        propertyAddress: contract.property_address,
        monthlyRent: contract.monthly_rent,
        landlordName: contract.landlord_name,
        landlordEmail: contract.landlord_email,
        agentEmail: contract.agent_email,
        tenantEmail: contract.tenant_email,
        tenantProfile: JSON.parse(contract.tenant_profile_json || '{}'),
        rentalTerms: JSON.parse(contract.rental_terms_json || '{}'),
        riskScore: contract.risk_score,
        riskLevel: contract.risk_level,
        protectionGrade: contract.protection_grade,
        aiSummary: contract.ai_summary,
        aiAnalysis: JSON.parse(contract.ai_analysis_json),
        decryptedText,
        createdAt: contract.created_at,
        expiresAt: contract.expires_at,
        stampedDoc: contract.stamped_doc_name ? {
          name: contract.stamped_doc_name,
          data: contract.stamped_doc_data,
          adjudicationNo: contract.stamped_adjudication_no,
          uploadedAt: contract.stamped_at,
          uploadedBy: contract.stamped_by
        } : null,
        security: {
          algorithm: 'AES-256-GCM + Ed25519',
          ivHex: contract.iv,
          authTagHex: contract.auth_tag,
          ciphertextPreview: contract.encrypted_content.slice(0, 72) + '...',
          contentHashSha256: contract.content_hash_sha256,
          integrityValid
        },
        signatures
      }
    });
  }

  // Upload Stamped LHDN Document (Landlord / Agent / Admin only)
  const stampedMatch = pathname.match(/^\/api\/contracts\/([^/]+)\/stamped$/);
  if (req.method === 'POST' && stampedMatch) {
    if (!['landlord', 'agent', 'admin'].includes(user.role)) {
      return sendJson(res, 403, { error: 'Akses ditolak: Hanya Tuan Rumah atau Agen boleh memuat naik dokumen mati setem.' });
    }
    const contractId = stampedMatch[1];
    const contract = db.prepare('SELECT * FROM contracts WHERE id = ?').get(contractId);
    if (!contract) return sendJson(res, 404, { error: 'Kontrak tidak ditemui.' });
    if (!canAccessContract(user, contract)) {
      return sendJson(res, 403, { error: 'Akses ditolak.' });
    }

    const body = await readJsonBody(req);
    const fileName = String(body.fileName || '').trim();
    const fileData = String(body.fileData || '').trim();
    const adjudicationNo = String(body.adjudicationNo || '').trim() || null;

    if (!fileName || !fileData) {
      return sendJson(res, 400, { error: 'Fail dokumen mati setem (PDF atau gambar) diperlukan.' });
    }

    const now = new Date().toISOString();
    db.prepare(`
      UPDATE contracts
      SET stamped_doc_name = ?, stamped_doc_data = ?, stamped_adjudication_no = ?, stamped_at = ?, stamped_by = ?
      WHERE id = ?
    `).run(fileName, fileData.slice(0, 4500000), adjudicationNo, now, user.name, contractId);

    logAudit({
      userId: user.id,
      userEmail: user.email,
      action: 'CONTRACT_STAMPED_UPLOADED',
      resourceType: 'contract',
      resourceId: contractId,
      details: `Dokumen mati setem LHDN "${fileName}" dimuat naik oleh ${user.name}${adjudicationNo ? ` [No: ${adjudicationNo}]` : ''}.`
    });

    return sendJson(res, 200, {
      message: 'Dokumen mati setem LHDN berjaya dimuat naik dan kini boleh dilihat oleh penyewa.'
    });
  }

  const signMatch = pathname.match(/^\/api\/contracts\/([^/]+)\/sign$/);
  if (req.method === 'POST' && signMatch) {
    const contractId = signMatch[1];
    const contract = db.prepare('SELECT * FROM contracts WHERE id = ?').get(contractId);
    if (!contract) return sendJson(res, 404, { error: 'Kontrak tidak ditemui.' });
    if (!canAccessContract(user, contract)) {
      return sendJson(res, 403, { error: 'Akses ditolak: Anda bukan pihak dalam kontrak ini.' });
    }

    const existingSig = db.prepare('SELECT id FROM signatures WHERE contract_id = ? AND signer_id = ?').get(contractId, user.id);
    if (existingSig) return sendJson(res, 409, { error: 'Anda telah menandatangani kontrak ini secara digital.' });

    const userSecret = db.prepare('SELECT private_key_enc, public_key_pem FROM users WHERE id = ?').get(user.id);
    const sigB64 = vault.signDocumentHash(contract.content_hash_sha256, userSecret.private_key_enc);
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO signatures (id, contract_id, signer_id, signer_name, signer_email, signer_role, signature_b64, signed_hash_sha256, public_key_pem, signed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(crypto.randomUUID(), contractId, user.id, user.name, user.email, user.role, sigB64, contract.content_hash_sha256, userSecret.public_key_pem, now);

    const allSigs = db.prepare('SELECT DISTINCT signer_role FROM signatures WHERE contract_id = ?').all(contractId);
    const roles = new Set(allSigs.map((r) => r.signer_role));
    let newStatus = contract.status;
    if (roles.has('landlord') && roles.has('tenant')) {
      newStatus = 'active';
      db.prepare("UPDATE contracts SET status = 'active' WHERE id = ?").run(contractId);
    }

    logAudit({
      userId: user.id,
      userEmail: user.email,
      action: 'CONTRACT_SIGNED_DIGITAL',
      resourceType: 'contract',
      resourceId: contractId,
      details: `Tandatangan digital Ed25519 ditambah oleh ${user.role}. Status: ${newStatus}.`
    });
    return sendJson(res, 200, { message: 'Kontrak berjaya ditandatangani secara digital (Ed25519).', status: newStatus });
  }

  const verifyMatch = pathname.match(/^\/api\/contracts\/([^/]+)\/verify$/);
  if (req.method === 'POST' && verifyMatch) {
    const contractId = verifyMatch[1];
    const contract = db.prepare('SELECT * FROM contracts WHERE id = ?').get(contractId);
    if (!contract) return sendJson(res, 404, { error: 'Kontrak tidak ditemui.' });
    if (!canAccessContract(user, contract)) return sendJson(res, 403, { error: 'Akses ditolak.' });

    const body = await readJsonBody(req);
    const simulateTamper = Boolean(body.simulateTamper);
    const decrypted = vault.decryptDocument(contract.encrypted_content, contract.iv, contract.auth_tag);
    const evaluatedText = simulateTamper ? decrypted + '\n[TAMPERED: Sewa dinaikkan ke RM 9,999]' : decrypted;
    const computedHash = vault.sha256(evaluatedText);
    const hashMatches = computedHash === contract.content_hash_sha256;

    const sigRows = db.prepare('SELECT * FROM signatures WHERE contract_id = ?').all(contractId);
    const signatureChecks = sigRows.map((s) => ({
      signerName: s.signer_name,
      signerRole: s.signer_role,
      valid: vault.verifyDocumentSignature(computedHash, s.signature_b64, s.public_key_pem)
    }));

    logAudit({
      userId: user.id,
      userEmail: user.email,
      action: simulateTamper ? 'SECURITY_TAMPER_TEST' : 'SIGNATURE_VERIFY',
      resourceType: 'contract',
      resourceId: contractId,
      details: simulateTamper ? 'Simulasi pengubahsuaian dikesan — hash SHA-256 gagal.' : 'Pengesahan kriptografi SAH.',
      status: hashMatches ? 'SUCCESS' : 'ALERT'
    });

    return sendJson(res, 200, {
      simulateTamper,
      expectedHash: contract.content_hash_sha256,
      computedHash,
      hashMatches,
      allSignaturesValid: hashMatches && signatureChecks.every((s) => s.valid),
      signatureChecks
    });
  }

  // Monthly Rent Payments — List (RBAC filtered)
  if (req.method === 'GET' && pathname === '/api/payments') {
    const baseQ = `
      SELECT rp.*, c.title as contract_title, c.landlord_id, c.agent_id, c.agent_email, p.title as property_title
      FROM rent_payments rp
      JOIN contracts c ON c.id = rp.contract_id
      JOIN properties p ON p.id = c.property_id
    `;
    let payments;
    if (user.role === 'admin') {
      payments = db.prepare(`${baseQ} ORDER BY rp.created_at DESC`).all();
    } else if (user.role === 'landlord') {
      payments = db.prepare(`${baseQ} WHERE c.landlord_id = ? ORDER BY rp.created_at DESC`).all(user.id);
    } else if (user.role === 'agent') {
      payments = db.prepare(`${baseQ} WHERE c.agent_id = ? OR lower(c.agent_email) = ? ORDER BY rp.created_at DESC`)
        .all(user.id, user.email.toLowerCase());
    } else {
      payments = db.prepare(`${baseQ} WHERE rp.tenant_id = ? OR lower(rp.tenant_email) = ? ORDER BY rp.created_at DESC`)
        .all(user.id, user.email.toLowerCase());
    }
    return sendJson(res, 200, { payments });
  }

  // Monthly Rent Payments — Submit by Tenant
  if (req.method === 'POST' && pathname === '/api/payments') {
    const body = await readJsonBody(req);
    const contractId = String(body.contractId || '').trim();
    const contract = db.prepare('SELECT * FROM contracts WHERE id = ?').get(contractId);
    if (!contract) return sendJson(res, 404, { error: 'Kontrak tidak ditemui.' });
    if (!canAccessContract(user, contract)) {
      return sendJson(res, 403, { error: 'Akses ditolak: Kontrak bukan milik anda.' });
    }

    const monthLabel = String(body.monthLabel || '').trim();
    const amountMyr = Number(body.amountMyr) || 0;
    const paymentMethod = String(body.paymentMethod || 'DuitNow / FPX').trim();
    const referenceNo = String(body.referenceNo || '').trim();
    const paidDate = String(body.paidDate || new Date().toISOString().slice(0, 10)).trim();
    const receiptName = String(body.receiptName || '').trim() || null;
    const receiptData = body.receiptData ? String(body.receiptData).slice(0, 1500000) : null;
    const notes = String(body.notes || '').trim();

    if (!monthLabel || amountMyr <= 0 || !referenceNo) {
      return sendJson(res, 400, { error: 'Bulan sewaan, jumlah (RM), dan no. rujukan transaksi diperlukan.' });
    }

    const id = 'pay-' + crypto.randomUUID().slice(0, 8);
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO rent_payments (
        id, contract_id, tenant_id, tenant_email, month_label, amount_myr,
        payment_method, reference_no, paid_date, receipt_name, receipt_data, notes, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `).run(
      id,
      contractId,
      user.id,
      user.email,
      monthLabel,
      amountMyr,
      paymentMethod,
      referenceNo,
      paidDate,
      receiptName,
      receiptData,
      notes,
      now
    );

    logAudit({
      userId: user.id,
      userEmail: user.email,
      action: 'RENT_PAYMENT_SUBMITTED',
      resourceType: 'payment',
      resourceId: id,
      details: `Rekod bayaran sewa ${monthLabel} (RM ${amountMyr}) dihantar [${referenceNo}].`
    });
    return sendJson(res, 201, { id, status: 'pending', message: 'Maklumat bayaran sewa berjaya direkodkan untuk pengesahan tuan rumah.' });
  }

  // Monthly Rent Payments — Verify or Reject by Landlord / Agent
  const payVerifyMatch = pathname.match(/^\/api\/payments\/([^/]+)\/verify$/);
  if (req.method === 'POST' && payVerifyMatch) {
    if (!['landlord', 'agent', 'admin'].includes(user.role)) {
      return sendJson(res, 403, { error: 'Hanya Tuan Rumah atau Agen boleh mengesahkan pembayaran sewa.' });
    }
    const payId = payVerifyMatch[1];
    const pay = db.prepare('SELECT * FROM rent_payments WHERE id = ?').get(payId);
    if (!pay) return sendJson(res, 404, { error: 'Rekod pembayaran tidak ditemui.' });
    const contract = db.prepare('SELECT * FROM contracts WHERE id = ?').get(pay.contract_id);
    if (!canAccessContract(user, contract)) {
      return sendJson(res, 403, { error: 'Akses ditolak.' });
    }

    const body = await readJsonBody(req);
    const decision = body.status === 'rejected' ? 'rejected' : 'verified';
    const now = new Date().toISOString();
    db.prepare('UPDATE rent_payments SET status = ?, verified_by = ?, verified_at = ? WHERE id = ?')
      .run(decision, user.name, now, payId);

    logAudit({
      userId: user.id,
      userEmail: user.email,
      action: decision === 'verified' ? 'RENT_PAYMENT_VERIFIED' : 'RENT_PAYMENT_REJECTED',
      resourceType: 'payment',
      resourceId: payId,
      details: `Bayaran ${pay.month_label} (RM ${pay.amount_myr}) ditanda sebagai ${decision} oleh ${user.name}.`
    });
    return sendJson(res, 200, { status: decision, message: `Status bayaran dikemas kini kepada ${decision}.` });
  }

  if (req.method === 'GET' && pathname === '/api/audit-logs') {
    let logs;
    if (user.role === 'admin') {
      logs = db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 60').all();
    } else {
      logs = db.prepare('SELECT * FROM audit_logs WHERE user_id = ? OR lower(user_email) = ? ORDER BY created_at DESC LIMIT 40')
        .all(user.id, user.email.toLowerCase());
    }
    return sendJson(res, 200, { logs });
  }

  return sendJson(res, 404, { error: 'Endpoint tidak ditemui.' });
}

const server = http.createServer(async (req, res) => {
  try {
    const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (parsedUrl.pathname.startsWith('/api/')) {
      await handleApi(req, res, parsedUrl.pathname);
    } else {
      serveStatic(req, res, parsedUrl.pathname);
    }
  } catch (err) {
    console.error('Server error:', err);
    if (!res.headersSent) {
      sendJson(res, 500, { error: 'Ralat dalaman pelayan.' });
    }
  }
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`RentGuard server running at http://localhost:${PORT}`);
  });
}

module.exports = server;
