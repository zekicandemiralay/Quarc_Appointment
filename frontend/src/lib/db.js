import Dexie from 'dexie';

// The device's local, offline copy of everything this account may see. The UI
// only ever reads and writes THIS database; lib/sync.js mirrors it with the
// server whenever there is a connection.
//
//   <synced tables>  copies of the server rows, including tombstones
//                    (is_deleted = 1), with fts = per-field edit times
//   outbox           one pending mutation per row ('table:id'): the fields
//                    changed here and not yet confirmed by the server, each
//                    with its edit time; n keeps creation order (parents
//                    before children)
//   meta             sync cursor, server epoch, owning account, ...
//   weather          cached forecasts (not synced), so weather shows offline

export const SYNC_TABLES = [
  'doctor_profiles',
  'patient_profiles',
  'links',
  'clinics',
  'appointments',
  'appointment_notes',
  'patient_notes',
  'treatment_plans',
  'treatment_items',
  'payment_plans',
  'payments',
  'notifications',
];

/** Columns a row is created with that can never change afterwards. */
export const SCOPE = {
  clinics: ['doctor_id'],
  appointments: ['doctor_id', 'patient_id'],
  appointment_notes: ['appointment_id', 'doctor_id', 'patient_id', 'author_id'],
  patient_notes: ['doctor_id', 'patient_id'],
  treatment_plans: ['doctor_id', 'patient_id'],
  treatment_items: ['plan_id', 'doctor_id', 'patient_id'],
  payment_plans: ['doctor_id', 'patient_id'],
  payments: ['plan_id', 'doctor_id', 'patient_id'],
};

export const db = new Dexie('quarc-appointment');

db.version(1).stores({
  doctor_profiles: 'id',
  patient_profiles: 'id',
  links: 'id, doctor_id, patient_id',
  clinics: 'id, doctor_id',
  appointments: 'id, doctor_id, patient_id, start',
  appointment_notes: 'id, appointment_id',
  patient_notes: 'id, patient_id, doctor_id',
  treatment_plans: 'id, patient_id, doctor_id',
  treatment_items: 'id, plan_id',
  payment_plans: 'id, patient_id, doctor_id',
  payments: 'id, plan_id, patient_id',
  notifications: 'id, created_at',
  outbox: 'key, n',
  meta: 'key',
  weather: 'key',
});

export async function getMeta(key, fallback = null) {
  const row = await db.meta.get(key);
  return row ? row.value : fallback;
}

export function setMeta(key, value) {
  return db.meta.put({ key, value });
}

export async function clearSynced() {
  await Promise.all(SYNC_TABLES.map((t) => db[t].clear()));
}

export async function clearLocalData() {
  await Promise.all([...SYNC_TABLES.map((t) => db[t].clear()), db.outbox.clear(), db.meta.clear()]);
}
