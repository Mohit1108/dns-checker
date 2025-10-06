import { Router } from 'express';
import { isValidDomain } from '../utils/validation.js';
import { getDnsRecords, compareDnsRecords } from '../services/dnsService.js';
import { generateInsights, generateComparisonInsights } from '../services/aiService.js';

const router = Router();

// GET /api/check-dns?domain=example.com
router.get('/check-dns', async (req, res) => {
  const domain = String(req.query.domain || '').trim().toLowerCase();

  if (!isValidDomain(domain)) {
    return res.status(400).json({ error: 'Invalid domain name' });
  }

  try {
    const { records, errors, meta } = await getDnsRecords(domain);
    const ai = await generateInsights({ domain, records, meta });

    return res.json({ domain, records, meta, errors, ai, lookedUpAt: new Date().toISOString() });
  } catch (e) {
    return res.status(502).json({ error: e.message || 'DNS lookup failed' });
  }
});

// POST /api/compare-dns { domainA, domainB }
router.post('/compare-dns', async (req, res) => {
  const domainA = String(req.body?.domainA || '').trim().toLowerCase();
  const domainB = String(req.body?.domainB || '').trim().toLowerCase();

  if (!isValidDomain(domainA) || !isValidDomain(domainB)) {
    return res.status(400).json({ error: 'Both domainA and domainB must be valid domain names' });
  }

  try {
    const [resultA, resultB] = await Promise.all([getDnsRecords(domainA), getDnsRecords(domainB)]);
    const comparison = compareDnsRecords({ a: { domain: domainA, ...resultA }, b: { domain: domainB, ...resultB } });
    const ai = await generateComparisonInsights({ a: { domain: domainA, ...resultA }, b: { domain: domainB, ...resultB }, comparison });

    return res.json({
      domainA,
      domainB,
      a: resultA,
      b: resultB,
      comparison: { ...comparison, ai },
      comparedAt: new Date().toISOString(),
    });
  } catch (e) {
    return res.status(502).json({ error: e.message || 'DNS compare failed' });
  }
});

export default router;
