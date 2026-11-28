// A patient answering a doctor's request to add them.

const express = require('express');
const { getDb, nextSeq, nowIso } = require('../db');
const { runServerWrite } = require('../sync/engine');
const { fanout } = require('../lib/fanout');
const { patientName } = require('../lib/names');
const { audit, ipOf } = require('../lib/audit');

const router = express.Router();

function pendingLink(req, res) {
  const link = getDb().prepare('SELECT * FROM links WHERE id = ? AND patient_id = ?').get(req.params.id, req.user.id);
  if (!link || link.status !== 'pending') {
    res.status(404).json({ error: 'This request is no longer waiting for an answer.', code: 'not_pending' });
    return null;
  }
  return link;
}

router.post('/links/:id/accept', (req, res) => {
  const link = pendingLink(req, res);
  if (!link) return;
  const { effects } = runServerWrite(req.user, (ctx) => {
    const { db } = ctx;
    db.prepare("UPDATE links SET status = 'active', responded_at = ?, seq = ? WHERE id = ?").run(nowIso(), nextSeq(), link.id);
    // Rows that only now become visible to the other side, but may be older
    // than that side's sync cursor: re-send them.
    ctx.touch('patient_profiles', 'id = ?', [link.patient_id]);
    ctx.touch('doctor_profiles', 'id = ?', [link.doctor_id]);
    ctx.touch('clinics', 'doctor_id = ?', [link.doctor_id]);
    for (const t of ['appointments', 'appointment_notes', 'patient_notes', 'treatment_plans', 'treatment_items', 'payment_plans', 'payments']) {
      ctx.touch(t, 'doctor_id = ? AND patient_id = ?', [link.doctor_id, link.patient_id]);
    }
    ctx.affect([link.doctor_id, link.patient_id]);
    ctx.notify(link.doctor_id, 'link_accepted', { patient_id: link.patient_id, patient_name: patientName(db, link.patient_id) });
    markRequestRead(db, link);
    audit(db, { actor: req.user, action: 'link_accepted', patientId: link.patient_id, target: `account:${link.doctor_id}`, ip: ctx.ip });
  }, { ip: ipOf(req) });
  fanout(effects);
  res.json({ ok: true });
});

router.post('/links/:id/decline', (req, res) => {
  const link = pendingLink(req, res);
  if (!link) return;
  const { effects } = runServerWrite(req.user, (ctx) => {
    const { db } = ctx;
    db.prepare("UPDATE links SET status = 'declined', responded_at = ?, seq = ? WHERE id = ?").run(nowIso(), nextSeq(), link.id);
    ctx.affect([link.doctor_id, link.patient_id]);
    // The doctor doesn't see the patient's profile, so only the username is known to them.
    ctx.notify(link.doctor_id, 'link_declined', { patient_id: link.patient_id, patient_name: link.patient_username });
    markRequestRead(db, link);
    audit(db, { actor: req.user, action: 'link_declined', patientId: link.patient_id, target: `account:${link.doctor_id}`, ip: ctx.ip });
  }, { ip: ipOf(req) });
  fanout(effects);
  res.json({ ok: true });
});

function markRequestRead(db, link) {
  db.prepare("UPDATE notifications SET read_at = ?, seq = ? WHERE recipient_id = ? AND kind = 'link_request' AND read_at = '' AND params LIKE ?").run(
    nowIso(),
    nextSeq(),
    link.patient_id,
    `%"link_id":"${link.id}"%`
  );
}

module.exports = router;
