'use strict';
// Lösenord hashas med scrypt (salt per användare). Sessioner lagras som SHA-256
// av en slumpad token, så en läckt databas ger inga giltiga inloggningar.
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { get, run } = require('./db');

const scrypt = promisify(crypto.scrypt);
const COOKIE = 'postly_session';
const TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SECURE = process.env.COOKIE_SECURE === '1';

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}

async function verifyPassword(password, stored) {
  const [alg, saltHex, keyHex] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !saltHex || !keyHex) return false;
  const key = await scrypt(password, Buffer.from(saltHex, 'hex'), 64);
  const expected = Buffer.from(keyHex, 'hex');
  return expected.length === key.length && crypto.timingSafeEqual(key, expected);
}

// Används när e-postadressen inte finns, så att svarstiden blir lika lång.
let dummyHash = null;
async function fakeVerify(password) {
  if (!dummyHash) dummyHash = await hashPassword('postly-dummy-password');
  await verifyPassword(password, dummyHash);
  return false;
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function cookie(value, maxAgeSec) {
  return `${COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSec}${SECURE ? '; Secure' : ''}`;
}

function startSession(res, userId, req = null) {
  const token = crypto.randomBytes(32).toString('base64url');
  const ua = req ? String(req.headers['user-agent'] || '').slice(0, 300) : '';
  const ip = req ? String(req.socket.remoteAddress || '').slice(0, 60) : '';
  run('INSERT INTO sessions (token_hash, user_id, expires_at, created_at, last_seen, user_agent, ip) VALUES (?, ?, ?, ?, ?, ?, ?)',
    sha256(token), userId, Date.now() + TTL_MS, Date.now(), Date.now(), ua, ip);
  res.setHeader('Set-Cookie', cookie(token, TTL_MS / 1000));
}

function currentHash(req) {
  const token = parseCookies(req)[COOKIE];
  return token ? sha256(token) : null;
}

function readSession(req) {
  const hash = currentHash(req);
  if (!hash) return null;
  const s = get('SELECT rowid AS sid, * FROM sessions WHERE token_hash = ?', hash);
  if (!s || s.expires_at < Date.now()) return null;
  // Uppdatera "senast aktiv" högst var femte minut.
  if (!s.last_seen || Date.now() - s.last_seen > 5 * 60 * 1000) {
    run('UPDATE sessions SET last_seen = ? WHERE token_hash = ?', Date.now(), hash);
  }
  return s;
}

function endSession(req, res) {
  const token = parseCookies(req)[COOKIE];
  if (token) run('DELETE FROM sessions WHERE token_hash = ?', sha256(token));
  res.setHeader('Set-Cookie', cookie('', 0));
}

function endOtherSessions(req, userId) {
  const token = parseCookies(req)[COOKIE];
  run('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?', userId, token ? sha256(token) : '');
}

function cleanupSessions() {
  run('DELETE FROM sessions WHERE expires_at < ?', Date.now());
  run('DELETE FROM reset_codes WHERE expires_at < ?', Date.now());
}

module.exports = {
  currentHash,
  hashPassword, verifyPassword, fakeVerify, sha256,
  startSession, readSession, endSession, endOtherSessions, cleanupSessions,
};
