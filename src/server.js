// Serveur HTTP DevChain — aucune dépendance externe (Node.js >= 18).
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Blockchain, sha256, merkleRoot } = require('./blockchain');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = process.env.DEVCHAIN_DATA || path.join(ROOT, 'data');
const PORT = Number(process.env.PORT || 3000);
const SECRET = process.env.DEVCHAIN_SECRET || 'change-moi-en-production';
const MAX_BODY = 20 * 1024 * 1024; // 20 Mo

const chain = new Blockchain({ file: path.join(DATA_DIR, 'chain.json'), difficulty: Number(process.env.DIFFICULTY || 3) });
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const STORAGE = path.join(DATA_DIR, 'storage');
fs.mkdirSync(STORAGE, { recursive: true });

// ---------- Utilisateurs ----------
const readUsers = () => (fs.existsSync(USERS_FILE) ? JSON.parse(fs.readFileSync(USERS_FILE, 'utf8')) : {});
const writeUsers = (u) => fs.writeFileSync(USERS_FILE, JSON.stringify(u, null, 2));

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(password, salt, 64).toString('hex') };
}

function signToken(username) {
  const payload = Buffer.from(JSON.stringify({ u: username, exp: Date.now() + 24 * 3600e3 })).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyToken(token) {
  if (!token) return null;
  const [payload, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', SECRET).update(payload || '').digest('base64url');
  if (!sig || sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
  return data.exp > Date.now() ? data.u : null;
}

// ---------- Helpers HTTP ----------
const send = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
};

const readBody = (req) =>
  new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('Fichiers trop volumineux (max 20 Mo)')); req.destroy(); }
      else chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}); }
      catch { reject(new Error('JSON invalide')); }
    });
  });

const safeName = (n) => n.replace(/\\/g, '/').split('/').filter((p) => p && p !== '..' && p !== '.').join('/');

// Vérifie que les fichiers stockés correspondent toujours à ce que le bloc a enregistré.
function verifyProject(block) {
  const dir = path.join(STORAGE, block.data.projectId);
  const files = block.data.files.map((f) => {
    const p = path.join(dir, f.name);
    if (!fs.existsSync(p)) return { name: f.name, ok: false, error: 'fichier manquant' };
    const actual = sha256(fs.readFileSync(p));
    return { name: f.name, ok: actual === f.sha256, expected: f.sha256, actual };
  });
  const root = merkleRoot(files.map((f) => f.actual || ''));
  return {
    blockIndex: block.index,
    blockHash: block.hash,
    linkedTo: block.previousHash,
    filesIntact: files.every((f) => f.ok),
    merkleOk: root === block.data.merkleRoot,
    files,
  };
}

const projectBlocks = () => chain.chain.filter((b) => b.data.type === 'PROJECT');

// ---------- Routes ----------
async function api(req, res, url) {
  const user = verifyToken((req.headers.authorization || '').replace('Bearer ', ''));
  const route = `${req.method} ${url.pathname}`;

  if (route === 'POST /api/register' || route === 'POST /api/login') {
    const { username, password } = await readBody(req);
    if (!username || !password || password.length < 6) return send(res, 400, { error: 'Identifiant et mot de passe (6 caractères min.) requis' });
    const users = readUsers();
    if (route.endsWith('register')) {
      if (users[username]) return send(res, 409, { error: 'Ce nom est déjà pris' });
      users[username] = { ...hashPassword(password), createdAt: new Date().toISOString() };
      writeUsers(users);
    } else {
      const u = users[username];
      if (!u || hashPassword(password, u.salt).hash !== u.hash) return send(res, 401, { error: 'Identifiants incorrects' });
    }
    return send(res, 200, { token: signToken(username), username });
  }

  if (route === 'GET /api/chain') return send(res, 200, { difficulty: chain.difficulty, chain: chain.chain });
  if (route === 'GET /api/validate') return send(res, 200, chain.validate());

  if (route === 'GET /api/stats') {
    const p = projectBlocks();
    return send(res, 200, {
      blocks: chain.chain.length,
      projects: p.length,
      developers: Object.keys(readUsers()).length,
      files: p.reduce((n, b) => n + b.data.files.length, 0),
      valid: chain.validate().valid,
    });
  }

  if (!user) return send(res, 401, { error: 'Connexion requise' });

  if (route === 'GET /api/projects') {
    return send(res, 200, projectBlocks().filter((b) => b.data.owner === user));
  }

  if (route === 'POST /api/projects') {
    const { name, description = '', version = '1.0.0', category = 'backend', files = [] } = await readBody(req);
    if (!name || !files.length) return send(res, 400, { error: 'Nom du projet et au moins un fichier requis' });

    const projectId = crypto.randomUUID();
    const dir = path.join(STORAGE, projectId);
    const manifest = files.map((f) => {
      const buf = Buffer.from(f.content, 'base64');
      const name = safeName(f.name);
      const dest = path.join(dir, name);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, buf);
      return { name, size: buf.length, sha256: sha256(buf) };
    });

    const previousLength = chain.chain.length;
    const t0 = Date.now();
    const block = chain.addBlock({
      type: 'PROJECT',
      projectId,
      name,
      description,
      version,
      category,
      owner: user,
      files: manifest,
      merkleRoot: merkleRoot(manifest.map((f) => f.sha256)),
    });

    // Preuve renvoyée au développeur que le bloc est bien ajouté et chaîné.
    return send(res, 201, {
      block,
      proof: {
        miningTimeMs: Date.now() - t0,
        chainLengthBefore: previousLength,
        chainLengthAfter: chain.chain.length,
        linkedToPrevious: block.previousHash === chain.chain[block.index - 1].hash,
        chainValid: chain.validate().valid,
      },
    });
  }

  const m = url.pathname.match(/^\/api\/projects\/([\w-]+)\/verify$/);
  if (req.method === 'GET' && m) {
    const block = projectBlocks().find((b) => b.data.projectId === m[1]);
    if (!block) return send(res, 404, { error: 'Projet introuvable' });
    return send(res, 200, { ...verifyProject(block), chainValid: chain.validate().valid });
  }

  send(res, 404, { error: 'Route inconnue' });
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    const file = path.join(ROOT, 'public', url.pathname === '/' ? 'index.html' : safeName(url.pathname));
    if (!fs.existsSync(file)) return send(res, 404, { error: 'Introuvable' });
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    send(res, 400, { error: e.message });
  }
});

if (require.main === module) {
  server.listen(PORT, () => console.log(`DevChain démarré : http://localhost:${PORT}  (blocs : ${chain.chain.length})`));
}

module.exports = { server, chain, verifyProject };
