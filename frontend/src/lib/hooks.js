import { useEffect, useState } from 'react';
import { startOfDay } from 'date-fns';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './db';
import { doctorName, patientName } from './people';
import useAuthStore from '../store/authStore';

// Live views of the local database: components re-render whenever the rows
// they read change — after a local edit or after a sync brought news.

const live = (r) => r && !r.is_deleted;
const EMPTY = [];
const EMPTY_MAP = new Map();

export const useMe = () => useAuthStore((s) => s.user);

/**
 * Midnight today — and a new value once the day changes. The desktop app
 * stays open in the tray for days; a value computed once would keep showing
 * yesterday's "today".
 */
export function useToday() {
  const [today, setToday] = useState(() => startOfDay(new Date()));
  useEffect(() => {
    const check = () =>
      setToday((cur) => {
        const d = startOfDay(new Date());
        return d.getTime() === cur.getTime() ? cur : d;
      });
    // Timers sleep with the computer: also check when the app is shown again.
    const timer = setInterval(check, 60000);
    const onVisible = () => document.visibilityState === 'visible' && check();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', check);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', check);
    };
  }, []);
  return today;
}

/** Every profile and clinic this device knows, by id — for showing names next to appointments etc. */
export function useDirectory() {
  return useLiveQuery(
    async () => {
      const [doctors, patients, clinics, links] = await Promise.all([
        db.doctor_profiles.toArray(),
        db.patient_profiles.toArray(),
        db.clinics.toArray(),
        db.links.toArray(),
      ]);
      const linkByPatient = new Map(links.filter(live).map((l) => [l.patient_id, l]));
      return {
        doctors: new Map(doctors.map((d) => [d.id, d])),
        patients: new Map(patients.map((p) => [p.id, p])),
        clinics: new Map(clinics.map((c) => [c.id, c])),
        doctorName: (id) => doctorName(doctors.find((d) => d.id === id), '—'),
        patientName: (id) => patientName(patients.find((p) => p.id === id), linkByPatient.get(id)?.patient_username || '—'),
      };
    },
    [],
    { doctors: EMPTY_MAP, patients: EMPTY_MAP, clinics: EMPTY_MAP, doctorName: () => '', patientName: () => '' }
  );
}

// ---- doctor side ------------------------------------------------------------------------

/** The doctor's patients: [{ link, profile, name }] (all link states), sorted by name. */
export function usePatients() {
  const me = useMe();
  return useLiveQuery(
    async () => {
      if (!me) return [];
      const links = (await db.links.where('doctor_id').equals(me.id).toArray()).filter(live);
      const profiles = await db.patient_profiles.bulkGet(links.map((l) => l.patient_id));
      return links
        .map((link, i) => {
          const profile = live(profiles[i]) ? profiles[i] : null;
          return { link, profile, name: patientName(profile, link.patient_username) };
        })
        .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
    },
    [me?.id],
    EMPTY
  );
}

export function usePatient(patientId) {
  const me = useMe();
  return useLiveQuery(
    async () => {
      if (!me || !patientId) return null;
      const link = (await db.links.where('patient_id').equals(patientId).toArray()).find((l) => live(l) && l.doctor_id === me.id);
      const profile = await db.patient_profiles.get(patientId);
      return { link: link || null, profile: live(profile) ? profile : null, name: patientName(profile, link?.patient_username || '') };
    },
    [me?.id, patientId],
    undefined
  );
}

export function useClinics(doctorId) {
  return useLiveQuery(
    async () => {
      if (!doctorId) return [];
      const list = (await db.clinics.where('doctor_id').equals(doctorId).toArray()).filter(live);
      return list.sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'tr'));
    },
    [doctorId],
    EMPTY
  );
}

// ---- patient side ---------------------------------------------------------------------

/** The patient's doctors: [{ link, profile, name, clinic }] for active links; requests separately. */
export function useMyDoctors() {
  const me = useMe();
  return useLiveQuery(
    async () => {
      if (!me) return { doctors: [], requests: [] };
      const links = (await db.links.where('patient_id').equals(me.id).toArray()).filter(live);
      const profiles = await db.doctor_profiles.bulkGet(links.map((l) => l.doctor_id));
      const clinics = await db.clinics.bulkGet(links.map((l) => l.clinic_id || '-'));
      const rows = links.map((link, i) => ({
        link,
        profile: profiles[i] || null,
        name: doctorName(profiles[i], '—'),
        clinic: live(clinics[i]) ? clinics[i] : null,
      }));
      return {
        doctors: rows.filter((r) => r.link.status === 'active').sort((a, b) => a.link.created_at.localeCompare(b.link.created_at)),
        requests: rows.filter((r) => r.link.status === 'pending'),
      };
    },
    [me?.id],
    { doctors: EMPTY, requests: EMPTY }
  );
}

// ---- appointments --------------------------------------------------------------------------

/**
 * Appointments starting in [from, to) (Dates), not deleted, cancelled included.
 * Optional filters: patientId, doctorId.
 */
export function useAppointments(from, to, { patientId, doctorId } = {}) {
  const fromIso = from?.toISOString();
  const toIso = to?.toISOString();
  return useLiveQuery(
    async () => {
      if (!fromIso || !toIso) return [];
      const list = await db.appointments.where('start').between(fromIso, toIso, true, false).toArray();
      return list
        .filter((a) => live(a) && a.start && (!patientId || a.patient_id === patientId) && (!doctorId || a.doctor_id === doctorId))
        .sort((a, b) => a.start.localeCompare(b.start));
    },
    [fromIso, toIso, patientId, doctorId],
    EMPTY
  );
}

/** All appointments of one patient (newest first), optionally with one doctor. */
export function usePatientAppointments(patientId, doctorId) {
  return useLiveQuery(
    async () => {
      if (!patientId) return [];
      const list = await db.appointments.where('patient_id').equals(patientId).toArray();
      return list.filter((a) => live(a) && (!doctorId || a.doctor_id === doctorId)).sort((a, b) => b.start.localeCompare(a.start));
    },
    [patientId, doctorId],
    EMPTY
  );
}

export function useAppointment(id) {
  return useLiveQuery(async () => (id ? (await db.appointments.get(id)) || null : null), [id], undefined);
}

export function useAppointmentNotes(appointmentId) {
  return useLiveQuery(
    async () => {
      if (!appointmentId) return [];
      const list = await db.appointment_notes.where('appointment_id').equals(appointmentId).toArray();
      return list.filter(live).sort((a, b) => a.created_at.localeCompare(b.created_at));
    },
    [appointmentId],
    EMPTY
  );
}

/** Note counts per appointment id, for the little badges on appointment cards. */
export function useNoteCounts() {
  return useLiveQuery(
    async () => {
      const m = new Map();
      for (const n of await db.appointment_notes.toArray()) if (live(n)) m.set(n.appointment_id, (m.get(n.appointment_id) || 0) + 1);
      return m;
    },
    [],
    EMPTY_MAP
  );
}

// ---- records ----------------------------------------------------------------------------

function byPatient(table, patientId, doctorId, sort) {
  return async () => {
    if (!patientId) return [];
    const list = await db[table].where('patient_id').equals(patientId).toArray();
    return list.filter((r) => live(r) && (!doctorId || r.doctor_id === doctorId)).sort(sort);
  };
}

export function usePatientNotes(patientId, doctorId) {
  return useLiveQuery(
    byPatient('patient_notes', patientId, doctorId, (a, b) => b.pinned - a.pinned || (b.note_date || b.created_at).localeCompare(a.note_date || a.created_at)),
    [patientId, doctorId],
    EMPTY
  );
}

/** Treatment plans with their items: [{ plan, items }] */
export function useTreatmentPlans(patientId, doctorId) {
  return useLiveQuery(
    async () => {
      const plans = await byPatient('treatment_plans', patientId, doctorId, (a, b) => b.created_at.localeCompare(a.created_at))();
      const out = [];
      for (const plan of plans) {
        const items = (await db.treatment_items.where('plan_id').equals(plan.id).toArray())
          .filter(live)
          .sort((a, b) => a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at));
        out.push({ plan, items });
      }
      return out;
    },
    [patientId, doctorId],
    EMPTY
  );
}

/** Payment plans with their payments: [{ plan, payments }] */
export function usePaymentPlans(patientId, doctorId) {
  return useLiveQuery(
    async () => {
      const plans = await byPatient('payment_plans', patientId, doctorId, (a, b) => b.created_at.localeCompare(a.created_at))();
      const out = [];
      for (const plan of plans) {
        const payments = (await db.payments.where('plan_id').equals(plan.id).toArray()).filter(live);
        out.push({ plan, payments });
      }
      return out;
    },
    [patientId, doctorId],
    EMPTY
  );
}

/** Every unpaid payment this device knows (doctor: all patients; patient: own), for overviews. */
export function useOpenPayments() {
  return useLiveQuery(
    async () => {
      const [plans, payments] = await Promise.all([db.payment_plans.toArray(), db.payments.toArray()]);
      const planById = new Map(plans.filter((p) => live(p) && p.status !== 'cancelled').map((p) => [p.id, p]));
      return payments
        .filter((p) => live(p) && p.status !== 'paid' && planById.has(p.plan_id))
        .map((p) => ({ ...p, plan: planById.get(p.plan_id) }))
        .sort((a, b) => (a.due_date || '').localeCompare(b.due_date || ''));
    },
    [],
    EMPTY
  );
}

// ---- notifications ------------------------------------------------------------------------

export function useNotifications() {
  return useLiveQuery(
    async () => (await db.notifications.toArray()).filter((n) => live(n) && n.kind).sort((a, b) => b.created_at.localeCompare(a.created_at)),
    [],
    EMPTY
  );
}

export function useUnreadCount() {
  return useLiveQuery(async () => (await db.notifications.toArray()).filter((n) => live(n) && n.kind && !n.read_at).length, [], 0);
}

export function useOutboxCount() {
  return useLiveQuery(() => db.outbox.count(), [], 0);
}
