// Doctor accounts — managed by admin doctors. The first admin comes from
// ADMIN_USERNAME / ADMIN_PASSWORD (see index.js).

const express = require('express');
const { getDb } = require('../db');
const A = require('../lib/accounts');
const { runServerWrite } = require('../sync/engine');
const { fanout } = require('../lib/fanout');
const { doctorName } = require('../lib/names');
const hub = require('../lib/hub');

const router = express.Router();
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function describe(db, a) {
  const patients = db.prepare("SELECT COUNT(*) AS c FROM links WHERE doctor_id = ? AND status = 'active'").get(a.id).c;
  const lastSeen = db.prepare('SELECT MAX(last_seen_at) AS m FROM sessions WHERE account_id = ?').get(a.id).m;
  return {
    id: a.id,
    username: a.username,
    name: doctorName(db, a.id),
    is_admin: !!a.is_admin,
    status: a.status,
    has_password: !!a.password_hash,
    created_at: a.created_at,
    activated_at: a.activated_at,
    last_seen_at: lastSeen ? new Date(lastSeen * 1000).toISOString() : null,
    patients,
    activation: A.activationInfo(a),
  };
}

const adminCount = (db) => db.prepare("SELECT COUNT(*) AS c FROM accounts WHERE kind = 'doctor' AND is_admin = 1 AND status != 'disabled'").get().c;

router.get('/doctors', (_req, res) => {
  const db = getDb();
  const list = db.prepare("SELECT * FROM accounts WHERE kind = 'doctor' ORDER BY created_at").all();
  res.json(list.map((a) => describe(db, a)));
});

router.post('/doctors', (req, res) => {
  const username = A.normUsername(req.body?.username);
  if (!A.validUsername(username)) {
    return res.status(400).json({ error: 'Usernames are 3–32 characters: a–z, 0–9, dot, dash or underscore.', code: 'invalid_username' });
  }
  const db = getDb();
  if (db.prepare('SELECT 1 FROM accounts WHERE username = ?').get(username)) return res.status(409).json({ error: 'This username is taken.', code: 'taken' });
  const { result, effects } = runServerWrite(req.user, (ctx) =>
    A.createAccount(ctx.db, {
      username,
      kind: 'doctor',
      createdBy: req.user.id,
      isAdmin: !!req.body?.is_admin,
      profile: { title: str(req.body?.title, 40), first_name: str(req.body?.first_name, 80), last_name: str(req.body?.last_name, 80) },
    })
  );
  fanout(effects);
  res.status(201).json(describe(db, result));
});

router.post('/doctors/:id/activation', (req, res) => {
  const db = getDb();
  const a = db.prepare("SELECT * FROM accounts WHERE id = ? AND kind = 'doctor'").get(req.params.id);
  if (!a) return res.status(404).json({ error: 'Doctor not found' });
  if (a.id === req.user.id) return res.status(400).json({ error: 'Change your own password in Settings.' });
  if (a.status === 'disabled') return res.status(409).json({ error: 'Enable the account first.' });
  const fresh = A.resetActivation(db, a.id);
  hub.disconnect(a.id);
  res.json(describe(db, fresh));
});

router.patch('/doctors/:id', (req, res) => {
  const db = getDb();
  const a = db.prepare("SELECT * FROM accounts WHERE id = ? AND kind = 'doctor'").get(req.params.id);
  if (!a) return res.status(404).json({ error: 'Doctor not found' });
  const { status, is_admin: isAdmin } = req.body || {};

  if (status !== undefined) {
    if (!['active', 'disabled'].includes(status)) return res.status(400).json({ error: 'Invalid status' });
    if (a.id === req.user.id) return res.status(400).json({ error: "You can't disable your own account." });
    if (status === 'disabled' && a.status !== 'disabled') {
      if (a.is_admin && adminCount(db) <= 1) return res.status(400).json({ error: "Can't disable the last admin." });
      db.prepare("UPDATE accounts SET status = 'disabled' WHERE id = ?").run(a.id);
      A.revokeAllSessions(db, a.id);
      hub.disconnect(a.id);
    } else if (status === 'active' && a.status === 'disabled') {
      db.prepare('UPDATE accounts SET status = ? WHERE id = ?').run(a.password_hash ? 'active' : 'pending', a.id);
    }
  }
  if (isAdmin !== undefined) {
    if (!isAdmin && a.is_admin && adminCount(db) <= 1) return res.status(400).json({ error: "Can't remove the last admin." });
    db.prepare('UPDATE accounts SET is_admin = ? WHERE id = ?').run(isAdmin ? 1 : 0, a.id);
  }
  res.json(describe(db, db.prepare('SELECT * FROM accounts WHERE id = ?').get(a.id)));
});

module.exports = router;
