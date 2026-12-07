const assert = require('node:assert/strict');
const server = require('../server');

async function run() {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  async function req(path, opts = {}) {
    const res = await fetch(`${base}${path}`, {
      ...opts,
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) }
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, json, text };
  }

  try {
    // 1. Static HTML & Health
    const home = await req('/');
    assert.equal(home.status, 200);
    assert.ok(home.text.includes('RentGuard'));

    const health = await req('/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.ok, true);

    // 2. Login as Landlord, Agent, and Tenant
    const landlordLogin = await req('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'ahmad@rentguard.my', password: 'RentGuard2026!' })
    });
    assert.equal(landlordLogin.status, 200);
    const landlordToken = landlordLogin.json.token;

    const agentLogin = await req('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'farid@agent.my', password: 'RentGuard2026!' })
    });
    assert.equal(agentLogin.status, 200);
    const agentToken = agentLogin.json.token;

    const tenantLogin = await req('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'siti@tenant.my', password: 'RentGuard2026!' })
    });
    assert.equal(tenantLogin.status, 200);
    const tenantToken = tenantLogin.json.token;

    // 3. RBAC check: Tenant cannot create property
    const forbiddenProp = await req('/api/properties', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tenantToken}` },
      body: JSON.stringify({ title: 'Test', address: 'Test', monthlyRent: 1000 })
    });
    assert.equal(forbiddenProp.status, 403);

    // 4. Agent can view assigned contracts
    const agentContracts = await req('/api/contracts', {
      headers: { Authorization: `Bearer ${agentToken}` }
    });
    assert.equal(agentContracts.status, 200);
    assert.ok(agentContracts.json.contracts.length >= 1);

    // 5. Formal LHDN-ready agreement generation with full tenant profile
    const genRes = await req('/api/contracts/generate', {
      method: 'POST',
      headers: { Authorization: `Bearer ${landlordToken}` },
      body: JSON.stringify({
        propertyId: 'prop-1',
        agentEmail: 'farid@agent.my',
        tenantProfile: {
          fullName: 'Muhammad Ali bin Abu',
          icNumber: '940512-10-5511',
          phone: '013-987 6543',
          email: 'ali@tenant.my',
          originAddress: 'No. 12, Taman Tun Dr Ismail, KL',
          employer: 'ABC Tech Sdn Bhd',
          emergencyContact: 'Pn. Aminah (012-111 2233)'
        },
        rentalTerms: {
          startDate: '2027-01-01',
          durationMonths: 12,
          monthlyRent: 2400,
          securityDepositMonths: 2,
          utilityDepositMonths: 0.5
        }
      })
    });
    assert.equal(genRes.status, 200);
    assert.ok(genRes.json.generatedText.includes('KOTAK KHAS SETEM HASIL'));
    assert.ok(genRes.json.generatedText.includes('Muhammad Ali bin Abu'));
    assert.equal(genRes.json.analysis.riskLevel, 'low');

    // 6. Monthly Rent Payment submission (Tenant) & Verification (Landlord) + RBAC
    const paySubmit = await req('/api/payments', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tenantToken}` },
      body: JSON.stringify({
        contractId: 'ctr-1001',
        monthLabel: 'Januari 2027',
        amountMyr: 2400,
        paymentMethod: 'DuitNow / FPX',
        referenceNo: 'DN-TEST-202701',
        paidDate: '2027-01-03',
        notes: 'Bayaran ujian E2E'
      })
    });
    assert.equal(paySubmit.status, 201);
    const payId = paySubmit.json.id;

    // Tenant cannot self-verify payment
    const selfVerify = await req(`/api/payments/${payId}/verify`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tenantToken}` },
      body: JSON.stringify({ status: 'verified' })
    });
    assert.equal(selfVerify.status, 403);

    // Landlord verifies payment
    const landlordVerify = await req(`/api/payments/${payId}/verify`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${landlordToken}` },
      body: JSON.stringify({ status: 'verified' })
    });
    assert.equal(landlordVerify.status, 200);
    assert.equal(landlordVerify.json.status, 'verified');

    // 7. AES-256-GCM & Ed25519 verification + Tamper Simulation
    const verifyOk = await req('/api/contracts/ctr-1001/verify', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tenantToken}` },
      body: JSON.stringify({ simulateTamper: false })
    });
    assert.equal(verifyOk.status, 200);
    assert.equal(verifyOk.json.hashMatches, true);
    assert.equal(verifyOk.json.allSignaturesValid, true);

    const verifyTamper = await req('/api/contracts/ctr-1001/verify', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tenantToken}` },
      body: JSON.stringify({ simulateTamper: true })
    });
    assert.equal(verifyTamper.status, 200);
    assert.equal(verifyTamper.json.hashMatches, false);
    assert.equal(verifyTamper.json.allSignaturesValid, false);

    console.log('ALL RENTGUARD V2 E2E TESTS PASSED!');
  } finally {
    server.close();
  }
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
