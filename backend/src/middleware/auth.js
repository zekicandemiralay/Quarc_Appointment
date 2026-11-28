const { COOKIE, verifyToken, renewIfStale, clearCookie } = require('../lib/accounts');

function readToken(req) {
  if (req.cookies?.[COOKIE]) return { token: req.cookies[COOKIE], via: 'cookie' };
  const m = (req.get('authorization') || '').match(/^Bearer\s+(.+)$/i);
  if (m) return { token: m[1].trim(), via: 'bearer' };
  return null;
}

function requireAuth(req, res, next) {
  const found = readToken(req);
  if (!found) return res.status(401).json({ error: 'Not authenticated' });
  const v = verifyToken(found.token);
  if (v.error) {
    if (found.via === 'cookie') clearCookie(res);
    return res.status(401).json({ error: v.error });
  }
  req.account = v.account;
  req.session = v.session;
  req.user = { id: v.account.id, kind: v.account.kind, is_admin: !!v.account.is_admin, username: v.account.username };
  if (found.via === 'cookie') renewIfStale(res, v.account, v.claims);
  next();
}

const requireKind = (kind) => (req, res, next) =>
  requireAuth(req, res, () => (req.user.kind === kind ? next() : res.status(403).json({ error: `Only for ${kind}s` })));

const requireDoctor = requireKind('doctor');
const requirePatient = requireKind('patient');

function requireAdmin(req, res, next) {
  requireDoctor(req, res, () => (req.user.is_admin ? next() : res.status(403).json({ error: 'Admin only' })));
}

module.exports = { requireAuth, requireDoctor, requirePatient, requireAdmin };
