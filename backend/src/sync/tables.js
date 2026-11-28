// The synced tables and WHO may see / change WHAT.
//
// Every table has, besides the columns below:
//   id, seq (server sync cursor), fts (per-field client timestamps, JSON),
//   is_deleted (tombstone), created_at
//
//   scope    columns fixed when the row is created (who it belongs to)
//   server   columns only the server sets (sent to clients, never accepted)
//   fields   columns clients may write, subject to writable()
//
// Hooks (all receive the open database):
//   pull(user)                  -> [sqlWhere, params]  rows this user receives
//   redact(user, row)           -> true: send as a bare tombstone instead (the
//                                  user's relation to the row exists, but they
//                                  must not see it right now, e.g. a private note)
//   create(db, user, data)      -> { scope, server } | { status } | null (forbidden)
//   writable(db, user, row)     -> field names this user may change, or null
//   deletable(user, row)        -> may this user set is_deleted
//   validate(db, user, before, after, tsOf) -> false rejects the mutation
//   beforeSave(user, before, after, now)    -> server-derived columns
//   afterWrite(ctx, before, after)          -> notifications, touching related rows
//   audience(db, row)           -> account ids whose devices should re-sync

const { F } = require('./fields');
const { doctorName, patientName } = require('../lib/names');

const ACTIVE_DOCTORS_OF = "SELECT doctor_id FROM links WHERE patient_id = ? AND status = 'active' AND is_deleted = 0";
const ACTIVE_PATIENTS_OF = "SELECT patient_id FROM links WHERE doctor_id = ? AND status = 'active' AND is_deleted = 0";
const LINKED_PATIENTS_OF = "SELECT patient_id FROM links WHERE doctor_id = ? AND status IN ('pending','active') AND is_deleted = 0";

const isDoctor = (u) => u.kind === 'doctor';
const isPatient = (u) => u.kind === 'patient';

function activeLink(db, doctorId, patientId) {
  return db
    .prepare("SELECT * FROM links WHERE doctor_id = ? AND patient_id = ? AND status = 'active' AND is_deleted = 0")
    .get(doctorId, patientId);
}

const ids = (rows, col) => rows.map((r) => r[col]);
const activePatientsOf = (db, doctorId) => ids(db.prepare(ACTIVE_PATIENTS_OF).all(doctorId), 'patient_id');
const activeDoctorsOf = (db, patientId) => ids(db.prepare(ACTIVE_DOCTORS_OF).all(patientId), 'doctor_id');
const linkedPatientsOf = (db, doctorId) => ids(db.prepare(LINKED_PATIENTS_OF).all(doctorId), 'patient_id');

/** Rows owned by one doctor about one patient: the doctor sees all; the patient sees them while linked. */
function doctorPatientPull(user) {
  if (isDoctor(user)) return ['doctor_id = ?', [user.id]];
  return [`patient_id = ? AND doctor_id IN (${ACTIVE_DOCTORS_OF})`, [user.id, user.id]];
}

/** A doctor creating a row about one of their patients. */
function doctorCreatesForPatient(db, user, data) {
  if (!isDoctor(user) || typeof data.patient_id !== 'string') return null;
  if (!activeLink(db, user.id, data.patient_id)) return null;
  return { scope: { doctor_id: user.id, patient_id: data.patient_id } };
}

const ownerDoctor = (user, row) => isDoctor(user) && row.doctor_id === user.id;
const pair = (_db, row) => [row.doctor_id, row.patient_id];

function clinicOk(db, doctorId, clinicId) {
  if (!clinicId) return true;
  const c = db.prepare('SELECT doctor_id FROM clinics WHERE id = ?').get(clinicId);
  return !!c && c.doctor_id === doctorId;
}

const CURRENCIES = ['TRY', 'EUR', 'USD', 'GBP'];

const TABLES = {
  // ---------------------------------------------------------------------------
  doctor_profiles: {
    scope: {},
    server: {},
    fields: {
      title: F.text(40),
      first_name: F.text(80),
      last_name: F.text(80),
      specialty: F.text(120),
      phone: F.text(40),
      email: F.text(120),
      bio: F.text(2000),
      photo: F.image(),
      currency: F.oneOf(CURRENCIES, 'TRY'),
    },
    pull: (user) =>
      isDoctor(user)
        ? ['id = ?', [user.id]]
        : ["id IN (SELECT doctor_id FROM links WHERE patient_id = ? AND status IN ('pending','active') AND is_deleted = 0)", [user.id]],
    create: (_db, user, _data, id) => (isDoctor(user) && id === user.id ? { scope: {} } : null),
    writable: (_db, user, row) => (row.id === user.id ? Object.keys(TABLES.doctor_profiles.fields) : null),
    audience: (db, row) => [row.id, ...linkedPatientsOf(db, row.id)],
  },

  // ---------------------------------------------------------------------------
  patient_profiles: {
    scope: {},
    server: {},
    fields: {
      first_name: F.text(80),
      last_name: F.text(80),
      birth_date: F.date(),
      gender: F.oneOf(['', 'female', 'male', 'other'], ''),
      national_id: F.text(11),
      phone: F.text(40),
      email: F.text(120),
      address: F.text(300),
      city: F.text(80),
      blood_type: F.oneOf(['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', '0+', '0-'], ''),
      allergies: F.text(1000),
      conditions: F.text(1000),
      medications: F.text(1000),
      emergency_name: F.text(120),
      emergency_phone: F.text(40),
      photo: F.image(),
      completed_at: F.iso(),
    },
    pull: (user) => (isPatient(user) ? ['id = ?', [user.id]] : [`id IN (${ACTIVE_PATIENTS_OF})`, [user.id]]),
    // Created by the server together with the account.
    create: () => null,
    writable: (db, user, row) => {
      if (row.id === user.id) return Object.keys(TABLES.patient_profiles.fields);
      if (isDoctor(user) && activeLink(db, user.id, row.id)) return Object.keys(TABLES.patient_profiles.fields);
      return null;
    },
    validate: (_db, _user, _before, after) => after.national_id === '' || /^\d{11}$/.test(after.national_id),
    audience: (db, row) => [row.id, ...activeDoctorsOf(db, row.id)],
  },

  // ---------------------------------------------------------------------------
  // Doctor <-> patient relation. Created and accepted through the API
  // (routes/doctor.js, routes/patient.js), never through sync.
  links: {
    scope: { doctor_id: F.ref(), patient_id: F.ref() },
    server: {
      status: F.oneOf(['pending', 'active', 'declined', 'withdrawn'], 'pending'),
      patient_username: F.text(64),
      patient_activated: F.bool(0),
      created_by_doctor: F.bool(0),
      requested_at: F.iso(),
      responded_at: F.iso(),
    },
    fields: {
      clinic_id: F.ref(),
      doctor_archived: F.bool(0),
    },
    pull: (user) => (isDoctor(user) ? ['doctor_id = ?', [user.id]] : ['patient_id = ?', [user.id]]),
    redact: (user, row) => isPatient(user) && (row.status === 'declined' || row.status === 'withdrawn'),
    create: () => null,
    writable: (_db, user, row) => {
      if (isDoctor(user) && row.doctor_id === user.id) return ['clinic_id', 'doctor_archived'];
      if (isPatient(user) && row.patient_id === user.id && row.status === 'active') return ['clinic_id'];
      return null;
    },
    validate: (db, _user, _before, after) => clinicOk(db, after.doctor_id, after.clinic_id),
    audience: pair,
  },

  // ---------------------------------------------------------------------------
  clinics: {
    scope: { doctor_id: F.ref() },
    server: {},
    fields: {
      name: F.text(120),
      address: F.text(300),
      phone: F.text(40),
      color: F.color(),
      sort_order: F.int(0, 10000, 0),
    },
    pull: (user) => (isDoctor(user) ? ['doctor_id = ?', [user.id]] : [`doctor_id IN (${ACTIVE_DOCTORS_OF})`, [user.id]]),
    create: (_db, user) => (isDoctor(user) ? { scope: { doctor_id: user.id } } : null),
    writable: (_db, user, row) => (ownerDoctor(user, row) ? Object.keys(TABLES.clinics.fields) : null),
    deletable: ownerDoctor,
    validate: (_db, _user, _before, after) => after.is_deleted === 1 || after.name.trim() !== '',
    audience: (db, row) => [row.doctor_id, ...activePatientsOf(db, row.doctor_id)],
  },

  // ---------------------------------------------------------------------------
  appointments: {
    scope: { doctor_id: F.ref(), patient_id: F.ref() },
    server: {
      cancelled_by: F.oneOf(['', 'doctor', 'patient'], ''),
      cancelled_at: F.iso(),
    },
    fields: {
      clinic_id: F.ref(),
      start: F.iso(),
      end: F.iso(),
      title: F.text(200),
      description: F.text(4000),
      status: F.oneOf(['scheduled', 'cancelled', 'completed', 'no_show'], 'scheduled'),
      cancel_reason: F.text(1000),
      color: F.color(),
    },
    pull: doctorPatientPull,
    create: doctorCreatesForPatient,
    writable: (db, user, row) => {
      if (ownerDoctor(user, row)) return Object.keys(TABLES.appointments.fields);
      if (isPatient(user) && row.patient_id === user.id && activeLink(db, row.doctor_id, user.id)) return ['status', 'cancel_reason'];
      return null;
    },
    deletable: ownerDoctor,
    validate: (db, user, before, after, tsOf) => {
      if (after.is_deleted) return true;
      const start = Date.parse(after.start);
      const end = Date.parse(after.end);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 24 * 3600 * 1000) return false;
      if (!clinicOk(db, after.doctor_id, after.clinic_id)) return false;
      if (isPatient(user) && before && before.status !== after.status) {
        // A patient may only cancel a scheduled appointment, and only before it
        // starts — judged by WHEN they pressed cancel, so a cancel made offline
        // still counts once it reaches the server.
        if (before.status !== 'scheduled' || after.status !== 'cancelled') return false;
        if (Date.parse(tsOf('status')) >= start) return false;
      }
      return true;
    },
    beforeSave: (user, before, after, now) => {
      const wasCancelled = before?.status === 'cancelled';
      if (after.status === 'cancelled' && !wasCancelled) {
        after.cancelled_by = user.kind;
        after.cancelled_at = new Date(now).toISOString();
      } else if (after.status !== 'cancelled' && wasCancelled) {
        after.cancelled_by = '';
        after.cancelled_at = '';
      }
    },
    afterWrite: (ctx, before, after) => {
      const { db } = ctx;
      const params = () => ({
        appointment_id: after.id,
        doctor_id: after.doctor_id,
        patient_id: after.patient_id,
        doctor_name: doctorName(db, after.doctor_id),
        patient_name: patientName(db, after.patient_id),
        start: after.start,
        end: after.end,
        title: after.title,
        reason: after.cancel_reason,
        clinic_name: after.clinic_id ? db.prepare('SELECT name FROM clinics WHERE id = ?').get(after.clinic_id)?.name || '' : '',
      });
      if (!before) {
        if (!after.is_deleted && after.status === 'scheduled') ctx.notify(after.patient_id, 'appt_created', params());
        return;
      }
      if (!before.is_deleted && after.is_deleted) {
        if (before.status === 'scheduled' && Date.parse(before.start) > ctx.now) ctx.notify(after.patient_id, 'appt_deleted', params(), 'high');
        return;
      }
      if (after.is_deleted) return;
      if (before.status !== 'cancelled' && after.status === 'cancelled') {
        if (after.cancelled_by === 'patient') ctx.notify(after.doctor_id, 'appt_cancelled', params(), 'high');
        else ctx.notify(after.patient_id, 'appt_cancelled', params(), 'high');
        return;
      }
      if (before.status === 'cancelled' && after.status === 'scheduled') {
        ctx.notify(after.patient_id, 'appt_restored', params());
        return;
      }
      if (after.status === 'scheduled' && (before.start !== after.start || before.end !== after.end)) {
        ctx.notify(after.patient_id, 'appt_moved', { ...params(), old_start: before.start });
      }
    },
    audience: pair,
  },

  // ---------------------------------------------------------------------------
  // Notes both sides add to one appointment. A doctor's note can be private.
  appointment_notes: {
    scope: { appointment_id: F.ref(), doctor_id: F.ref(), patient_id: F.ref(), author_id: F.ref() },
    server: { author_kind: F.oneOf(['doctor', 'patient'], 'doctor') },
    fields: {
      body: F.text(4000),
      private: F.bool(0),
    },
    pull: doctorPatientPull,
    redact: (user, row) => isPatient(user) && row.private === 1 && row.author_id !== user.id,
    create: (db, user, data) => {
      if (typeof data.appointment_id !== 'string') return null;
      const appt = db.prepare('SELECT * FROM appointments WHERE id = ? AND is_deleted = 0').get(data.appointment_id);
      if (!appt) return { status: 'invalid' };
      if (isDoctor(user) && appt.doctor_id !== user.id) return null;
      if (isPatient(user) && (appt.patient_id !== user.id || !activeLink(db, appt.doctor_id, user.id))) return null;
      return {
        scope: { appointment_id: appt.id, doctor_id: appt.doctor_id, patient_id: appt.patient_id, author_id: user.id },
        server: { author_kind: user.kind },
      };
    },
    writable: (_db, user, row) => (row.author_id === user.id ? (isDoctor(user) ? ['body', 'private'] : ['body']) : null),
    deletable: (user, row) => row.author_id === user.id,
    validate: (_db, _user, _before, after) => after.is_deleted === 1 || after.body.trim() !== '',
    afterWrite: (ctx, before, after) => {
      if (before || after.private || after.is_deleted) return;
      const { db } = ctx;
      const appt = db.prepare('SELECT start, title FROM appointments WHERE id = ?').get(after.appointment_id);
      const toDoctor = after.author_kind === 'patient';
      ctx.notify(toDoctor ? after.doctor_id : after.patient_id, 'appt_note', {
        appointment_id: after.appointment_id,
        doctor_id: after.doctor_id,
        patient_id: after.patient_id,
        author_name: toDoctor ? patientName(db, after.patient_id) : doctorName(db, after.doctor_id),
        start: appt?.start || '',
        title: appt?.title || '',
        excerpt: after.body.slice(0, 140),
      });
    },
    audience: pair,
  },

  // ---------------------------------------------------------------------------
  // The doctor's clinical notes about a patient; private unless shared.
  patient_notes: {
    scope: { doctor_id: F.ref(), patient_id: F.ref() },
    server: {},
    fields: {
      title: F.text(200),
      body: F.text(20000),
      note_date: F.date(),
      shared: F.bool(0),
      pinned: F.bool(0),
      appointment_id: F.ref(),
    },
    pull: doctorPatientPull,
    redact: (user, row) => isPatient(user) && row.shared !== 1,
    create: doctorCreatesForPatient,
    writable: (_db, user, row) => (ownerDoctor(user, row) ? Object.keys(TABLES.patient_notes.fields) : null),
    deletable: ownerDoctor,
    afterWrite: (ctx, before, after) => {
      if (after.is_deleted || after.shared !== 1 || (before && before.shared === 1)) return;
      ctx.notify(after.patient_id, 'note_shared', {
        doctor_id: after.doctor_id,
        patient_id: after.patient_id,
        doctor_name: doctorName(ctx.db, after.doctor_id),
        // A note without a title is announced by its first words.
        title: after.title || after.body.replace(/\s+/g, ' ').trim().slice(0, 80),
      });
    },
    audience: pair,
  },

  // ---------------------------------------------------------------------------
  treatment_plans: {
    scope: { doctor_id: F.ref(), patient_id: F.ref() },
    server: {},
    fields: {
      title: F.text(200),
      description: F.text(4000),
      status: F.oneOf(['planned', 'in_progress', 'completed', 'cancelled'], 'planned'),
      start_date: F.date(),
      end_date: F.date(),
      shared: F.bool(1),
    },
    pull: doctorPatientPull,
    redact: (user, row) => isPatient(user) && row.shared !== 1,
    create: doctorCreatesForPatient,
    writable: (_db, user, row) => (ownerDoctor(user, row) ? Object.keys(TABLES.treatment_plans.fields) : null),
    deletable: ownerDoctor,
    validate: (_db, _user, _before, after) => after.is_deleted === 1 || after.title.trim() !== '',
    afterWrite: (ctx, before, after) => {
      // Items carry a copy of the plan's sharing, so the patient's devices
      // learn about a change of it through the items too.
      if (before && before.shared !== after.shared) {
        ctx.touch('treatment_items', 'plan_id = ?', [after.id], { plan_shared: after.shared });
      }
      if (!before && after.shared === 1 && !after.is_deleted) {
        ctx.notify(after.patient_id, 'plan_created', {
          doctor_id: after.doctor_id,
          patient_id: after.patient_id,
          doctor_name: doctorName(ctx.db, after.doctor_id),
          title: after.title,
        });
      }
    },
    audience: pair,
  },

  // ---------------------------------------------------------------------------
  treatment_items: {
    scope: { plan_id: F.ref(), doctor_id: F.ref(), patient_id: F.ref() },
    server: { plan_shared: F.bool(1) },
    fields: {
      title: F.text(200),
      detail: F.text(2000),
      status: F.oneOf(['planned', 'done', 'cancelled'], 'planned'),
      done_date: F.date(),
      sort_order: F.int(0, 100000, 0),
    },
    pull: doctorPatientPull,
    redact: (user, row) => isPatient(user) && row.plan_shared !== 1,
    create: (db, user, data) => {
      if (!isDoctor(user) || typeof data.plan_id !== 'string') return null;
      const plan = db.prepare('SELECT * FROM treatment_plans WHERE id = ? AND is_deleted = 0').get(data.plan_id);
      if (!plan) return { status: 'invalid' };
      if (plan.doctor_id !== user.id) return null;
      return { scope: { plan_id: plan.id, doctor_id: plan.doctor_id, patient_id: plan.patient_id }, server: { plan_shared: plan.shared } };
    },
    writable: (_db, user, row) => (ownerDoctor(user, row) ? Object.keys(TABLES.treatment_items.fields) : null),
    deletable: ownerDoctor,
    validate: (_db, _user, _before, after) => after.is_deleted === 1 || after.title.trim() !== '',
    audience: pair,
  },

  // ---------------------------------------------------------------------------
  payment_plans: {
    scope: { doctor_id: F.ref(), patient_id: F.ref() },
    server: {},
    fields: {
      title: F.text(200),
      treatment_plan_id: F.ref(),
      currency: F.oneOf(CURRENCIES, 'TRY'),
      total: F.money(),
      down_payment: F.money(),
      down_payment_date: F.date(),
      installments: F.int(0, 240, 0),
      first_due_date: F.date(),
      notes: F.text(2000),
      status: F.oneOf(['active', 'completed', 'cancelled'], 'active'),
    },
    pull: doctorPatientPull,
    create: doctorCreatesForPatient,
    writable: (_db, user, row) => (ownerDoctor(user, row) ? Object.keys(TABLES.payment_plans.fields) : null),
    deletable: ownerDoctor,
    validate: (_db, _user, _before, after) => after.is_deleted === 1 || (after.down_payment <= after.total && after.title.trim() !== ''),
    afterWrite: (ctx, before, after) => {
      if (before || after.is_deleted) return;
      ctx.notify(after.patient_id, 'payplan_created', {
        doctor_id: after.doctor_id,
        patient_id: after.patient_id,
        doctor_name: doctorName(ctx.db, after.doctor_id),
        title: after.title,
        amount: after.total,
        currency: after.currency,
      });
    },
    audience: pair,
  },

  // ---------------------------------------------------------------------------
  // One scheduled payment of a plan: the initial (down) payment or an installment.
  payments: {
    scope: { plan_id: F.ref(), doctor_id: F.ref(), patient_id: F.ref() },
    server: {},
    fields: {
      idx: F.int(0, 1000, 0),
      kind: F.oneOf(['down', 'installment', 'extra'], 'installment'),
      due_date: F.date(),
      amount: F.money(),
      status: F.oneOf(['due', 'paid'], 'due'),
      paid_at: F.date(),
      method: F.oneOf(['', 'cash', 'card', 'transfer', 'other'], ''),
      note: F.text(500),
    },
    pull: doctorPatientPull,
    create: (db, user, data) => {
      if (!isDoctor(user) || typeof data.plan_id !== 'string') return null;
      const plan = db.prepare('SELECT * FROM payment_plans WHERE id = ? AND is_deleted = 0').get(data.plan_id);
      if (!plan) return { status: 'invalid' };
      if (plan.doctor_id !== user.id) return null;
      return { scope: { plan_id: plan.id, doctor_id: plan.doctor_id, patient_id: plan.patient_id } };
    },
    writable: (_db, user, row) => (ownerDoctor(user, row) ? Object.keys(TABLES.payments.fields) : null),
    deletable: ownerDoctor,
    afterWrite: (ctx, before, after) => {
      if (!before || after.is_deleted || before.status === 'paid' || after.status !== 'paid') return;
      const plan = ctx.db.prepare('SELECT title, currency FROM payment_plans WHERE id = ?').get(after.plan_id);
      ctx.notify(after.patient_id, 'payment_received', {
        doctor_id: after.doctor_id,
        patient_id: after.patient_id,
        doctor_name: doctorName(ctx.db, after.doctor_id),
        title: plan?.title || '',
        amount: after.amount,
        currency: plan?.currency || 'TRY',
        due_date: after.due_date,
      });
    },
    audience: pair,
  },

  // ---------------------------------------------------------------------------
  // In-app notifications. Created by the server; the recipient marks them read.
  notifications: {
    scope: { recipient_id: F.ref() },
    server: {
      kind: F.text(40),
      params: F.json(8000),
      priority: F.oneOf(['normal', 'high'], 'normal'),
      actor_id: F.ref(),
    },
    fields: { read_at: F.iso() },
    pull: (user) => ['recipient_id = ?', [user.id]],
    create: () => null,
    writable: (_db, user, row) => (row.recipient_id === user.id ? ['read_at'] : null),
    deletable: (user, row) => row.recipient_id === user.id,
    audience: (_db, row) => [row.recipient_id],
  },
};

const TABLE_NAMES = Object.keys(TABLES);

/** Extra indexes per table (beyond seq), for the pull queries. */
const INDEXES = {
  links: ['doctor_id', 'patient_id'],
  clinics: ['doctor_id'],
  appointments: ['doctor_id', 'patient_id'],
  appointment_notes: ['doctor_id', 'patient_id', 'appointment_id'],
  patient_notes: ['doctor_id', 'patient_id'],
  treatment_plans: ['doctor_id', 'patient_id'],
  treatment_items: ['doctor_id', 'patient_id', 'plan_id'],
  payment_plans: ['doctor_id', 'patient_id'],
  payments: ['doctor_id', 'patient_id', 'plan_id'],
  notifications: ['recipient_id'],
};

module.exports = { TABLES, TABLE_NAMES, INDEXES, activeLink, activePatientsOf, activeDoctorsOf, linkedPatientsOf, CURRENCIES };
