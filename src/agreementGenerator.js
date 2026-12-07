/**
 * Penjana Surat Perjanjian Sewaan Kediaman Lengkap (Sedia Dicetak & Dimati Setem LHDN)
 */

function formatDateMY(isoOrStr) {
  if (!isoOrStr) return '....................';
  const d = new Date(isoOrStr);
  if (Number.isNaN(d.getTime())) return String(isoOrStr);
  return d.toLocaleDateString('ms-MY', { day: '2-digit', month: 'long', year: 'numeric' });
}

function generateFormalAgreement({
  property,
  landlord,
  agent = null,
  tenant = {},
  terms = {}
}) {
  const startDate = terms.startDate || new Date().toISOString().slice(0, 10);
  const durationMonths = Number(terms.durationMonths) || 12;
  const endObj = new Date(startDate);
  endObj.setMonth(endObj.getMonth() + durationMonths);
  const endDate = endObj.toISOString().slice(0, 10);

  const monthlyRent = Number(terms.monthlyRent ?? property.monthly_rent) || 2000;
  const secDepositMonths = Number(terms.securityDepositMonths ?? 2);
  const utilDepositMonths = Number(terms.utilityDepositMonths ?? 0.5);
  const secDepositAmt = (monthlyRent * secDepositMonths).toFixed(2);
  const utilDepositAmt = (monthlyRent * utilDepositMonths).toFixed(2);
  const advanceRentAmt = monthlyRent.toFixed(2);
  const totalMoveIn = (Number(secDepositAmt) + Number(utilDepositAmt) + Number(advanceRentAmt)).toFixed(2);

  const landlordIc = terms.landlordIc || '800101-14-5521';
  const bankInfo = terms.bankInfo || 'Maybank Islamic — 5640 1234 8890 (a/n Tuan Rumah)';
  const paymentDueDay = Number(terms.paymentDueDay) || 5;
  const extraClauses = (terms.extraClauses || '').trim();

  const tenantName = tenant.fullName || '........................................';
  const tenantIc = tenant.icNumber || '....................';
  const tenantPhone = tenant.phone || '....................';
  const tenantEmail = tenant.email || '....................';
  const tenantAddress = tenant.originAddress || '........................................';
  const tenantEmployer = tenant.employer || '........................................';
  const emergencyContact = tenant.emergencyContact || '........................................';

  return `================================================================================
              PERJANJIAN SEWAAN KEDIAMAN (RESIDENTIAL TENANCY AGREEMENT)
                     [DOKUMEN RASMI — SEDIA UNTUK DIMATI SETEM LHDN]
================================================================================

PERJANJIAN INI dibuat pada ${formatDateMY(startDate)}

ANTARA:
(1) TUAN RUMAH (LANDLORD):
    Nama Penuh       : ${landlord.name}
    No. Kad Pengenalan: ${landlordIc}
    Emel             : ${landlord.email}
    (Selepas ini disebut "Tuan Rumah")

DENGAN:
(2) PENYEWA (TENANT):
    Nama Penuh       : ${tenantName}
    No. K/P / Pasport: ${tenantIc}
    No. Telefon      : ${tenantPhone}
    Emel             : ${tenantEmail}
    Alamat Asal      : ${tenantAddress}
    Pekerjaan/Majikan: ${tenantEmployer}
    Waris Kecemasan  : ${emergencyContact}
    (Selepas ini disebut "Penyewa")
${agent ? `
MELALUI AGEN HARTANAH BERDAFTAR:
    Nama Agen        : ${agent.name}
    Emel / Rujukan   : ${agent.email} (${terms.agentRen || 'REN 48210'})
` : ''}
--------------------------------------------------------------------------------
JADUAL PERTAMA (BUTIRAN PREMIS & KEWANGAN)
--------------------------------------------------------------------------------
1. Premis Disewa       : ${property.title}
   Alamat Premis       : ${property.address}
2. Tempoh Sewaan       : ${durationMonths} Bulan (${formatDateMY(startDate)} hingga ${formatDateMY(endDate)})
3. Sewa Bulanan        : RM ${monthlyRent.toFixed(2)} (dibayar selewat-lewatnya ${paymentDueDay} haribulan setiap bulan)
4. Akaun Pembayaran    : ${bankInfo}
5. Deposit Sekuriti    : RM ${secDepositAmt} (${secDepositMonths} bulan sewa)
6. Deposit Utiliti     : RM ${utilDepositAmt} (${utilDepositMonths} bulan sewa)
7. Sewa Bulan Pertama  : RM ${advanceRentAmt}
   JUMLAH PERLU DIBAYAR SEBELUM MASUK: RM ${totalMoveIn}

--------------------------------------------------------------------------------
FASAL-FASAL PERJANJIAN
--------------------------------------------------------------------------------
FASAL 1 — BAYARAN SEWA & REKOD PEMBAYARAN BULANAN
1.1 Penyewa hendaklah membayar sewa bulanan sebanyak RM ${monthlyRent.toFixed(2)} secara tepat pada masa sebelum atau pada ${paymentDueDay} haribulan setiap bulan ke akaun bank Tuan Rumah yang dinyatakan di atas.
1.2 Setiap pembayaran bulanan hendaklah direkodkan beserta bukti resit transaksi di dalam sistem RentGuard untuk pengesahan Tuan Rumah/Agen.

FASAL 2 — DEPOSIT SEKURITI & DEPOSIT UTILITI
2.1 Deposit sekuriti (RM ${secDepositAmt}) dan deposit utiliti (RM ${utilDepositAmt}) tidak boleh digunakan oleh Penyewa sebagai bayaran sewa bulanan terakhir tanpa persetujuan bertulis Tuan Rumah.
2.2 Deposit hendaklah dipulangkan kepada Penyewa dalam tempoh empat belas (14) hari bekerja selepas penyerahan kunci pada akhir tempoh sewaan, setelah ditolak bil utiliti tertunggak dan kos pembaikan kerosakan sebenar akibat kecuaian Penyewa, tertakluk kepada pengecualian susut nilai biasa (fair wear and tear).

FASAL 3 — UTILITI & BIL BERKALA
3.1 Penyewa bertanggungjawab membayar kesemua bil elektrik (TNB), air, pembetungan (IWK), dan internet sepanjang tempoh sewaan. Cukai pintu dan cukai tanah ditanggung oleh Tuan Rumah.

FASAL 4 — PEMBAIKAN & PENYELENGGARAAN
4.1 Tuan Rumah bertanggungjawab ke atas pembaikan struktur utama bangunan, bumbung bocor, pendawaian elektrik tersembunyi, dan paip utama.
4.2 Penyewa bertanggungjawab menjaga kebersihan premis serta menanggung penyelenggaraan kecil seperti penggantian mentol lampu, bateri, dan servis penyaman udara berkala.

FASAL 5 — HAK AKSES & PRIVASI PENYEWA
5.1 Tuan Rumah atau Agen berhak memasuki premis untuk pemeriksaan atau tujuan jualan/sewaan semula dengan memberi notis bertulis awal sekurang-kurangnya 48 jam kepada Penyewa, kecuali dalam kes kecemasan seperti kebocoran paip atau kebakaran.

FASAL 6 — LARANGAN PENYEWAAN SEMULA & AKTIVITI HARAM
6.1 Penyewa tidak dibenarkan menyewakan semula (sublet) mana-mana bahagian premis tanpa kebenaran bertulis Tuan Rumah, dan dilarang menjalankan sebarang aktiviti menyalahi undang-undang Malaysia.

FASAL 7 — PENAMATAN AWAL & PENYELESAIAN PERTIKAIAN
7.1 Mana-mana pihak boleh menamatkan perjanjian selepas tamat tempoh minimum dengan memberi notis bertulis sekurang-kurangnya enam puluh (60) hari terlebih dahulu.
7.2 Sebarang pengusiran atau tindakan pemilikan semula hendaklah mematuhi undang-undang Malaysia termasuk Akta Relief Spesifik 1950 melalui perintah mahkamah yang sah, dan bekalan utiliti tidak boleh dipotong secara paksa.

FASAL 8 — DUTI SETEM LHDN & UNDANG-UNDANG
8.1 Perjanjian ini hendaklah dimatikan setem di Lembaga Hasil Dalam Negeri (LHDN) mengikut Akta Setem 1949 dan kos duti setem ditanggung mengikut persetujuan pihak-pihak.
8.2 Perjanjian ini ditadbir dan ditafsirkan mengikut undang-undang Malaysia.
${extraClauses ? `
FASAL TAMBAHAN YANG DIPERSETUJUI:
${extraClauses}
` : ''}
--------------------------------------------------------------------------------
RUANGAN TANDATANGAN & COP RASMI (UNTUK KEGUNAAN MATI SETEM LHDN)
--------------------------------------------------------------------------------

Ditandatangani oleh TUAN RUMAH:              Ditandatangani oleh PENYEWA:

.....................................         .....................................
Nama: ${landlord.name.padEnd(32, ' ')} Nama: ${tenantName}
No. K/P: ${landlordIc.padEnd(29, ' ')} No. K/P: ${tenantIc}
Tarikh: ${formatDateMY(startDate).padEnd(30, ' ')} Tarikh: ${formatDateMY(startDate)}

${agent ? `Disaksikan oleh AGEN HARTANAH BERDAFTAR:
.....................................
Nama: ${agent.name} (${terms.agentRen || 'REN 48210'})
Tarikh: ${formatDateMY(startDate)}
` : `Disaksikan oleh SAKSI:
.....................................
Nama & No. K/P Saksi:`}

[ KOTAK KHAS SETEM HASIL / RESIT DUTI SETEM LHDN ]
+-------------------------------------------------------+
|  Tampal Setem Hasil / Sijil Setem LHDN (STAMPS)       |
|  No. Adjudikasi: _______________________________      |
|  Tarikh Mati Setem: ____________________________      |
+-------------------------------------------------------+
`;
}

module.exports = {
  generateFormalAgreement
};
