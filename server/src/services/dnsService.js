import dns from 'node:dns/promises';

const DEFAULT_TIMEOUT_MS = Number(process.env.DNS_TIMEOUT_MS || 6000);

function withTimeout(promise, ms, onTimeoutMessage) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(onTimeoutMessage || 'DNS query timed out')), ms)),
  ]);
}

async function safeResolve(fn, label) {
  try {
    return { ok: true, value: await withTimeout(fn(), DEFAULT_TIMEOUT_MS, `${label} lookup timed out`) };
  } catch (err) {
    return { ok: false, error: { code: err?.code || 'ERR', message: err?.message || String(err) } };
  }
}

function normalizeTxt(txtRecords) {
  // Node returns TXT as string[][] where each inner array should be joined
  if (!Array.isArray(txtRecords)) return [];
  return txtRecords.map((parts) => parts.join(''));
}

export async function getDnsRecords(domain) {
  const tasks = {
    A: () => dns.resolve4(domain),
    AAAA: () => dns.resolve6(domain),
    CNAME: () => dns.resolveCname(domain),
    MX: () => dns.resolveMx(domain),
    TXT: () => dns.resolveTxt(domain),
    NS: () => dns.resolveNs(domain),
    SOA: () => dns.resolveSoa(domain),
  };

  const results = await Promise.all(
    Object.entries(tasks).map(async ([type, fn]) => {
      const r = await safeResolve(fn, type);
      return [type, r];
    })
  );

  const records = { A: [], AAAA: [], CNAME: [], MX: [], TXT: [], NS: [], SOA: null };
  const errors = {};

  for (const [type, r] of results) {
    if (r.ok) {
      if (type === 'TXT') records.TXT = normalizeTxt(r.value);
      else if (type === 'SOA') records.SOA = r.value;
      else records[type] = r.value;
    } else {
      errors[type] = r.error;
    }
  }

  // Additional meta for heuristics
  const meta = {
    hasSpf: records.TXT.some((t) => /^v=spf1\b/i.test(t)),
    mxProvider: detectMxProvider(records.MX),
    hasIpv6: Array.isArray(records.AAAA) && records.AAAA.length > 0,
  };

  return { records, errors, meta };
}

export function compareDnsRecords({ a, b }) {
  const diff = {};
  const types = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS']; // Skip SOA diff verbosity

  for (const type of types) {
    const aVals = normalizeForCompare(a.records[type]);
    const bVals = normalizeForCompare(b.records[type]);

    const onlyA = aVals.filter((v) => !bVals.includes(v));
    const onlyB = bVals.filter((v) => !aVals.includes(v));

    if (onlyA.length || onlyB.length) {
      diff[type] = { onlyA, onlyB };
    }
  }

  const summaryParts = [];
  if (diff.MX) summaryParts.push('MX differ');
  if (diff.TXT) summaryParts.push('TXT differ');
  if (diff.A || diff.AAAA) summaryParts.push('IP addressing differs');
  if (diff.NS) summaryParts.push('Nameservers differ');

  return {
    diff,
    summary: summaryParts.length ? summaryParts.join('; ') : 'No significant differences detected',
  };
}

function normalizeForCompare(value) {
  if (!value) return [];
  if (Array.isArray(value)) {
    // MX array of objects => convert to string representation
    if (value.length && typeof value[0] === 'object' && value[0] !== null) {
      return value
        .map((mx) => `${mx.priority}:${(mx.exchange || '').toLowerCase()}`)
        .sort((a, b) => a.localeCompare(b));
    }
    return value.map(String).map((s) => s.toLowerCase()).sort((a, b) => a.localeCompare(b));
  }
  // SOA object not used in diff
  return [String(value).toLowerCase()];
}

function detectMxProvider(mxRecords) {
  if (!Array.isArray(mxRecords) || mxRecords.length === 0) return 'none';
  const hosts = mxRecords.map((m) => (m.exchange || '').toLowerCase());
  if (hosts.some((h) => h.includes('protection.outlook.com') || h.includes('outlook.com'))) {
    return 'microsoft_365';
  }
  if (hosts.some((h) => h.includes('google.com') || h.includes('gmail-smtp-in.l.google.com') || h.includes('l.google.com'))) {
    return 'google_workspace';
  }
  if (hosts.some((h) => h.includes('secureserver.net') || h.includes('mailstore1.secureserver.net'))) {
    return 'godaddy';
  }
  return 'custom';
}
