'use strict';

const crypto = require('crypto');

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** token -> { adminId, expires } */
const sessions = new Map();

/** buyer token -> { customerId, expires } */
const customerSessions = new Map();

/** ip -> { count, first, blockedUntil } */
const loginAttempts = new Map();

function hashPassword(password, salt) {
  const useSalt = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), useSalt, 64).toString('hex');
  return `scrypt$${useSalt}$${hash}`;
}

function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hash] = parts;
  const test = crypto.scryptSync(String(password), salt, 64).toString('hex');
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(test, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function createSession(adminId) {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { adminId, expires: Date.now() + SESSION_TTL_MS });
  return token;
}

function getSession(token) {
  if (!token) return null;
  const session = sessions.get(token);
  if (!session) return null;
  if (session.expires < Date.now()) {
    sessions.delete(token);
    return null;
  }
  return session;
}

function destroySession(token) {
  if (token) sessions.delete(token);
}

function destroySessionsFor(adminId) {
  for (const [token, session] of sessions) {
    if (session.adminId === adminId) sessions.delete(token);
  }
}

function createCustomerSession(customerId) {
  const token = crypto.randomBytes(32).toString('hex');
  customerSessions.set(token, { customerId, expires: Date.now() + SESSION_TTL_MS });
  return token;
}

function getCustomerSession(token) {
  if (!token) return null;
  const session = customerSessions.get(token);
  if (!session) return null;
  if (session.expires < Date.now()) {
    customerSessions.delete(token);
    return null;
  }
  return session;
}

function destroyCustomerSession(token) {
  if (token) customerSessions.delete(token);
}

function destroyCustomerSessionsFor(customerId) {
  for (const [token, session] of customerSessions) {
    if (session.customerId === customerId) customerSessions.delete(token);
  }
}

function pruneSessions() {
  const now = Date.now();
  for (const [token, session] of sessions) {
    if (session.expires < now) sessions.delete(token);
  }
}

function tooManyAttempts(ip) {
  const entry = loginAttempts.get(ip);
  if (!entry) return false;
  if (entry.blockedUntil && entry.blockedUntil > Date.now()) return true;
  return false;
}

function noteFailedLogin(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip) || { count: 0, first: now, blockedUntil: 0 };
  if (now - entry.first > 15 * 60 * 1000) {
    entry.count = 0;
    entry.first = now;
    entry.blockedUntil = 0;
  }
  entry.count += 1;
  if (entry.count >= 8) entry.blockedUntil = now + 15 * 60 * 1000;
  loginAttempts.set(ip, entry);
}

function clearLoginAttempts(ip) {
  loginAttempts.delete(ip);
}

module.exports = {
  hashPassword,
  verifyPassword,
  createSession,
  getSession,
  destroySession,
  destroySessionsFor,
  pruneSessions,
  tooManyAttempts,
  noteFailedLogin,
  clearLoginAttempts,
  createCustomerSession,
  getCustomerSession,
  destroyCustomerSession,
  destroyCustomerSessionsFor,
};
