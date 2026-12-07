/**
 * RentGuard AI Contract Analyzer & Risk Detection Engine
 * Analyzes residential tenancy agreements (Bahasa Melayu & English) to:
 * 1. Extract and summarize key contractual clauses
 * 2. Detect legal, financial, and tenant/landlord protection risks
 * 3. Compute an overall Risk Score (0-100) and Protection Grade (A-F)
 */

const CLAUSE_CATEGORIES = [
  {
    id: 'rent_deposit',
    title: 'Sewa Bulanan & Deposit (Rent & Deposits)',
    patterns: [
      /\b(sewa bulanan|monthly rent|deposit sekuriti|security deposit|deposit utiliti|utility deposit|wang pendahuluan|earnest deposit)\b/i,
      /\bRM\s?[\d,]+/i
    ],
    fallbackSummary: 'Klausa bayaran sewa bulanan dan deposit sekuriti/utiliti tidak dinyatakan dengan jelas.'
  },
  {
    id: 'term_termination',
    title: 'Tempoh Sewaan & Penamatan (Term & Termination)',
    patterns: [
      /\b(tempoh sewaan|tenancy period|tenancy term|penamatan|termination|notis keluar|notice to quit|pembaharuan|renewal)\b/i
    ],
    fallbackSummary: 'Tempoh kontrak dan syarat notis penamatan awal tidak diperincikan.'
  },
  {
    id: 'maintenance_repairs',
    title: 'Pembaikan & Penyelenggaraan (Repairs & Maintenance)',
    patterns: [
      /\b(pembaikan|penyelenggaraan|repair|maintenance|kerosakan|wear and tear|struktur|bumbung|paip|aircond|pendingin hawa)\b/i
    ],
    fallbackSummary: 'Pembahagian tanggungjawab pembaikan struktur vs kerosakan kecil tidak dinyatakan.'
  },
  {
    id: 'access_privacy',
    title: 'Hak Akses & Privasi Penyewa (Access & Privacy)',
    patterns: [
      /\b(akses|masuk ke premis|pemeriksaan|inspection|enter the premises|privasi|privacy|notis awal|prior notice)\b/i
    ],
    fallbackSummary: 'Tiada klausa perlindungan privasi atau notis awal sebelum tuan rumah memasuki premis.'
  },
  {
    id: 'utilities_bills',
    title: 'Utiliti & Bil Berkala (Utilities & Bills)',
    patterns: [
      /\b(utiliti|elektrik|air|tnb|syabas|indah water|iwk|internet|bil|utilities)\b/i
    ],
    fallbackSummary: 'Tanggungjawab pembayaran bil utiliti (TNB, air, IWK) perlu dijelaskan.'
  },
  {
    id: 'stamping_legal',
    title: 'Duti Setem & Undang-Undang (Stamping & Legal)',
    patterns: [
      /\b(duti setem|stamp duty|lhdn|undang-undang malaysia|malaysian law|timbang tara|arbitration|mahkamah|court)\b/i
    ],
    fallbackSummary: 'Tiada rujukan kepada duti setem LHDN atau bidang kuasa undang-undang.'
  }
];

const RISK_RULES = [
  {
    id: 'SELF_HELP_EVICTION',
    severity: 'high',
    points: 28,
    category: 'Hak Penyewa & Pengusiran',
    title: 'Pengusiran Tanpa Perintah Mahkamah / Pemotongan Utiliti',
    regex: /\b(halau serta-merta|usir tanpa notis|tanpa perintah mahkamah|potong (bekalan )?(air|elektrik)|tukar kunci tanpa|immediate eviction|evict without notice|without court order|cut off (water|electricity)|lockout)\b/i,
    explanation: 'Di bawah Akta Relief Spesifik 1950 (Seksyen 7(2)) di Malaysia, tuan rumah tidak boleh mengusir penyewa atau memotong utiliti/menukar kunci secara paksa tanpa perintah mahkamah.',
    recommendation: 'Gantikan dengan prosedur notis bertulis (14–30 hari) dan penyelesaian undang-undang yang sah.'
  },
  {
    id: 'UNLIMITED_ENTRY',
    severity: 'high',
    points: 20,
    category: 'Privasi Penyewa',
    title: 'Hak Masuk Premis Tanpa Notis Awal',
    regex: /\b(masuk (ke premis )?bila-bila masa tanpa notis|tanpa notis awal|enter (the premises )?at any time without notice|without prior notice)\b/i,
    explanation: 'Klausa ini melanggar hak kenikmatan aman (quiet enjoyment) penyewa dan mendedahkan kedua-dua pihak kepada pertikaian privasi.',
    recommendation: 'Tetapkan notis bertulis sekurang-kurangnya 24 hingga 48 jam sebelum pemeriksaan, kecuali kecemasan.'
  },
  {
    id: 'STRUCTURAL_REPAIR_TENANT',
    severity: 'high',
    points: 22,
    category: 'Liabiliti Pembaikan',
    title: 'Beban Pembaikan Struktur Diletakkan Pada Penyewa',
    regex: /\b(penyewa (bertanggungjawab|menanggung) (semua |segala )?(pembaikan )?(struktur|bumbung|paip utama|dinding|pendawaian)|tenant (shall be |is )?liable for (all )?structural repairs|roof|main plumbing)\b/i,
    explanation: 'Pembaikan struktur utama (bumbung bocor, paip utama, pendawaian tersembunyi) secara standard adalah tanggungjawab pemilik hartanah, bukan penyewa.',
    recommendation: 'Hadkan tanggungjawab penyewa kepada kerosakan kecil atau kecuaian penyewa, manakala struktur kekal di bawah pemilik.'
  },
  {
    id: 'UNFAIR_FORFEITURE',
    severity: 'high',
    points: 18,
    category: 'Perlindungan Deposit',
    title: 'Pelucuthakan Deposit Penuh Secara Automatik',
    regex: /\b(deposit (akan )?(hangus|dirampas|dilucuthakkan) sepenuhnya|forfeit (the )?(entire|full) deposit|non-refundable deposit)\b/i,
    explanation: 'Pemotongan keseluruhan deposit tanpa pengiraan kerugian sebenar atau bukti kerosakan boleh dipertikaikan sebagai penalti tidak munasabah.',
    recommendation: 'Nyatakan pemotongan deposit hanya berdasarkan bil tertunggak dan kos pembaikan sebenar berserta resit.'
  },
  {
    id: 'EXCESSIVE_DEPOSIT',
    severity: 'high',
    points: 18,
    category: 'Beban Kewangan',
    title: 'Deposit Sekuriti Melebihi Kadar Standard (> 2.5 Bulan)',
    regex: /\b([3-9]|1[0-2])\s*(bulan|months?)\s*(deposit|cagaran)\b/i,
    explanation: 'Amalan standard di Malaysia ialah 2 bulan deposit sekuriti + 0.5 bulan deposit utiliti. Deposit 3 bulan ke atas membebankan penyewa dan berisiko tinggi.',
    recommendation: 'Selaraskan deposit sekuriti kepada kadar standard pasaran (2 bulan sewa + 0.5 bulan utiliti).'
  },
  {
    id: 'EXCESSIVE_LATE_FEE',
    severity: 'medium',
    points: 12,
    category: 'Penalti Lewat Bayar',
    title: 'Denda Lewat Bayar Melampau',
    regex: /\b(denda lewat|late (payment )?(fee|penalty|interest)).{0,40}\b(RM\s?([1-9]\d{2,})|[1-9]\d%\s*(sehari|per day|sebulan|per month))\b/i,
    explanation: 'Kadar penalti harian yang terlalu tinggi atau melebihi 8–10% setahun boleh dianggap tidak munasabah.',
    recommendation: 'Tetapkan tempoh tangguh 5–7 hari dengan caj lewat yang munasabah (cth. RM10/hari atau 2% sebulan).'
  },
  {
    id: 'UNILATERAL_RENT_HIKE',
    severity: 'medium',
    points: 12,
    category: 'Kestabilan Sewa',
    title: 'Kenaikan Sewa Sepihak Dalam Tempoh Kontrak',
    regex: /\b(menaikkan sewa pada bila-bila masa|increase (the )?rent at any time|unilateral rent increase)\b/i,
    explanation: 'Kadar sewa patut kekal tetap sepanjang tempoh kontrak semasa dan hanya disemak semasa pembaharuan.',
    recommendation: 'Kunci kadar sewa sepanjang tempoh perjanjian dan nyatakan semakan hanya pada fasa pembaharuan dengan notis 60 hari.'
  },
  {
    id: 'SHORT_TERMINATION_NOTICE',
    severity: 'medium',
    points: 10,
    category: 'Notis Penamatan',
    title: 'Tempoh Notis Penamatan Terlalu Singkat (< 14 Hari)',
    regex: /\b(notis\s*([1-7]|24\s*jam)\s*(hari)?\s*(untuk\s*)?(keluar|penamatan)|([1-7]|24\s*hour)s?\s*notice\s*to\s*(vacate|terminate))\b/i,
    explanation: 'Notis kurang daripada 30 hari menyukarkan penyewa mencari kediaman baharu atau tuan rumah mencari penyewa gantian.',
    recommendation: 'Gunakan tempoh notis standard sekurang-kurangnya 30 hingga 60 hari secara bertulis.'
  }
];

function splitIntoSentences(text) {
  return text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function summarizeLine(line, maxLen = 180) {
  const clean = line.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return clean.slice(0, maxLen - 3) + '...';
}

function analyzeContract(text, options = {}) {
  const rawText = String(text || '').trim();
  const lines = splitIntoSentences(rawText);

  // 1. Extract & summarize clauses
  const clauses = CLAUSE_CATEGORIES.map((cat) => {
    const matchedLines = lines.filter((line) =>
      cat.patterns.some((re) => re.test(line))
    );
    const found = matchedLines.length > 0;
    return {
      id: cat.id,
      title: cat.title,
      present: found,
      excerpt: found ? summarizeLine(matchedLines[0], 200) : null,
      summary: found
        ? matchedLines.slice(0, 2).map((l) => summarizeLine(l, 160)).join(' ')
        : cat.fallbackSummary
    };
  });

  // 2. Detect risk patterns
  const risks = [];
  for (const rule of RISK_RULES) {
    const matchedLine = lines.find((line) => rule.regex.test(line));
    if (matchedLine) {
      risks.push({
        id: rule.id,
        severity: rule.severity,
        points: rule.points,
        category: rule.category,
        title: rule.title,
        excerpt: summarizeLine(matchedLine, 220),
        explanation: rule.explanation,
        recommendation: rule.recommendation
      });
    }
  }

  // 3. Check for missing essential protective clauses
  const missingClauses = clauses.filter((c) => !c.present);
  if (missingClauses.length >= 3) {
    risks.push({
      id: 'INCOMPLETE_AGREEMENT',
      severity: 'medium',
      points: 12,
      category: 'Kelengkapan Dokumen',
      title: `${missingClauses.length} Klausa Asas Perlindungan Tidak Ditemui`,
      excerpt: `Tiada liputan: ${missingClauses.map((m) => m.title.split(' (')[0]).join(', ')}`,
      explanation: 'Perjanjian sewaan yang tidak lengkap mendedahkan tuan rumah dan penyewa kepada kekaburan undang-undang apabila berlaku pertikaian.',
      recommendation: 'Pastikan klausa duti setem, hak akses, penyelenggaraan, dan senarai inventori dimasukkan sebelum ditandatangani.'
    });
  }

  const hasFairWearAndTear = /\b(fair wear and tear|susut nilai biasa|haus dan lusuh biasa)\b/i.test(rawText);
  if (!hasFairWearAndTear && rawText.length > 100) {
    risks.push({
      id: 'NO_WEAR_AND_TEAR',
      severity: 'low',
      points: 6,
      category: 'Perlindungan Deposit',
      title: 'Tiada Pengecualian "Haus & Lusuh Biasa" (Fair Wear & Tear)',
      excerpt: 'Klausa pengecualian susut nilai biasa tidak dikesan dalam dokumen.',
      explanation: 'Tanpa klausa ini, penyewa berisiko dikenakan pemotongan deposit untuk kesan penggunaan normal seperti cat pudar.',
      recommendation: 'Tambah pengecualian "fair wear and tear" dalam klausa pemulangan deposit.'
    });
  }

  // 4. Calculate Risk Score (0 = safest, 100 = highest risk)
  const rawPoints = risks.reduce((sum, r) => sum + r.points, 0);
  const riskScore = Math.min(100, rawPoints);

  let riskLevel = 'low';
  let protectionGrade = 'A';
  if (riskScore >= 56) {
    riskLevel = 'high';
    protectionGrade = riskScore >= 75 ? 'F' : 'D';
  } else if (riskScore >= 26) {
    riskLevel = 'medium';
    protectionGrade = riskScore >= 40 ? 'C' : 'B';
  } else if (riskScore >= 12) {
    protectionGrade = 'B';
  }

  const highCount = risks.filter((r) => r.severity === 'high').length;
  const medCount = risks.filter((r) => r.severity === 'medium').length;
  const lowCount = risks.filter((r) => r.severity === 'low').length;

  let executiveSummary = '';
  if (riskLevel === 'low') {
    executiveSummary = `Analisis AI mendapati kontrak ini seimbang dan selamat (Gred Perlindungan ${protectionGrade}, Skor Risiko ${riskScore}/100). Sebanyak ${clauses.filter((c) => c.present).length}/${clauses.length} klausa teras dikesan dengan ${risks.length} pemerhatian minor.`;
  } else if (riskLevel === 'medium') {
    executiveSummary = `Analisis AI mengesan tahap risiko SEDERHANA (Gred ${protectionGrade}, Skor Risiko ${riskScore}/100). Terdapat ${medCount} isu sederhana dan ${highCount} isu kritikal yang disyorkan untuk disemak sebelum menandatangani.`;
  } else {
    executiveSummary = `AMARAN RISIKO TINGGI (Gred ${protectionGrade}, Skor Risiko ${riskScore}/100). AI mengesan ${highCount} klausa berisiko tinggi yang berpotensi melanggar perlindungan penyewa atau hak undang-undang. Sila pinda klausa yang ditandakan sebelum tandatangan digital.`;
  }

  const recommendations = risks.map((r) => ({
    severity: r.severity,
    title: r.title,
    action: r.recommendation
  }));

  return {
    riskScore,
    riskLevel,
    protectionGrade,
    counts: { high: highCount, medium: medCount, low: lowCount },
    executiveSummary,
    clauses,
    risks,
    recommendations,
    analyzedAt: new Date().toISOString(),
    engine: 'RentGuard-LegalAI-v2.1 (MY Tenancy Compliance)'
  };
}

module.exports = {
  analyzeContract
};
