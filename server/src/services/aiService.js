const AI_TIMEOUT_MS = Number(process.env.AI_TIMEOUT_MS || 6000);

export async function generateInsights({ domain, records, meta }) {
  const heuristic = heuristicInsights({ domain, records, meta });

  // Optionally enhance with OpenAI if configured
  if (process.env.OPENAI_API_KEY && (process.env.AI_PROVIDER || 'heuristic') === 'openai') {
    try {
      const ai = await withTimeout(
        callOpenAI({ domain, records, meta, heuristic }),
        AI_TIMEOUT_MS,
        'AI insights timed out'
      );
      return ai;
    } catch (err) {
      return heuristic; // fallback to heuristic on any failure
    }
  }

  return heuristic;
}

export async function generateComparisonInsights({ a, b, comparison }) {
  const heuristic = heuristicComparisonInsights({ a, b, comparison });
  if (process.env.OPENAI_API_KEY && (process.env.AI_PROVIDER || 'heuristic') === 'openai') {
    try {
      const ai = await withTimeout(
        callOpenAIComparison({ a, b, comparison, heuristic }),
        AI_TIMEOUT_MS,
        'AI comparison timed out'
      );
      return ai;
    } catch (err) {
      return heuristic;
    }
  }
  return heuristic;
}

function heuristicInsights({ domain, records, meta }) {
  const bullets = [];

  if (!records.MX || records.MX.length === 0) {
    bullets.push('No MX records — the domain cannot receive emails.');
  } else {
    if (meta.mxProvider === 'microsoft_365') {
      bullets.push('MX appears configured for Microsoft 365.');
    } else if (meta.mxProvider === 'google_workspace') {
      bullets.push('MX appears configured for Google Workspace.');
    } else if (meta.mxProvider === 'godaddy') {
      bullets.push('MX appears configured for GoDaddy email.');
    } else {
      bullets.push('Custom MX configuration detected.');
    }
  }

  if (!meta.hasSpf) {
    bullets.push('SPF record missing — emails may go to spam.');
  }

  bullets.push('Consider adding DKIM to secure outgoing emails.');

  if (records.TXT.some((t) => /dmarc/i.test(t))) {
    bullets.push('TXT mentions DMARC. Ensure a proper policy at the _dmarc subdomain.');
  } else {
    bullets.push('Consider adding a DMARC record at _dmarc.');
  }

  if (records.A && records.A.length > 0 && !meta.hasIpv6) {
    bullets.push('No IPv6 (AAAA) record — consider enabling IPv6 for broader reach.');
  }

  if (records.NS && records.NS.length > 0 && records.NS.length < 2) {
    bullets.push('Only one NS record — add redundancy with multiple nameservers.');
  }

  if (records.SOA && typeof records.SOA === 'object') {
    const { refresh, retry, expire, minttl } = records.SOA;
    if (minttl && minttl < 60) {
      bullets.push('SOA minimum TTL is very low (<60s) — consider increasing.');
    }
    if (refresh && refresh < 600) {
      bullets.push('SOA refresh is quite low — verify zone transfer strategy.');
    }
    if (expire && expire > 1209600) {
      bullets.push('SOA expire is high — ensure this matches your operational needs.');
    }
  }

  const summary = bullets[0] || 'DNS configuration analyzed.';
  return { summary, bullets };
}

function heuristicComparisonInsights({ a, b, comparison }) {
  const bullets = [];

  if (comparison.diff?.MX) bullets.push('MX records differ between domains.');
  if (comparison.diff?.TXT) bullets.push('TXT records differ (check SPF/verification).');
  if (comparison.diff?.A || comparison.diff?.AAAA) bullets.push('IP addressing differs (A/AAAA).');
  if (comparison.diff?.NS) bullets.push('Nameservers differ.');

  if (a.meta.hasSpf && !b.meta.hasSpf) {
    bullets.push(`${a.domain} has SPF while ${b.domain} does not.`);
  } else if (!a.meta.hasSpf && b.meta.hasSpf) {
    bullets.push(`${b.domain} has SPF while ${a.domain} does not.`);
  }

  if (a.meta.hasIpv6 && !b.meta.hasIpv6) {
    bullets.push(`${a.domain} supports IPv6; ${b.domain} does not.`);
  } else if (!a.meta.hasIpv6 && b.meta.hasIpv6) {
    bullets.push(`${b.domain} supports IPv6; ${a.domain} does not.`);
  }

  if (a.meta.mxProvider !== b.meta.mxProvider) {
    bullets.push(`MX providers differ (${a.meta.mxProvider} vs ${b.meta.mxProvider}).`);
  }

  const summary = bullets[0] || 'Compared DNS configurations.';
  return { summary, bullets };
}

async function callOpenAI({ domain, records, meta, heuristic }) {
  const apiKey = process.env.OPENAI_API_KEY;
  const body = {
    model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
    messages: [
      {
        role: 'system',
        content: 'You are a helpful DNS expert. Provide concise, actionable insights.'
      },
      {
        role: 'user',
        content: `Analyze DNS for ${domain}. Records: ${JSON.stringify(records)}. Meta: ${JSON.stringify(meta)}. Provide 4-6 bullet insights and a one-sentence summary.`
      }
    ],
    temperature: 0.2
  };

  const resp = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
  });

  if (!resp.ok) throw new Error(`OpenAI error: ${resp.status}`);
  const data = await resp.json();
  const text = data.choices?.[0]?.message?.content || '';
  return postProcessOpenAI(text, heuristic);
}

async function callOpenAIComparison({ a, b, comparison, heuristic }) {
  const apiKey = process.env.OPENAI_API_KEY;
  const body = {
    model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
    messages: [
      {
        role: 'system',
        content: 'You are a helpful DNS expert. Provide concise, actionable insights.'
      },
      {
        role: 'user',
        content: `Compare DNS for ${a.domain} vs ${b.domain}. A: ${JSON.stringify(a.records)} B: ${JSON.stringify(b.records)} Diff: ${JSON.stringify(comparison.diff)}. Provide 4-6 bullets and a one-sentence summary.`
      }
    ],
    temperature: 0.2
  };

  const resp = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
  });

  if (!resp.ok) throw new Error(`OpenAI error: ${resp.status}`);
  const data = await resp.json();
  const text = data.choices?.[0]?.message?.content || '';
  return postProcessOpenAI(text, heuristic);
}

function postProcessOpenAI(text, fallback) {
  const bullets = [];
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  for (const l of lines) {
    const cleaned = l.replace(/^[-*\d.\s]+/, '').trim();
    if (cleaned) bullets.push(cleaned);
  }
  const summary = bullets[0] || fallback.summary || 'DNS configuration analyzed.';
  return { summary, bullets };
}

function withTimeout(promise, ms, timeoutMessage) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(timeoutMessage || 'Timeout')), ms)),
  ]);
}
