// Cœur de la blockchain : blocs, preuve de travail, validation de la chaîne.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');

// Racine de Merkle : un seul hash qui résume tous les fichiers d'un projet.
function merkleRoot(hashes) {
  if (hashes.length === 0) return sha256('');
  let level = [...hashes];
  while (level.length > 1) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      const right = level[i + 1] ?? level[i];
      next.push(sha256(level[i] + right));
    }
    level = next;
  }
  return level[0];
}

class Block {
  constructor({ index, timestamp, data, previousHash, nonce = 0, hash }) {
    this.index = index;
    this.timestamp = timestamp;
    this.data = data;
    this.previousHash = previousHash;
    this.nonce = nonce;
    this.hash = hash ?? this.computeHash();
  }

  computeHash() {
    return sha256(
      this.index + this.timestamp + JSON.stringify(this.data) + this.previousHash + this.nonce
    );
  }

  mine(difficulty) {
    const target = '0'.repeat(difficulty);
    while (!this.hash.startsWith(target)) {
      this.nonce++;
      this.hash = this.computeHash();
    }
    return this;
  }
}

class Blockchain {
  constructor({ file, difficulty = 3 } = {}) {
    this.file = file;
    this.difficulty = difficulty;
    this.chain = [];
    this.load();
  }

  createGenesis() {
    return new Block({
      index: 0,
      timestamp: '2026-01-01T00:00:00.000Z',
      data: { type: 'GENESIS', message: 'DevChain - bloc genesis' },
      previousHash: '0'.repeat(64),
    }).mine(this.difficulty);
  }

  load() {
    if (this.file && fs.existsSync(this.file)) {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.chain = raw.map((b) => new Block(b));
    } else {
      this.chain = [this.createGenesis()];
      this.save();
    }
  }

  save() {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.chain, null, 2));
  }

  get latest() {
    return this.chain[this.chain.length - 1];
  }

  addBlock(data) {
    const block = new Block({
      index: this.chain.length,
      timestamp: new Date().toISOString(),
      data,
      previousHash: this.latest.hash,
    }).mine(this.difficulty);

    // On vérifie AVANT d'accepter que le nouveau bloc s'emboîte bien sur la chaîne.
    const check = Blockchain.validateLink(this.latest, block, this.difficulty);
    if (!check.ok) throw new Error('Bloc rejeté : ' + check.error);

    this.chain.push(block);
    this.save();
    return block;
  }

  // Vérifie qu'un bloc est correctement lié à son prédécesseur.
  static validateLink(prev, block, difficulty) {
    if (block.index !== prev.index + 1) return { ok: false, error: `index ${block.index} attendu ${prev.index + 1}` };
    if (block.previousHash !== prev.hash) return { ok: false, error: `bloc ${block.index} : previousHash ne correspond pas au hash du bloc ${prev.index}` };
    const recomputed = new Block({ ...block, hash: undefined }).hash;
    if (block.hash !== recomputed) return { ok: false, error: `bloc ${block.index} : contenu modifié (hash recalculé différent)` };
    if (!block.hash.startsWith('0'.repeat(difficulty))) return { ok: false, error: `bloc ${block.index} : preuve de travail invalide` };
    return { ok: true };
  }

  // Validation complète de toute la chaîne.
  validate() {
    const report = [];
    const genesis = this.chain[0];
    const genesisOk = genesis && genesis.index === 0 && genesis.hash === new Block({ ...genesis, hash: undefined }).hash;
    report.push({ index: 0, ok: !!genesisOk, error: genesisOk ? null : 'bloc genesis invalide' });
    for (let i = 1; i < this.chain.length; i++) {
      const r = Blockchain.validateLink(this.chain[i - 1], this.chain[i], this.difficulty);
      report.push({ index: i, ok: r.ok, error: r.error ?? null });
    }
    return { valid: report.every((r) => r.ok), length: this.chain.length, blocks: report };
  }
}

module.exports = { Block, Blockchain, sha256, merkleRoot };
