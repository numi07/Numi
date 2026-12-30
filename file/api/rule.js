// আইন খোঁজ — Vercel ব্যাকএন্ড। Cloudflare-এর লিংক ও গোপন তথ্য শুধু Environment Variables-এ থাকে।
//   RULE_WORKER_URL      Cloudflare Worker-এর লিংক
//   RULE_WORKER_KEY      Worker-এর API_KEY-এর হুবহু একই মান
//   RULE_ADMIN_PASSWORD  অ্যাডমিন পাসওয়ার্ড
const PUBLIC = { GET: ['list', 'chunk'], POST: ['translate'] };
const ADMIN = ['login', 'put', 'commit', 'delete'];

const sha = async (s) => Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))).toString('hex');

async function rawBody(req) {
  let b;
  try { b = req.body; } catch { b = undefined; }
  if (typeof b === 'string' || Buffer.isBuffer(b)) return b;
  if (b && typeof b === 'object') return JSON.stringify(b);
  const parts = [];
  for await (const p of req) parts.push(p);
  return Buffer.concat(parts);
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const q = new URL(req.url, 'http://x').searchParams;
  const action = q.get('action');
  const isAdmin = req.method === 'POST' && ADMIN.includes(action);
  if (!isAdmin && !PUBLIC[req.method]?.includes(action)) return res.status(404).json({ error: 'not found' });

  // সেটআপে ভুল থাকলে সাইটেই কারণটি দেখানো হয়
  const fail = (error, status = 500) => (action === 'list' ? res.status(200).json({ docs: [], setup: error }) : res.status(status).json({ error }));

  const { RULE_WORKER_URL: url, RULE_WORKER_KEY: key, RULE_ADMIN_PASSWORD: pass } = process.env;
  const missing = ['RULE_WORKER_URL', 'RULE_WORKER_KEY', 'RULE_ADMIN_PASSWORD'].filter((n) => !process.env[n]);
  if (missing.length) return fail('Vercel-এ Environment Variable নেই: ' + missing.join(', '));

  const headers = { 'x-key': key, 'content-type': req.headers['content-type'] || 'text/plain' };
  if (isAdmin) {
    let given = '';
    try { given = decodeURIComponent(req.headers['x-admin-pass'] || ''); } catch {}
    const ok = !!given && (await sha(given)) === (await sha(pass));
    headers['x-admin-ok'] = ok ? '1' : '0';
    headers['x-client-ip'] = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  }

  try {
    const target = new URL(url.trim());
    target.pathname = '/api/rule';
    for (const k of ['action', 'key', 'n']) if (q.get(k) !== null) target.searchParams.set(k, q.get(k));
    const r = await fetch(target, { method: req.method, headers, body: req.method === 'POST' ? await rawBody(req) : undefined });
    if (r.status === 403) return fail('RULE_WORKER_KEY এবং Worker-এর API_KEY মিলছে না');
    const type = r.headers.get('content-type') || '';
    if (action === 'list' && !type.includes('json')) return fail('RULE_WORKER_URL-এ সঠিক Worker নেই');
    res.setHeader('Content-Type', type || 'text/plain');
    if (action === 'chunk' && r.ok) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    return res.status(r.status).send(Buffer.from(await r.arrayBuffer()));
  } catch {
    return fail('Cloudflare-এর সাথে সংযোগ হয়নি। RULE_WORKER_URL দেখুন।', 502);
  }
}
