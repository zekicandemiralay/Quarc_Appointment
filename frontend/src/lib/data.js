import { db } from './db';
import { requestSync } from './sync';
import { buildSchedule } from './payments';
import { serverIso, serverNow } from './clock';

// ---- Writes ---------------------------------------------------------------------------
// Every write (1) changes the local row and (2) records the changed fields in
// the outbox, in ONE transaction — a crash can't leave a change applied
// locally but never uploaded — then (3) nudges the sync engine.

export const newId = () => (crypto.randomUUID ? crypto.randomUUID() : fallbackUuid());

function fallbackUuid() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

let lastN = 0;
const nextN = () => (lastN = Math.max(Date.now() * 1000, lastN + 1));
let lastTs = 0;
/**
 * Strictly increasing edit time, so two quick edits of a field keep their
 * order — on the server's clock (lib/clock.js), so a phone set wrong doesn't
 * win or lose merges it shouldn't.
 */
function stamp() {
  lastTs = Math.max(serverNow(), lastTs + 1);
  return new Date(lastTs).toISOString();
}

export async function write(table, id, patch) {
  const ts = stamp();
  const keys = Object.keys(patch);
  const pf = Object.fromEntries(keys.map((k) => [k, ts]));
  await db.transaction('rw', db[table], db.outbox, async () => {
    const cur = await db[table].get(id);
    const base = cur || { id, is_deleted: 0, created_at: ts, fts: {} };
    await db[table].put({ ...base, ...patch, fts: { ...(base.fts || {}), ...pf } });
    const key = `${table}:${id}`;
    const ob = await db.outbox.get(key);
    await db.outbox.put(
      ob
        ? { ...ob, fields: { ...ob.fields, ...patch }, fts: { ...ob.fts, ...pf } }
        : { key, table, id, n: nextN(), fields: { ...patch }, fts: pf }
    );
  });
  requestSync();
  return id;
}

/** New row. `fields` includes its scope (who it belongs to, e.g. patient_id). */
export function createRow(table, fields, id = newId()) {
  return write(table, id, { ...fields, created_at: serverIso() });
}

export const updateRow = (table, id, patch) => write(table, id, patch);
export const deleteRow = (table, id) => write(table, id, { is_deleted: 1 });

// ---- Domain helpers -------------------------------------------------------------------

export const saveProfile = (kind, id, patch) => write(kind === 'doctor' ? 'doctor_profiles' : 'patient_profiles', id, patch);

export function saveClinic(doctorId, clinic) {
  const { id, ...fields } = clinic;
  if (id) return updateRow('clinics', id, fields);
  return createRow('clinics', { doctor_id: doctorId, ...fields });
}

export function createAppointment(doctorId, a) {
  return createRow('appointments', { doctor_id: doctorId, status: 'scheduled', ...a });
}

export const cancelAppointment = (id, reason = '') => updateRow('appointments', id, { status: 'cancelled', cancel_reason: reason });

export function addAppointmentNote(me, appointment, body, isPrivate = false) {
  return createRow('appointment_notes', {
    appointment_id: appointment.id,
    doctor_id: appointment.doctor_id,
    patient_id: appointment.patient_id,
    author_id: me.id,
    author_kind: me.kind, // shown at once; the server sets its own copy
    body,
    private: isPrivate ? 1 : 0,
  });
}

export function savePatientNote(doctorId, patientId, note) {
  const { id, ...fields } = note;
  if (id) return updateRow('patient_notes', id, fields);
  return createRow('patient_notes', { doctor_id: doctorId, patient_id: patientId, ...fields });
}

export function saveTreatmentPlan(doctorId, patientId, plan) {
  const { id, ...fields } = plan;
  if (id) return updateRow('treatment_plans', id, fields);
  return createRow('treatment_plans', { doctor_id: doctorId, patient_id: patientId, ...fields });
}

export function saveTreatmentItem(plan, item) {
  const { id, ...fields } = item;
  if (id) return updateRow('treatment_items', id, fields);
  return createRow('treatment_items', { plan_id: plan.id, doctor_id: plan.doctor_id, patient_id: plan.patient_id, ...fields });
}

/**
 * A new payment plan with its schedule: the initial payment (if any) and one
 * installment per month. Amounts are minor units (kuruş / cents).
 */
export async function createPaymentPlan(doctorId, patientId, plan) {
  const planId = await createRow('payment_plans', { doctor_id: doctorId, patient_id: patientId, status: 'active', ...plan });
  const schedule = buildSchedule({
    total: plan.total,
    down: plan.down_payment,
    downDate: plan.down_payment_date,
    count: plan.installments,
    firstDue: plan.first_due_date,
  });
  for (const p of schedule) {
    await createRow('payments', { plan_id: planId, doctor_id: doctorId, patient_id: patientId, status: 'due', method: '', note: '', paid_at: '', ...p });
  }
  return planId;
}

/**
 * Re-plan a payment plan that has no recorded payments yet: the old schedule
 * is replaced by a new one for the new terms.
 */
export async function replanPaymentPlan(plan, payments, terms) {
  await updateRow('payment_plans', plan.id, terms);
  for (const p of payments) if (!p.is_deleted) await deleteRow('payments', p.id);
  const schedule = buildSchedule({
    total: terms.total,
    down: terms.down_payment,
    downDate: terms.down_payment_date,
    count: terms.installments,
    firstDue: terms.first_due_date,
  });
  for (const p of schedule) {
    await createRow('payments', { plan_id: plan.id, doctor_id: plan.doctor_id, patient_id: plan.patient_id, status: 'due', method: '', note: '', paid_at: '', ...p });
  }
}

export function addPayment(plan, payment) {
  return createRow('payments', { plan_id: plan.id, doctor_id: plan.doctor_id, patient_id: plan.patient_id, status: 'due', method: '', note: '', paid_at: '', ...payment });
}

export const markPaid = (id, { paid_at, method = '' }) => updateRow('payments', id, { status: 'paid', paid_at, method });
export const markUnpaid = (id) => updateRow('payments', id, { status: 'due', paid_at: '', method: '' });

export const markNotificationRead = (id) => updateRow('notifications', id, { read_at: serverIso() });

export async function markAllNotificationsRead() {
  const unread = (await db.notifications.toArray()).filter((n) => !n.is_deleted && !n.read_at);
  for (const n of unread) await markNotificationRead(n.id);
}
