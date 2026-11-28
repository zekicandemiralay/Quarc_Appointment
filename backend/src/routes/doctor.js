// Doctor actions that need the server's say-so (they can't be queued offline):
// creating patient accounts, activation codes, and patient link requests.

const express = require('express');
const crypto = require('crypto');
const { getDb, nextSeq, nowIso } = require('../db');
const A = require('../lib/accounts');
const { runServerWrite, outRow } = require('../sync/engine');
const { activeLink } = require('../sync/tables');
const { validId } = require('../sync/fields');
const { fanout } = require('../lib/fanout');
const { doctorName } = require('../lib/names');
const hub = require('../lib/hub');
const { audit, ipOf } = require('../lib/audit');

const router = express.Router();

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

router.get('/username', (req, res) => {
  const username = A.normUsername(req.query.u);
  const valid = A.validUsername(username);
  const taken = valid && !!getDb().prepare('SELECT 1 FROM accounts WHERE username = ?').get(username);
  res.json({ username, valid, available: valid && !taken });
});

function insertLink(db, { doctorId, patientId, status, username, activated, createdByDoctor, clinicId }) {
  const id = `l${crypto.randomUUID().replace(/-/g, '')}`;
  const t = nowIso();
  db.prepare(
    `INSERT INTO links (id, seq, fts, is_deleted, created_at, doctor_id, patient_id, status, patient_username,
       patient_activated, created_by_doctor, requested_at, responded_at, clinic_id, doctor_archived)
     VALUES (?, ?, '{}', 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
  ).run(id, nextSeq(), t, doctorId, patientId, status, username, activated ? 1 : 0, createdByDoctor ? 1 : 0, t, status === 'active' ? t : '', clinicId);
  return db.prepare('SELECT * FROM links WHERE id = ?').get(id);
}

/** Create a patient account; it starts waiting for its first sign-in. */
router.post('/patients', (req, res) => {
  const username = A.normUsername(req.body?.username);
  if (!A.validUsername(username)) {
    return res.status(400).json({ error: 'Usernames are 3–32 characters: a–z, 0–9, dot, dash or underscore.', code: 'invalid_username' });
  }
  const clinicId = validId(req.body?.clinic_id) ? req.body.clinic_id : null;
  const db = getDb();
  if (db.prepare('SELECT 1 FROM accounts WHERE username = ?').get(username)) {
    return res.status(409).json({ error: 'This username is taken.', code: 'taken' });
  }
  if (clinicId) {
    const c = db.prepare('SELECT doctor_id FROM clinics WHERE id = ? AND is_deleted = 0').get(clinicId);
    if (!c || c.doctor_id !== req.user.id) return res.status(400).json({ error: 'Unknown clinic', code: 'invalid' });
  }
  const { result, effects } = runServerWrite(req.user, (ctx) => {
    const account = A.createAccount(ctx.db, {
      username,
      kind: 'patient',
      createdBy: req.user.id,
      profile: { first_name: str(req.body?.first_name, 80), last_name: str(req.body?.last_name, 80) },
    });
    const link = insertLink(ctx.db, {
      doctorId: req.user.id,
      patientId: account.id,
      status: 'active',
      username,
      activated: false,
      createdByDoctor: true,
      clinicId,
    });
    ctx.affect([req.user.id]);
    audit(ctx.db, { actor: req.user, action: 'patient_created', patientId: account.id, ip: ctx.ip });
    return { account, link };
  }, { ip: ipOf(req) });
  fanout(effects);
  res.status(201).json({
    patient_id: result.account.id,
    link: outRow(req.user, 'links', result.link),
    activation: A.activationInfo(result.account),
  });
});

function linkedPatient(req, res) {
  const id = req.params.id;
  if (!activeLink(getDb(), req.user.id, id)) {
    res.status(404).json({ error: 'Not one of your patients', code: 'not_found' });
    return null;
  }
  return getDb().prepare("SELECT * FROM accounts WHERE id = ? AND kind = 'patient'").get(id);
}

/**
 * Who may hand out a sign-in code for a patient: any of their doctors while the
 * account has never been used (the first code, or a fresh one when it
 * expired); once the patient has signed in, a new code means a password reset
 * — that is for admins only, never the patient's (creator) doctor, so a doctor
 * can't take over a patient's account.
 */
const mayIssueCode = (user, account) => !!user.is_admin || !account.activated_at;

/** The current QR / code of a patient who hasn't signed in yet. */
router.get('/patients/:id/activation', (req, res) => {
  const account = linkedPatient(req, res);
  if (!account) return;
  const may = mayIssueCode(req.user, account);
  res.json({ status: account.status, activated: !!account.activated_at, can_reset: may, activation: may ? A.activationInfo(account) : null });
});

/**
 * New code. Before the first sign-in: a fresh code. For a patient who already
 * has a password this is a password reset (admins only): they're signed out
 * everywhere and set a new one with the new code.
 */
router.post('/patients/:id/activation', (req, res) => {
  const account = linkedPatient(req, res);
  if (!account) return;
  if (!mayIssueCode(req.user, account)) {
    return res.status(403).json({ error: 'Only an admin can reset the password of a patient who has signed in.', code: 'admin_only' });
  }
  if (account.status === 'disabled') return res.status(409).json({ error: 'This account is disabled.', code: 'disabled' });
  const db = getDb();
  const fresh = db.transaction(() => {
    const f = A.resetActivation(db, account.id);
    audit(db, { actor: req.user, action: account.activated_at ? 'password_reset' : 'code_renewed', patientId: account.id, ip: ipOf(req) });
    return f;
  })();
  hub.disconnect(account.id);
  res.json({ status: fresh.status, activated: !!fresh.activated_at, can_reset: true, activation: A.activationInfo(fresh) });
});

/** Ask an existing patient (by username) to join this doctor's list; they approve in their app. */
router.post('/links', (req, res) => {
  const username = A.normUsername(req.body?.username);
  const db = getDb();
  const patient = db.prepare("SELECT * FROM accounts WHERE username = ? AND kind = 'patient'").get(username);
  if (!patient) return res.status(404).json({ error: 'No patient account with this username.', code: 'not_found' });
  const existing = db.prepare('SELECT * FROM links WHERE doctor_id = ? AND patient_id = ?').get(req.user.id, patient.id);
  if (existing?.status === 'active') return res.status(409).json({ error: 'Already your patient.', code: 'already_linked' });
  if (existing?.status === 'pending') return res.status(409).json({ error: 'A request is already waiting for this patient.', code: 'already_requested' });

  const { result, effects } = runServerWrite(req.user, (ctx) => {
    let link;
    if (existing) {
      ctx.db
        .prepare("UPDATE links SET status = 'pending', requested_at = ?, responded_at = '', seq = ?, patient_activated = ? WHERE id = ?")
        .run(nowIso(), nextSeq(), patient.status === 'active' || patient.activated_at ? 1 : 0, existing.id);
      link = ctx.db.prepare('SELECT * FROM links WHERE id = ?').get(existing.id);
    } else {
      link = insertLink(ctx.db, {
        doctorId: req.user.id,
        patientId: patient.id,
        status: 'pending',
        username,
        activated: !!patient.activated_at,
        createdByDoctor: false,
        clinicId: null,
      });
    }
    // The patient's devices may already be past this profile's seq: re-send it
    // so the request shows who is asking.
    ctx.touch('doctor_profiles', 'id = ?', [req.user.id]);
    ctx.affect([req.user.id, patient.id]);
    ctx.notify(patient.id, 'link_request', { doctor_id: req.user.id, doctor_name: doctorName(ctx.db, req.user.id), link_id: link.id }, 'high');
    audit(ctx.db, { actor: req.user, action: 'link_request', patientId: patient.id, ip: ctx.ip });
    return link;
  }, { ip: ipOf(req) });
  fanout(effects);
  res.status(201).json({ link: outRow(req.user, 'links', result) });
});

/** Withdraw a request the patient hasn't answered yet. */
router.delete('/links/:id', (req, res) => {
  const db = getDb();
  const link = db.prepare('SELECT * FROM links WHERE id = ? AND doctor_id = ?').get(req.params.id, req.user.id);
  if (!link) return res.status(404).json({ error: 'Request not found', code: 'not_found' });
  if (link.status !== 'pending') return res.status(409).json({ error: 'Only a waiting request can be withdrawn.', code: 'not_pending' });
  const { effects } = runServerWrite(req.user, (ctx) => {
    ctx.db.prepare("UPDATE links SET status = 'withdrawn', responded_at = ?, seq = ? WHERE id = ?").run(nowIso(), nextSeq(), link.id);
    ctx.affect([link.doctor_id, link.patient_id]);
    // The pending request was what let the patient see this doctor's profile.
    ctx.db
      .prepare("UPDATE notifications SET read_at = ?, seq = ? WHERE recipient_id = ? AND kind = 'link_request' AND read_at = '' AND params LIKE ?")
      .run(nowIso(), nextSeq(), link.patient_id, `%"link_id":"${link.id}"%`);
  });
  fanout(effects);
  res.json({ ok: true });
});

module.exports = router;
