const state = {
  token: localStorage.getItem('rg_token') || null,
  user: null,
  keyFingerprint: '',
  agents: [],
  properties: [],
  contracts: [],
  payments: [],
  auditLogs: [],
  activeView: 'dashboard',
  selectedContract: null,
  contractTab: 'doc', // 'doc' | 'crypto'
  verifyResult: null,
  authMode: 'login',
  modal: null, // 'new-contract' | 'new-property' | 'edit-property'
  editingProperty: null
};

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function toast(message, isError = false) {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${isError ? 'error' : ''}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3800);
}

async function api(path, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Ralat HTTP ${res.status}`);
  }
  return data;
}

async function loadSessionData() {
  if (!state.token) return render();
  try {
    const [meData, agentsData, propsData, contractsData, paymentsData, auditData] = await Promise.all([
      api('/api/auth/me'),
      api('/api/agents'),
      api('/api/properties'),
      api('/api/contracts'),
      api('/api/payments'),
      api('/api/audit-logs')
    ]);
    state.user = meData.user;
    state.keyFingerprint = meData.keyFingerprint;
    state.agents = agentsData.agents || [];
    state.properties = propsData.properties;
    state.contracts = contractsData.contracts;
    state.payments = paymentsData.payments || [];
    state.auditLogs = auditData.logs;
    if (!state.selectedContract && state.contracts.length > 0) {
      const detail = await api(`/api/contracts/${state.contracts[0].id}`);
      state.selectedContract = detail.contract;
    }
  } catch (err) {
    console.error(err);
    localStorage.removeItem('rg_token');
    state.token = null;
    state.user = null;
  }
  render();
}

function logout() {
  localStorage.removeItem('rg_token');
  state.token = null;
  state.user = null;
  state.selectedContract = null;
  state.activeView = 'dashboard';
  render();
}

async function quickDemoLogin(email) {
  try {
    const data = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password: 'RentGuard2026!' })
    });
    state.token = data.token;
    localStorage.setItem('rg_token', data.token);
    toast(`Log masuk berjaya sebagai ${data.user.name}`);
    await loadSessionData();
  } catch (err) {
    toast(err.message, true);
  }
}

async function openContract(contractId) {
  try {
    const data = await api(`/api/contracts/${contractId}`);
    state.selectedContract = data.contract;
    state.verifyResult = null;
    state.contractTab = 'doc';
    state.activeView = 'contracts';
    render();
  } catch (err) {
    toast(err.message, true);
  }
}

async function signSelectedContract() {
  if (!state.selectedContract) return;
  try {
    const res = await api(`/api/contracts/${state.selectedContract.id}/sign`, {
      method: 'POST',
      body: JSON.stringify({})
    });
    toast(res.message);
    await loadSessionData();
    await openContract(state.selectedContract.id);
  } catch (err) {
    toast(err.message, true);
  }
}

async function runCryptoVerify(simulateTamper = false) {
  if (!state.selectedContract) return;
  try {
    const res = await api(`/api/contracts/${state.selectedContract.id}/verify`, {
      method: 'POST',
      body: JSON.stringify({ simulateTamper })
    });
    state.verifyResult = res;
    if (simulateTamper) {
      toast('Simulasi pengubahsuaian dikesan! Hash SHA-256 & tandatangan gagal.', true);
    } else {
      toast('Integriti dokumen & tandatangan Ed25519 disahkan SAH.');
    }
    const auditData = await api('/api/audit-logs');
    state.auditLogs = auditData.logs;
    render();
  } catch (err) {
    toast(err.message, true);
  }
}

async function verifyPayment(paymentId, decision) {
  try {
    const res = await api(`/api/payments/${paymentId}/verify`, {
      method: 'POST',
      body: JSON.stringify({ status: decision })
    });
    toast(res.message);
    await loadSessionData();
  } catch (err) {
    toast(err.message, true);
  }
}

function statusBadge(status) {
  const map = {
    active: '<span class="badge badge-active">Aktif &amp; Sah</span>',
    pending_signature: '<span class="badge badge-pending">Menunggu Tandatangan</span>',
    draft: '<span class="badge badge-info">Draf</span>'
  };
  return map[status] || `<span class="badge badge-info">${esc(status)}</span>`;
}

function paymentBadge(status) {
  if (status === 'verified') return '<span class="badge badge-active">Disahkan Lunas</span>';
  if (status === 'rejected') return '<span class="badge badge-high">Ditolak</span>';
  return '<span class="badge badge-pending">Menunggu Pengesahan</span>';
}

function renderAuth() {
  return `
    <div class="auth-wrapper">
      <div class="auth-hero">
        <div>
          <div class="brand-badge">
            <div class="brand-icon">🛡️</div>
            <span>RentGuard</span>
          </div>
          <h1>Sistem Pengurusan Kontrak Sewaan, Agen &amp; Perlindungan Penyewa</h1>
          <p class="lead">
            Platform khusus untuk <strong>Tuan Rumah</strong>, <strong>Agen Hartanah</strong>, dan <strong>Penyewa</strong>:
            penjana surat perjanjian rasmi sedia dimati setem LHDN, rekod bayaran sewa bulanan,
            serta enkripsi AES-256-GCM &amp; tandatangan digital Ed25519.
          </p>
          <div class="pillar-grid">
            <div class="pillar-card">
              <h4>📜 Surat Sedia Mati Setem</h4>
              <p>Tuan rumah masukkan maklumat penyewa &amp; cetak surat perjanjian rasmi LHDN.</p>
            </div>
            <div class="pillar-card">
              <h4>💳 Rekod &amp; Pantau Sewa</h4>
              <p>Penyewa hantar resit bayaran bulanan; tuan rumah &amp; agen sahkan secara langsung.</p>
            </div>
            <div class="pillar-card">
              <h4>🔐 Keselamatan Siber</h4>
              <p>Enkripsi AES-256-GCM, tandatangan Ed25519 &amp; paparan berasingan mengikut peranan.</p>
            </div>
          </div>
        </div>
        <div style="font-size:0.82rem; color:#94a3b8;">
          RentGuard &bull; Tuan Rumah &bull; Agen REN &bull; Penyewa &bull; Sedia Mati Setem LHDN
        </div>
      </div>

      <div class="auth-panel">
        <div class="auth-card">
          <div class="auth-tabs">
            <button class="auth-tab ${state.authMode === 'login' ? 'active' : ''}" onclick="setAuthMode('login')">Log Masuk</button>
            <button class="auth-tab ${state.authMode === 'register' ? 'active' : ''}" onclick="setAuthMode('register')">Daftar Akaun</button>
          </div>

          <form id="auth-form" onsubmit="handleAuthSubmit(event)">
            ${state.authMode === 'register' ? `
              <div class="form-group">
                <label>Nama Penuh</label>
                <input id="auth-name" type="text" placeholder="cth. Amirul Hakim" required />
              </div>
              <div class="form-group">
                <label>Peranan Akaun (RBAC)</label>
                <select id="auth-role">
                  <option value="landlord">Tuan Rumah (Landlord)</option>
                  <option value="agent">Agen Hartanah (Agent)</option>
                  <option value="tenant">Penyewa (Tenant)</option>
                </select>
              </div>
            ` : ''}
            <div class="form-group">
              <label>Emel</label>
              <input id="auth-email" type="email" placeholder="nama@domain.my" required />
            </div>
            <div class="form-group">
              <label>Kata Laluan</label>
              <input id="auth-password" type="password" placeholder="Minimum 6 aksara" required />
            </div>
            <button class="btn btn-primary btn-block" type="submit">
              ${state.authMode === 'login' ? 'Log Masuk ke Sistem' : 'Cipta Akaun &amp; Kunci Ed25519'}
            </button>
          </form>

          <div class="demo-box">
            <p>Log Masuk Demo Pantas (Kata laluan: RentGuard2026!):</p>
            <div class="demo-btns" style="grid-template-columns: repeat(2, 1fr);">
              <button class="demo-btn" onclick="quickDemoLogin('ahmad@rentguard.my')">🏠 Tuan Rumah</button>
              <button class="demo-btn" onclick="quickDemoLogin('farid@agent.my')">🤝 Agen Hartanah</button>
              <button class="demo-btn" onclick="quickDemoLogin('siti@tenant.my')">👤 Penyewa</button>
              <button class="demo-btn" onclick="quickDemoLogin('admin@rentguard.my')">🛡️ Admin Siber</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

// Separate Dashboard for TENANT vs LANDLORD/AGENT/ADMIN
function renderTenantDashboard() {
  const activeContract = state.contracts.find((c) => c.status === 'active') || state.contracts[0];
  const pendingCount = state.payments.filter((p) => p.status === 'pending').length;
  const verifiedTotal = state.payments.filter((p) => p.status === 'verified').reduce((s, p) => s + Number(p.amount_myr || 0), 0);

  return `
    <div class="topbar">
      <div>
        <h2>Portal Penyewa</h2>
        <p>Selamat datang, <strong>${esc(state.user.name)}</strong>. Semak perjanjian sewaan dan rekodkan bayaran sewa bulanan anda.</p>
      </div>
      <div style="display:flex; gap:0.6rem; flex-wrap:wrap;">
        <button class="btn btn-primary" onclick="switchView('payments')">💳 Hantar Rekod Bayaran Sewa</button>
        ${activeContract ? `<button class="btn btn-secondary" onclick="openContract('${esc(activeContract.id)}')">📜 Lihat &amp; Cetak Surat Sewaan</button>` : ''}
      </div>
    </div>

    <div class="kpi-grid" style="grid-template-columns: repeat(3, 1fr);">
      <div class="card">
        <div class="kpi-label">Perjanjian Sewaan Saya</div>
        <div class="kpi-value">${state.contracts.length}</div>
        <div class="kpi-sub">${activeContract ? esc(activeContract.property_title) : 'Tiada kontrak'}</div>
      </div>
      <div class="card">
        <div class="kpi-label">Sewa Bulanan Semasa</div>
        <div class="kpi-value" style="color:var(--primary)">RM ${activeContract ? Number(activeContract.monthly_rent).toLocaleString('ms-MY') : '0'}</div>
        <div class="kpi-sub">Bayar sebelum 5 haribulan</div>
      </div>
      <div class="card">
        <div class="kpi-label">Jumlah Bayaran Disahkan</div>
        <div class="kpi-value" style="color:var(--success)">RM ${verifiedTotal.toLocaleString('ms-MY')}</div>
        <div class="kpi-sub">${pendingCount} menunggu pengesahan tuan rumah</div>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:1rem;">
          <h3>Kontrak Sewaan Saya</h3>
          <button class="btn btn-sm btn-secondary" onclick="switchView('contracts')">Buka Semua</button>
        </div>
        ${state.contracts.length === 0 ? '<p style="color:var(--muted);">Tiada kontrak sewaan ditemui.</p>' : state.contracts.map((c) => `
          <div class="contract-row" onclick="openContract('${esc(c.id)}')">
            <div>
              <div style="font-weight:700; font-size:0.93rem;">${esc(c.title)}</div>
              <div style="font-size:0.79rem; color:var(--muted);">Tuan Rumah: ${esc(c.landlord_name)} &bull; RM ${c.monthly_rent}/bln</div>
            </div>
            <div>${statusBadge(c.status)}</div>
          </div>
        `).join('')}
      </div>

      <div class="card">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:1rem;">
          <h3>Status Bayaran Sewa Terkini</h3>
          <button class="btn btn-sm btn-primary" onclick="switchView('payments')">+ Rekod Bayaran</button>
        </div>
        ${state.payments.length === 0 ? '<p style="color:var(--muted);">Belum ada rekod bayaran.</p>' : state.payments.slice(0, 5).map((p) => `
          <div style="padding:0.65rem 0; border-bottom:1px solid var(--border); font-size:0.84rem; display:flex; justify-content:space-between; align-items:center;">
            <div>
              <strong>${esc(p.month_label)}</strong> — RM ${Number(p.amount_myr).toFixed(2)}
              <div style="font-size:0.76rem; color:var(--muted);">Rujukan: ${esc(p.reference_no)}</div>
            </div>
            ${paymentBadge(p.status)}
          </div>
        `).join('')}
      </div>
    </div>
  `;
}

function renderLandlordDashboard() {
  const totalContracts = state.contracts.length;
  const activeCount = state.contracts.filter((c) => c.status === 'active').length;
  const pendingPayments = state.payments.filter((p) => p.status === 'pending').length;
  const verifiedTotal = state.payments.filter((p) => p.status === 'verified').reduce((s, p) => s + Number(p.amount_myr || 0), 0);

  return `
    <div class="topbar">
      <div>
        <h2>${state.user.role === 'agent' ? 'Portal Agen Hartanah' : 'Portal Tuan Rumah'}</h2>
        <p>Urus hartanah, jana surat perjanjian penyewa sedia mati setem LHDN, dan pantau bayaran sewa bulanan.</p>
      </div>
      <div style="display:flex; gap:0.6rem; flex-wrap:wrap;">
        <button class="btn btn-primary" onclick="openModal('new-contract')">📜 Jana Surat &amp; Kontrak Penyewa</button>
        <button class="btn btn-secondary" onclick="openModal('new-property')">🏠 + Hartanah</button>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="card">
        <div class="kpi-label">Jumlah Hartanah</div>
        <div class="kpi-value">${state.properties.length}</div>
        <div class="kpi-sub">Unit kediaman berdaftar</div>
      </div>
      <div class="card">
        <div class="kpi-label">Kontrak Sewaan</div>
        <div class="kpi-value">${totalContracts}</div>
        <div class="kpi-sub">${activeCount} aktif &amp; ditandatangani</div>
      </div>
      <div class="card">
        <div class="kpi-label">Kutipan Sewa Disahkan</div>
        <div class="kpi-value" style="color:var(--success)">RM ${verifiedTotal.toLocaleString('ms-MY')}</div>
        <div class="kpi-sub">${pendingPayments} bayaran menunggu pengesahan</div>
      </div>
      <div class="card">
        <div class="kpi-label">Keselamatan Dokumen</div>
        <div class="kpi-value" style="font-size:1.2rem; color:var(--primary)">AES-256-GCM</div>
        <div class="kpi-sub">Tandatangan Ed25519 aktif</div>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:1rem;">
          <h3>Kontrak &amp; Surat Penyewa</h3>
          <button class="btn btn-sm btn-secondary" onclick="switchView('contracts')">Lihat Semua</button>
        </div>
        ${state.contracts.map((c) => `
          <div class="contract-row" onclick="openContract('${esc(c.id)}')">
            <div>
              <div style="font-weight:700; font-size:0.93rem;">${esc(c.title)}</div>
              <div style="font-size:0.79rem; color:var(--muted);">Penyewa: ${esc(c.tenant_email)} &bull; RM ${c.monthly_rent}/bln</div>
            </div>
            <div>${statusBadge(c.status)}</div>
          </div>
        `).join('')}
      </div>

      <div class="card">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:1rem;">
          <h3>Pemantauan Bayaran Sewa Bulanan</h3>
          <button class="btn btn-sm btn-secondary" onclick="switchView('payments')">Sahkan Bayaran</button>
        </div>
        ${state.payments.length === 0 ? '<p style="color:var(--muted);">Belum ada rekod bayaran.</p>' : state.payments.slice(0, 5).map((p) => `
          <div style="padding:0.65rem 0; border-bottom:1px solid var(--border); font-size:0.84rem; display:flex; justify-content:space-between; align-items:center;">
            <div>
              <strong>${esc(p.month_label)}</strong> — RM ${Number(p.amount_myr).toFixed(2)}
              <div style="font-size:0.76rem; color:var(--muted);">${esc(p.tenant_email)} &bull; ${esc(p.reference_no)}</div>
            </div>
            ${paymentBadge(p.status)}
          </div>
        `).join('')}
      </div>
    </div>
  `;
}

function renderContractsView() {
  const c = state.selectedContract;
  const isTenant = state.user.role === 'tenant';
  return `
    <div class="topbar">
      <div>
        <h2>${isTenant ? 'Perjanjian Sewaan Saya' : 'Surat Perjanjian &amp; Kontrak Penyewa'}</h2>
        <p>${isTenant
          ? 'Semak surat perjanjian rasmi anda, cetak untuk rujukan/mati setem, dan tandatangani secara digital.'
          : 'Masukkan maklumat penyewa untuk menjana surat rasmi lengkap yang sedia dicetak dan dimati setem LHDN.'}</p>
      </div>
      ${!isTenant ? `<button class="btn btn-primary" onclick="openModal('new-contract')">📜 Jana Surat &amp; Kontrak Baharu</button>` : ''}
    </div>

    <div class="grid-2" style="grid-template-columns: 0.85fr 1.45fr; align-items:start;">
      <div class="card contract-list-col">
        <h3 style="margin-bottom:0.9rem;">Senarai Kontrak (${state.contracts.length})</h3>
        ${state.contracts.map((item) => `
          <div class="contract-row" style="${c && c.id === item.id ? 'border-color:var(--primary); background:#f0fdfa;' : ''}" onclick="openContract('${esc(item.id)}')">
            <div>
              <div style="font-weight:700; font-size:0.9rem;">${esc(item.title)}</div>
              <div style="font-size:0.78rem; color:var(--muted); margin-top:0.2rem;">
                ${isTenant ? `Tuan Rumah: ${esc(item.landlord_name)}` : `Penyewa: ${esc(item.tenant_email)}`}
              </div>
            </div>
            <div>${statusBadge(item.status)}</div>
          </div>
        `).join('')}
      </div>

      <div class="card">
        ${!c ? `
          <div style="text-align:center; padding:3rem 1rem; color:var(--muted);">
            <div style="font-size:2rem; margin-bottom:0.5rem;">📜</div>
            <p>Pilih mana-mana kontrak di sebelah kiri untuk membuka surat perjanjian rasmi (sedia cetak LHDN) dan pengesahan tandatangan digital.</p>
          </div>
        ` : renderContractDetail(c)}
      </div>
    </div>
  `;
}

function renderContractDetail(c) {
  const userHasSigned = c.signatures.some((s) => s.signerId === state.user.id);

  return `
    <div class="no-print" style="display:flex; justify-content:space-between; align-items:flex-start; gap:1rem; flex-wrap:wrap;">
      <div>
        <h3 style="font-size:1.15rem;">${esc(c.title)}</h3>
        <div style="font-size:0.82rem; color:var(--muted);">
          ${esc(c.propertyTitle)} &bull; RM ${c.monthlyRent}/bln &bull; Penyewa: ${esc(c.tenantEmail)}
        </div>
      </div>
      <div style="display:flex; gap:0.5rem; align-items:center; flex-wrap:wrap;">
        ${statusBadge(c.status)}
        ${c.stampedDoc ? '<span class="badge badge-active">✅ Dimati Setem LHDN</span>' : '<span class="badge badge-pending">Belum Mati Setem</span>'}
        <button class="btn btn-secondary btn-sm" onclick="printFormalContract()">🖨️ Cetak Surat (Mati Setem LHDN)</button>
        ${['landlord', 'agent', 'admin'].includes(state.user.role) ? `<button class="btn btn-primary btn-sm" onclick="setContractTab('stamped')">📤 Muat Naik Mati Setem</button>` : ''}
        ${!userHasSigned && state.user.role !== 'admin' ? `
          <button class="btn btn-primary btn-sm" onclick="signSelectedContract()">✍️ Tandatangan Digital</button>
        ` : userHasSigned ? `<span class="badge badge-info">Anda Telah Tandatangan</span>` : ''}
      </div>
    </div>

    <div class="tabs-bar no-print">
      <button class="tab-btn ${state.contractTab === 'doc' ? 'active' : ''}" onclick="setContractTab('doc')">📜 Surat Perjanjian (Sedia Cetak LHDN)</button>
      <button class="tab-btn ${state.contractTab === 'stamped' ? 'active' : ''}" onclick="setContractTab('stamped')">🏛️ Dokumen Mati Setem ${c.stampedDoc ? '✅' : ''}</button>
      <button class="tab-btn ${state.contractTab === 'crypto' ? 'active' : ''}" onclick="setContractTab('crypto')">🔐 Enkripsi &amp; Tandatangan Digital</button>
    </div>

    ${state.contractTab === 'doc' ? `
      <div class="no-print" style="margin-bottom:0.75rem; display:flex; justify-content:space-between; align-items:center; font-size:0.82rem; color:var(--muted); flex-wrap:wrap; gap:0.5rem;">
        <span>Dokumen didekripsi daripada AES-256-GCM. Integriti SHA-256: <strong style="color:${c.security.integrityValid ? 'var(--success)' : 'var(--danger)'}">${c.security.integrityValid ? 'SAH' : 'GAGAL'}</strong></span>
        <button class="btn btn-primary btn-sm" onclick="printFormalContract()">🖨️ Cetak Sekarang / Simpan PDF</button>
      </div>
      <div class="formal-letter">${esc(c.decryptedText)}</div>
    ` : state.contractTab === 'stamped' ? `
      ${c.stampedDoc ? `
        <div style="background:#ecfdf5; border:1px solid #a7f3d0; border-radius:10px; padding:1rem; margin-bottom:1rem;">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem;">
            <div>
              <strong style="color:var(--success);">✅ Dokumen Telah Dimati Setem LHDN</strong>
              <div style="font-size:0.82rem; color:var(--navy-2); margin-top:0.25rem;">
                Fail: <strong>${esc(c.stampedDoc.name)}</strong>
                ${c.stampedDoc.adjudicationNo ? ` &bull; No. Adjudikasi LHDN: <code>${esc(c.stampedDoc.adjudicationNo)}</code>` : ''}
              </div>
              <div style="font-size:0.76rem; color:var(--muted);">Dimuat naik oleh ${esc(c.stampedDoc.uploadedBy)} pada ${new Date(c.stampedDoc.uploadedAt).toLocaleString('ms-MY')}</div>
            </div>
            <a class="btn btn-primary btn-sm" href="${esc(c.stampedDoc.data)}" download="${esc(c.stampedDoc.name)}">⬇️ Muat Turun Dokumen</a>
          </div>
          ${c.stampedDoc.data.startsWith('data:image/') ? `
            <div style="margin-top:0.9rem;"><img src="${esc(c.stampedDoc.data)}" alt="Dokumen Mati Setem" style="max-width:100%; border-radius:8px; border:1px solid var(--border);" /></div>
          ` : c.stampedDoc.data.startsWith('data:application/pdf') ? `
            <div style="margin-top:0.9rem;"><iframe src="${esc(c.stampedDoc.data)}" style="width:100%; height:440px; border:1px solid var(--border); border-radius:8px;"></iframe></div>
          ` : ''}
        </div>
      ` : `
        <div style="background:var(--surface-alt); border:1px dashed var(--border); border-radius:10px; padding:1.5rem; text-align:center; color:var(--muted); margin-bottom:1rem;">
          Belum ada dokumen mati setem LHDN dimuat naik untuk kontrak ini.
        </div>
      `}
      ${['landlord', 'agent', 'admin'].includes(state.user.role) ? `
        <div style="border-top:1px solid var(--border); padding-top:1rem;">
          <h4 style="margin-bottom:0.75rem;">${c.stampedDoc ? 'Kemas Kini Dokumen Mati Setem LHDN' : 'Muat Naik Dokumen Yang Telah Dimati Setem LHDN'}</h4>
          <form onsubmit="handleUploadStamped(event)">
            <div class="grid-2">
              <div class="form-group">
                <label>Pilih Fail Mati Setem (.pdf / .jpg / .png)</label>
                <input id="stamped-file" type="file" accept=".pdf,image/*" required />
              </div>
              <div class="form-group">
                <label>No. Adjudikasi / Sijil STAMPS LHDN (Pilihan)</label>
                <input id="stamped-adj" placeholder="cth. STAMPS-2026-881234" value="${c.stampedDoc?.adjudicationNo ? esc(c.stampedDoc.adjudicationNo) : ''}" />
              </div>
            </div>
            <button type="submit" class="btn btn-primary btn-sm">📤 Muat Naik Dokumen Mati Setem</button>
          </form>
        </div>
      ` : ''}
    ` : `
      <div style="margin-bottom:1rem;">
        <h4 style="margin-bottom:0.5rem;">Metadata Vault Kriptografi (${esc(c.security.algorithm)})</h4>
        <div class="mono-box">
          <div><strong>SHA-256 Document Hash:</strong> ${esc(c.security.contentHashSha256)}</div>
          <div><strong>AES-256-GCM IV:</strong> ${esc(c.security.ivHex)}</div>
          <div><strong>GCM Auth Tag:</strong> ${esc(c.security.authTagHex)}</div>
          <div><strong>Ciphertext Preview:</strong> ${esc(c.security.ciphertextPreview)}</div>
        </div>
      </div>
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.6rem; flex-wrap:wrap; gap:0.5rem;">
        <h4>Tandatangan Digital Ed25519 (${c.signatures.length})</h4>
        <div style="display:flex; gap:0.5rem;">
          <button class="btn btn-primary btn-sm" onclick="runCryptoVerify(false)">✓ Sahkan Integriti</button>
          <button class="btn btn-outline-danger btn-sm" onclick="runCryptoVerify(true)">⚠️ Uji Simulasi Pengubahsuaian</button>
        </div>
      </div>
      ${c.signatures.length === 0 ? '<p style="font-size:0.85rem; color:var(--muted);">Belum ada tandatangan digital.</p>' : `
        <div class="table-wrap">
          <table>
            <thead><tr><th>Penandatangan</th><th>Peranan</th><th>Cap Kunci Awam</th><th>Status</th></tr></thead>
            <tbody>
              ${c.signatures.map((s) => `
                <tr>
                  <td><strong>${esc(s.signerName)}</strong><br><span style="font-size:0.75rem;color:var(--muted);">${esc(s.signerEmail)}</span></td>
                  <td>${esc(s.signerRole)}</td>
                  <td style="font-family:var(--mono); font-size:0.76rem;">${esc(s.publicKeyFingerprint)}</td>
                  <td>${s.verified ? '<span class="badge badge-success">SAH (Ed25519)</span>' : '<span class="badge badge-high">TIDAK SAH</span>'}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `}
      ${state.verifyResult ? `
        <div style="margin-top:1rem; padding:1rem; border-radius:10px; border:1px solid ${state.verifyResult.hashMatches ? '#a7f3d0' : '#fecaca'}; background:${state.verifyResult.hashMatches ? '#ecfdf5' : '#fef2f2'}; font-size:0.84rem;">
          <strong>Hasil Pengesahan (${state.verifyResult.simulateTamper ? 'SIMULASI TAMPER' : 'SEMAKAN SEBENAR'}):</strong>
          <div style="font-family:var(--mono); font-size:0.75rem; margin-top:0.4rem;">
            Expected SHA-256: ${esc(state.verifyResult.expectedHash)}<br>
            Computed SHA-256: ${esc(state.verifyResult.computedHash)}<br>
            Padanan Hash: <strong>${state.verifyResult.hashMatches ? 'SEPADAN (SAH)' : 'BERBEZA (DOKUMEN DIUBAH!)'}</strong>
          </div>
        </div>
      ` : ''}
    `}
  `;
}

function renderPaymentsView() {
  const isTenant = state.user.role === 'tenant';
  const canVerify = ['landlord', 'agent', 'admin'].includes(state.user.role);
  const totalVerified = state.payments.filter((p) => p.status === 'verified').reduce((s, p) => s + Number(p.amount_myr || 0), 0);
  const totalPending = state.payments.filter((p) => p.status === 'pending').reduce((s, p) => s + Number(p.amount_myr || 0), 0);

  return `
    <div class="topbar">
      <div>
        <h2>${isTenant ? 'Rekod Pembayaran Sewaan Saya' : 'Pemantauan Bayaran Sewa Bulanan'}</h2>
        <p>${isTenant
          ? 'Masukkan maklumat pembayaran sewa setiap bulan berserta nombor rujukan dan bukti resit.'
          : 'Pantau semua pembayaran sewaan bulanan penyewa dan sahkan resit transaksi.'}</p>
      </div>
    </div>

    <div class="kpi-grid" style="grid-template-columns: repeat(3, 1fr);">
      <div class="card">
        <div class="kpi-label">${isTenant ? 'Jumlah Sewa Disahkan' : 'Jumlah Kutipan Disahkan'}</div>
        <div class="kpi-value" style="color:var(--success)">RM ${totalVerified.toLocaleString('ms-MY')}</div>
      </div>
      <div class="card">
        <div class="kpi-label">Menunggu Pengesahan</div>
        <div class="kpi-value" style="color:var(--warn)">RM ${totalPending.toLocaleString('ms-MY')}</div>
      </div>
      <div class="card">
        <div class="kpi-label">Jumlah Rekod Transaksi</div>
        <div class="kpi-value">${state.payments.length}</div>
      </div>
    </div>

    <div class="${isTenant ? 'grid-2' : ''}" style="${isTenant ? 'grid-template-columns: 0.9fr 1.3fr; align-items:start;' : ''}">
      ${isTenant ? `
        <div class="card">
          <h3 style="margin-bottom:1rem;">Hantar Rekod Bayaran Sewa</h3>
          <form onsubmit="handleSubmitPayment(event)">
            <div class="form-group">
              <label>Kontrak / Unit Sewaan</label>
              <select id="pay-contract" required>
                ${state.contracts.map((c) => `<option value="${esc(c.id)}">${esc(c.title)} (RM ${c.monthly_rent}/bln)</option>`).join('')}
              </select>
            </div>
            <div class="grid-2">
              <div class="form-group"><label>Bulan &amp; Tahun</label><input id="pay-month" required placeholder="cth. Januari 2027" value="Januari 2027" /></div>
              <div class="form-group"><label>Jumlah Dibayar (RM)</label><input id="pay-amount" type="number" step="0.01" required value="${state.contracts[0]?.monthly_rent || 2400}" /></div>
            </div>
            <div class="grid-2">
              <div class="form-group">
                <label>Kaedah Bayaran</label>
                <select id="pay-method">
                  <option value="DuitNow / FPX">DuitNow / FPX</option>
                  <option value="Pemindahan Bank (IBG/Instant)">Pemindahan Bank (Instant)</option>
                  <option value="Kad Kredit / Debit">Kad Kredit / Debit</option>
                  <option value="Tunai (Resit Rasmi)">Tunai (Resit Rasmi)</option>
                </select>
              </div>
              <div class="form-group"><label>Tarikh Bayar</label><input id="pay-date" type="date" required value="${new Date().toISOString().slice(0, 10)}" /></div>
            </div>
            <div class="form-group"><label>No. Rujukan Transaksi Bank</label><input id="pay-ref" required placeholder="cth. DN-20270104-9912" /></div>
            <div class="form-group">
              <label>Muat Naik Bukti Resit (Pilihan - Imej/PDF)</label>
              <input id="pay-receipt" type="file" accept="image/*,.pdf" />
            </div>
            <div class="form-group"><label>Catatan</label><input id="pay-notes" placeholder="cth. Bayaran penuh sewa Januari" /></div>
            <button type="submit" class="btn btn-primary btn-block">💳 Hantar Rekod Bayaran</button>
          </form>
        </div>
      ` : ''}

      <div class="card">
        <h3 style="margin-bottom:1rem;">Sejarah &amp; Status Bayaran Bulanan</h3>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Bulan</th>
                <th>Hartanah / Penyewa</th>
                <th>Jumlah</th>
                <th>Rujukan &amp; Resit</th>
                <th>Status</th>
                ${canVerify ? '<th>Tindakan Tuan Rumah</th>' : ''}
              </tr>
            </thead>
            <tbody>
              ${state.payments.length === 0 ? `<tr><td colspan="6" style="text-align:center;color:var(--muted);">Tiada rekod bayaran.</td></tr>` : state.payments.map((p) => `
                <tr>
                  <td><strong>${esc(p.month_label)}</strong><br><span style="font-size:0.75rem;color:var(--muted);">${esc(p.paid_date)}</span></td>
                  <td>${esc(p.property_title)}<br><span style="font-size:0.75rem;color:var(--muted);">${esc(p.tenant_email)}</span></td>
                  <td><strong>RM ${Number(p.amount_myr).toFixed(2)}</strong><br><span style="font-size:0.75rem;color:var(--muted);">${esc(p.payment_method)}</span></td>
                  <td>
                    <code style="font-size:0.78rem;">${esc(p.reference_no)}</code>
                    ${p.receipt_name ? `<div style="font-size:0.75rem;color:var(--primary-dark);">📎 ${esc(p.receipt_name)}</div>` : ''}
                    ${p.notes ? `<div style="font-size:0.74rem;color:var(--muted);">${esc(p.notes)}</div>` : ''}
                  </td>
                  <td>
                    ${paymentBadge(p.status)}
                    ${p.verified_by ? `<div style="font-size:0.72rem;color:var(--muted); margin-top:0.2rem;">Oleh: ${esc(p.verified_by)}</div>` : ''}
                  </td>
                  ${canVerify ? `
                    <td>
                      ${p.status === 'pending' ? `
                        <div style="display:flex; gap:0.35rem;">
                          <button class="btn btn-primary btn-sm" onclick="verifyPayment('${esc(p.id)}','verified')">✓ Sahkan</button>
                          <button class="btn btn-outline-danger btn-sm" onclick="verifyPayment('${esc(p.id)}','rejected')">✕ Tolak</button>
                        </div>
                      ` : `<span style="font-size:0.76rem;color:var(--muted);">Selesai</span>`}
                    </td>
                  ` : ''}
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

function renderPropertiesView() {
  return `
    <div class="topbar">
      <div><h2>Pengurusan Hartanah</h2><p>Senarai unit kediaman yang diurus oleh Tuan Rumah &amp; Agen Hartanah.</p></div>
      <button class="btn btn-primary" onclick="openModal('new-property')">+ Tambah Hartanah / Rumah</button>
    </div>
    <div class="grid-3">
      ${state.properties.map((p) => `
        <div class="card">
          <div style="display:flex; justify-content:space-between; align-items:start; margin-bottom:0.5rem;">
            <h3 style="font-size:1rem;">${esc(p.title)}</h3>
            <span class="badge badge-info">${esc(p.status)}</span>
          </div>
          <p style="font-size:0.82rem; color:var(--muted); margin-bottom:0.8rem;">${esc(p.address)}</p>
          <div style="font-size:0.9rem; font-weight:700; color:var(--primary-dark);">RM ${p.monthly_rent} / bulan</div>
          <div style="font-size:0.78rem; color:var(--muted); margin-bottom:0.9rem;">Deposit standard: ${p.deposit_months} bulan</div>
          <div style="display:flex; gap:0.45rem; border-top:1px solid var(--border); padding-top:0.75rem;">
            <button class="btn btn-secondary btn-sm" onclick="openEditProperty('${esc(p.id)}')">✏️ Edit</button>
            <button class="btn btn-outline-danger btn-sm" onclick="deleteProperty('${esc(p.id)}')">🗑️ Hapus</button>
          </div>
        </div>
      `).join('')}
    </div>
  `;
}

function renderAuditView() {
  return `
    <div class="topbar"><div><h2>Log Audit Keselamatan &amp; RBAC</h2><p>Jejak audit untuk pengesahan pematuhan, tandatangan digital, dan akses.</p></div></div>
    <div class="card">
      <div class="table-wrap">
        <table>
          <thead><tr><th>Masa</th><th>Pengguna</th><th>Tindakan</th><th>Butiran</th><th>Status</th></tr></thead>
          <tbody>
            ${state.auditLogs.map((l) => `
              <tr>
                <td style="font-size:0.78rem; color:var(--muted);">${new Date(l.created_at).toLocaleString('ms-MY')}</td>
                <td>${esc(l.user_email)}</td>
                <td><code style="font-size:0.78rem;">${esc(l.action)}</code></td>
                <td>${esc(l.details)}</td>
                <td><span class="badge ${l.status === 'SUCCESS' ? 'badge-success' : 'badge-high'}">${esc(l.status)}</span></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderModal() {
  if (!state.modal) return '';
  if (state.modal === 'new-property' || state.modal === 'edit-property') {
    const ep = state.modal === 'edit-property' ? state.editingProperty : null;
    return `
      <div class="modal-backdrop" onclick="if(event.target===this) closeModal()">
        <div class="modal">
          <h3 style="margin-bottom:1rem;">${ep ? '✏️ Kemas Kini Maklumat Hartanah' : '🏠 Tambah Hartanah / Rumah Baharu'}</h3>
          <form onsubmit="handleSaveProperty(event)">
            <div class="form-group"><label>Nama Hartanah / Unit</label><input id="prop-title" required value="${ep ? esc(ep.title) : ''}" placeholder="cth. Residensi Vista, Mont Kiara" /></div>
            <div class="form-group"><label>Alamat Penuh</label><input id="prop-address" required value="${ep ? esc(ep.address) : ''}" placeholder="No. Unit, Jalan, Poskod, Negeri" /></div>
            <div class="grid-3">
              <div class="form-group"><label>Sewa Bulanan (RM)</label><input id="prop-rent" type="number" min="100" required value="${ep ? ep.monthly_rent : 2000}" /></div>
              <div class="form-group"><label>Deposit (Bulan)</label><input id="prop-dep" type="number" step="0.5" min="1" required value="${ep ? ep.deposit_months : 2.5}" /></div>
              <div class="form-group">
                <label>Status Unit</label>
                <select id="prop-status">
                  <option value="available" ${ep?.status === 'available' ? 'selected' : ''}>Tersedia (Available)</option>
                  <option value="occupied" ${ep?.status === 'occupied' ? 'selected' : ''}>Disewa (Occupied)</option>
                  <option value="maintenance" ${ep?.status === 'maintenance' ? 'selected' : ''}>Selenggara (Maintenance)</option>
                </select>
              </div>
            </div>
            <div style="display:flex; gap:0.6rem; justify-content:flex-end; margin-top:1rem;">
              <button type="button" class="btn btn-secondary" onclick="closeModal()">Batal</button>
              <button type="submit" class="btn btn-primary">${ep ? 'Simpan Perubahan' : 'Simpan Hartanah'}</button>
            </div>
          </form>
        </div>
      </div>
    `;
  }
  if (state.modal === 'new-contract') {
    return `
      <div class="modal-backdrop" onclick="if(event.target===this) closeModal()">
        <div class="modal" style="max-width: 740px;">
          <h3 style="margin-bottom:0.35rem;">📜 Jana Surat Perjanjian Sewaan Lengkap (Sedia Mati Setem LHDN)</h3>
          <p style="font-size:0.82rem; color:var(--muted); margin-bottom:1rem;">Masukkan maklumat lengkap penyewa dan terma sewaan. Sistem akan menjana surat rasmi sedia cetak untuk dimati setem LHDN.</p>
          <form onsubmit="handleCreateContract(event)">
            <div class="grid-2">
              <div class="form-group">
                <label>Pilih Hartanah</label>
                <select id="ctr-prop" required>
                  ${state.properties.map((p) => `<option value="${esc(p.id)}">${esc(p.title)} (RM ${p.monthly_rent})</option>`).join('')}
                </select>
              </div>
              <div class="form-group">
                <label>Agen Hartanah (Pilihan)</label>
                <select id="ctr-agent">
                  <option value="">-- Tiada Agen (Terus Tuan Rumah) --</option>
                  ${state.agents.map((a) => `<option value="${esc(a.email)}" ${a.email === 'farid@agent.my' ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}
                </select>
              </div>
            </div>

            <div class="form-group"><label>Tajuk Perjanjian</label><input id="ctr-title" required value="Perjanjian Sewaan Kediaman 2026/2027" /></div>

            <h4 style="margin:0.8rem 0 0.5rem; color:var(--primary-dark);">1. Maklumat Lengkap Penyewa</h4>
            <div class="grid-2">
              <div class="form-group"><label>Nama Penuh Penyewa (ikut K/P)</label><input id="ten-name" required placeholder="cth. Muhammad Ali bin Abu" /></div>
              <div class="form-group"><label>No. K/P / Pasport</label><input id="ten-ic" required placeholder="cth. 940512-10-5511" /></div>
              <div class="form-group"><label>Emel Penyewa (Untuk Akses Portal Penyewa)</label><input id="ctr-tenant" type="email" required value="siti@tenant.my" /></div>
              <div class="form-group"><label>No. Telefon Penyewa</label><input id="ten-phone" required placeholder="cth. 013-987 6543" /></div>
              <div class="form-group"><label>Alamat Asal Penyewa</label><input id="ten-addr" required placeholder="Alamat tetap mengikut K/P" /></div>
              <div class="form-group"><label>Pekerjaan / Nama Majikan</label><input id="ten-emp" required placeholder="cth. Jurutera / ABC Sdn Bhd" /></div>
            </div>
            <div class="form-group"><label>Waris / Rujukan Kecemasan (Nama &amp; Telefon)</label><input id="ten-emerg" required placeholder="cth. Pn. Aminah (012-111 2233)" /></div>

            <h4 style="margin:0.8rem 0 0.5rem; color:var(--primary-dark);">2. Terma Sewaan &amp; Deposit (LHDN)</h4>
            <div class="grid-3">
              <div class="form-group"><label>Tarikh Mula Sewa</label><input id="term-start" type="date" required value="${new Date().toISOString().slice(0, 10)}" /></div>
              <div class="form-group"><label>Tempoh (Bulan)</label><input id="term-dur" type="number" min="1" required value="12" /></div>
              <div class="form-group"><label>Sewa Bulanan (RM)</label><input id="term-rent" type="number" min="100" required value="2200" /></div>
              <div class="form-group"><label>Deposit Sekuriti (Bln)</label><input id="term-sec" type="number" step="0.5" min="1" required value="2" /></div>
              <div class="form-group"><label>Deposit Utiliti (Bln)</label><input id="term-util" type="number" step="0.5" min="0" required value="0.5" /></div>
              <div class="form-group"><label>No. K/P Tuan Rumah</label><input id="term-lic" required value="800101-14-5521" /></div>
            </div>
            <div class="form-group"><label>Akaun Bank Tuan Rumah (Untuk Bayaran Sewa)</label><input id="term-bank" required value="Maybank Islamic — 5640 1234 8890" /></div>
            <div class="form-group"><label>Klausa Tambahan (Pilihan)</label><textarea id="term-extra" rows="2" placeholder="cth. Haiwan peliharaan tidak dibenarkan di dalam premis."></textarea></div>

            <div style="display:flex; gap:0.6rem; justify-content:flex-end; margin-top:1rem;">
              <button type="button" class="btn btn-secondary" onclick="closeModal()">Batal</button>
              <button type="submit" class="btn btn-primary">📜 Jana Surat Sedia Cetak &amp; Enkripsi</button>
            </div>
          </form>
        </div>
      </div>
    `;
  }
  return '';
}

function renderApp() {
  const isTenant = state.user.role === 'tenant';
  const views = {
    dashboard: isTenant ? renderTenantDashboard : renderLandlordDashboard,
    contracts: renderContractsView,
    payments: renderPaymentsView,
    properties: isTenant ? renderTenantDashboard : renderPropertiesView,
    audit: isTenant ? renderTenantDashboard : renderAuditView
  };
  const contentHtml = (views[state.activeView] || views.dashboard)();

  const navHtml = isTenant ? `
    <button class="nav-item ${state.activeView === 'dashboard' ? 'active' : ''}" onclick="switchView('dashboard')">📊 Ringkasan Saya</button>
    <button class="nav-item ${state.activeView === 'contracts' ? 'active' : ''}" onclick="switchView('contracts')">📜 Perjanjian Sewaan Saya</button>
    <button class="nav-item ${state.activeView === 'payments' ? 'active' : ''}" onclick="switchView('payments')">💳 Rekod Bayaran Sewa</button>
  ` : `
    <button class="nav-item ${state.activeView === 'dashboard' ? 'active' : ''}" onclick="switchView('dashboard')">📊 Papan Pemuka</button>
    <button class="nav-item ${state.activeView === 'contracts' ? 'active' : ''}" onclick="switchView('contracts')">📜 Kontrak &amp; Surat LHDN</button>
    <button class="nav-item ${state.activeView === 'payments' ? 'active' : ''}" onclick="switchView('payments')">💳 Pemantauan Bayaran</button>
    <button class="nav-item ${state.activeView === 'properties' ? 'active' : ''}" onclick="switchView('properties')">🏠 Hartanah</button>
    <button class="nav-item ${state.activeView === 'audit' ? 'active' : ''}" onclick="switchView('audit')">🔐 Log Audit</button>
  `;

  return `
    <div class="app-shell">
      <aside class="sidebar">
        <div>
          <div class="brand-badge" style="color:#fff; padding:0 0.5rem;">
            <div class="brand-icon">🛡️</div>
            <span>RentGuard</span>
          </div>
          <nav class="nav-list">${navHtml}</nav>
        </div>
        <div class="user-card">
          <div style="font-weight:700; color:#fff;">${esc(state.user.name)}</div>
          <div style="color:#94a3b8; font-size:0.76rem;">${esc(state.user.email)}</div>
          <span class="role-pill">${esc(state.user.role)}</span>
          <button class="btn btn-secondary btn-sm btn-block" style="margin-top:0.75rem;" onclick="logout()">Log Keluar</button>
        </div>
      </aside>
      <main class="main-area">${contentHtml}</main>
    </div>
    ${renderModal()}
  `;
}

function render() {
  const root = document.getElementById('app');
  root.innerHTML = state.user ? renderApp() : renderAuth();
}

window.setAuthMode = (mode) => { state.authMode = mode; render(); };
window.switchView = (view) => { state.activeView = view; render(); };
window.setContractTab = (tab) => { state.contractTab = tab; render(); };
window.openModal = (m) => { state.modal = m; render(); };
window.closeModal = () => { state.modal = null; render(); };
window.quickDemoLogin = quickDemoLogin;
window.openContract = openContract;
window.signSelectedContract = signSelectedContract;
window.runCryptoVerify = runCryptoVerify;
window.verifyPayment = verifyPayment;
window.logout = logout;
window.printFormalContract = () => {
  state.contractTab = 'doc';
  render();
  setTimeout(() => window.print(), 150);
};

window.handleAuthSubmit = async (ev) => {
  ev.preventDefault();
  const email = document.getElementById('auth-email').value.trim();
  const password = document.getElementById('auth-password').value;
  try {
    if (state.authMode === 'register') {
      const name = document.getElementById('auth-name').value.trim();
      const role = document.getElementById('auth-role').value;
      const data = await api('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ name, email, password, role })
      });
      state.token = data.token;
      localStorage.setItem('rg_token', data.token);
      toast('Pendaftaran & penjanaan kunci Ed25519 berjaya!');
    } else {
      const data = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password })
      });
      state.token = data.token;
      localStorage.setItem('rg_token', data.token);
      toast(`Selamat datang, ${data.user.name}`);
    }
    await loadSessionData();
  } catch (err) {
    toast(err.message, true);
  }
};

window.openEditProperty = (id) => {
  state.editingProperty = state.properties.find((p) => p.id === id) || null;
  if (state.editingProperty) {
    state.modal = 'edit-property';
    render();
  }
};

window.deleteProperty = async (id) => {
  if (!confirm('Adakah anda pasti ingin menghapuskan maklumat hartanah ini?')) return;
  try {
    const res = await api(`/api/properties/${id}`, { method: 'DELETE' });
    toast(res.message || 'Hartanah dihapuskan.');
    await loadSessionData();
  } catch (err) {
    toast(err.message, true);
  }
};

window.handleSaveProperty = async (ev) => {
  ev.preventDefault();
  const payload = {
    title: document.getElementById('prop-title').value,
    address: document.getElementById('prop-address').value,
    monthlyRent: Number(document.getElementById('prop-rent').value),
    depositMonths: Number(document.getElementById('prop-dep').value),
    status: document.getElementById('prop-status').value
  };
  try {
    if (state.modal === 'edit-property' && state.editingProperty) {
      await api(`/api/properties/${state.editingProperty.id}`, {
        method: 'PUT',
        body: JSON.stringify(payload)
      });
      toast('Maklumat hartanah dikemas kini.');
    } else {
      await api('/api/properties', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      toast('Hartanah baharu ditambah.');
    }
    state.modal = null;
    state.editingProperty = null;
    await loadSessionData();
  } catch (err) {
    toast(err.message, true);
  }
};

window.handleCreateContract = async (ev) => {
  ev.preventDefault();
  try {
    const res = await api('/api/contracts', {
      method: 'POST',
      body: JSON.stringify({
        propertyId: document.getElementById('ctr-prop').value,
        agentEmail: document.getElementById('ctr-agent').value,
        title: document.getElementById('ctr-title').value,
        tenantEmail: document.getElementById('ctr-tenant').value,
        autoGenerate: true,
        tenantProfile: {
          fullName: document.getElementById('ten-name').value,
          icNumber: document.getElementById('ten-ic').value,
          email: document.getElementById('ctr-tenant').value,
          phone: document.getElementById('ten-phone').value,
          originAddress: document.getElementById('ten-addr').value,
          employer: document.getElementById('ten-emp').value,
          emergencyContact: document.getElementById('ten-emerg').value
        },
        rentalTerms: {
          startDate: document.getElementById('term-start').value,
          durationMonths: Number(document.getElementById('term-dur').value),
          monthlyRent: Number(document.getElementById('term-rent').value),
          securityDepositMonths: Number(document.getElementById('term-sec').value),
          utilityDepositMonths: Number(document.getElementById('term-util').value),
          landlordIc: document.getElementById('term-lic').value,
          bankInfo: document.getElementById('term-bank').value,
          extraClauses: document.getElementById('term-extra').value
        }
      })
    });
    state.modal = null;
    toast('Surat perjanjian rasmi dijana & dienkripsi (AES-256-GCM).');
    await loadSessionData();
    await openContract(res.id);
  } catch (err) {
    toast(err.message, true);
  }
};

window.handleUploadStamped = async (ev) => {
  ev.preventDefault();
  if (!state.selectedContract) return;
  const file = document.getElementById('stamped-file')?.files?.[0];
  if (!file) return toast('Sila pilih fail dokumen mati setem.', true);
  const fileData = await new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ''));
    r.readAsDataURL(file);
  });
  try {
    const res = await api(`/api/contracts/${state.selectedContract.id}/stamped`, {
      method: 'POST',
      body: JSON.stringify({
        fileName: file.name,
        fileData,
        adjudicationNo: document.getElementById('stamped-adj').value
      })
    });
    toast(res.message);
    await loadSessionData();
    await openContract(state.selectedContract.id);
    state.contractTab = 'stamped';
    render();
  } catch (err) {
    toast(err.message, true);
  }
};

window.handleSubmitPayment = async (ev) => {
  ev.preventDefault();
  const fileInput = document.getElementById('pay-receipt');
  const file = fileInput?.files?.[0];
  let receiptName = null;
  let receiptData = null;

  if (file) {
    receiptName = file.name;
    receiptData = await new Promise((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result || ''));
      r.readAsDataURL(file);
    });
  }

  try {
    const res = await api('/api/payments', {
      method: 'POST',
      body: JSON.stringify({
        contractId: document.getElementById('pay-contract').value,
        monthLabel: document.getElementById('pay-month').value,
        amountMyr: Number(document.getElementById('pay-amount').value),
        paymentMethod: document.getElementById('pay-method').value,
        paidDate: document.getElementById('pay-date').value,
        referenceNo: document.getElementById('pay-ref').value,
        notes: document.getElementById('pay-notes').value,
        receiptName,
        receiptData
      })
    });
    toast(res.message);
    await loadSessionData();
  } catch (err) {
    toast(err.message, true);
  }
};

loadSessionData();
