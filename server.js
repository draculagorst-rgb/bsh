const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { ADMIN_CODE, GITHUB_TOKEN: TOKEN, GITHUB_REPO: REPO, PORT = 3000 } = process.env;
const PUB = path.join(__dirname, 'public');
let config = { message: '', botUrl: '' };
let zip = null;
const fails = new Map();

async function gh(file, content) {
  const url = `https://api.github.com/repos/${REPO}/contents/site/${file}`;
  const headers = { Authorization: `Bearer ${TOKEN}`, 'User-Agent': 'dracula-site', Accept: 'application/vnd.github.raw+json' };
  if (!content) {
    const r = await fetch(url, { headers });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('GitHub ' + r.status);
    return Buffer.from(await r.arrayBuffer());
  }
  const old = await fetch(url, { headers: { ...headers, Accept: 'application/vnd.github+json' } });
  const sha = old.ok ? (await old.json()).sha : undefined;
  const r = await fetch(url, { method: 'PUT', headers, body: JSON.stringify({ message: 'update ' + file, content: content.toString('base64'), sha }) });
  if (!r.ok) throw new Error('GitHub ' + r.status);
}
const saved = !!(TOKEN && REPO);

function body(req, max) {
  return new Promise((ok, no) => {
    const parts = []; let n = 0;
    req.on('data', c => { n += c.length; if (n > max) { no(new Error('File too large')); req.destroy(); } else parts.push(c); });
    req.on('end', () => ok(Buffer.concat(parts)));
    req.on('error', no);
  });
}
const send = (res, status, data, type = 'application/json') => {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(data) : data);
};
const ipOf = req => (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',').pop().trim();
const hash = s => crypto.createHash('sha256').update(String(s)).digest();

function admin(req) {
  const ip = ipOf(req), f = fails.get(ip) || { n: 0, t: Date.now() };
  if (Date.now() - f.t > 600000) { f.n = 0; f.t = Date.now(); }
  if (f.n >= 5) return false;
  if (ADMIN_CODE && crypto.timingSafeEqual(hash(req.headers['x-admin-code']), hash(ADMIN_CODE))) return true;
  f.n++; fails.set(ip, f);
  return false;
}

const server = http.createServer(async (req, res) => {
  try {
    const route = req.method + ' ' + req.url.split('?')[0];
    if (route === 'GET /') return send(res, 200, fs.readFileSync(path.join(PUB, 'index.html')), 'text/html; charset=utf-8');
    if (route === 'GET /personnage.png' && fs.existsSync(path.join(PUB, 'personnage.png'))) return send(res, 200, fs.readFileSync(path.join(PUB, 'personnage.png')), 'image/png');
    if (route === 'GET /Cha-main.zip') return zip ? send(res, 200, zip, 'application/zip') : send(res, 404, { error: 'No zip yet' });
    if (route === 'GET /api/config') return send(res, 200, config);
    if (route === 'POST /api/config' || route === 'POST /api/zip') {
      if (!admin(req)) return send(res, 401, { error: 'Wrong code, or too many tries.' });
      if (route === 'POST /api/zip') {
        const data = await body(req, 20e6);
        if (data.subarray(0, 2).toString() !== 'PK') return send(res, 400, { error: 'That is not a zip file.' });
        if (saved) await gh('bot.zip', data);
        zip = data;
      } else {
        const j = JSON.parse(await body(req, 10000));
        const botUrl = String(j.botUrl || '').trim().replace(/\/+$/, '');
        if (botUrl && !/^https:\/\//.test(botUrl)) return send(res, 400, { error: 'The link must start with https://' });
        const next = { message: String(j.message || '').slice(0, 500), botUrl };
        if (saved) await gh('config.json', Buffer.from(JSON.stringify(next)));
        config = next;
      }
      return send(res, 200, { saved });
    }
    send(res, 404, { error: 'Not found' });
  } catch (e) {
    console.error(e.message);
    if (!res.headersSent) send(res, 500, { error: 'Something went wrong. Try again.' });
  }
});

(async () => {
  if (saved) try {
    const c = await gh('config.json'); if (c) config = JSON.parse(c);
    const z = await gh('bot.zip'); if (z) zip = z;
  } catch (e) { console.error(e.message); }
  server.listen(PORT, () => console.log('Site on port ' + PORT));
})();
