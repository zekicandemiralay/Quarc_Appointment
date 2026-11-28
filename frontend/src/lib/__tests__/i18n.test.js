// Every key the code uses exists in both languages, and both files have the same keys.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import en from '../../i18n/en.json';
import tr from '../../i18n/tr.json';

const flat = (obj, prefix = '') =>
  Object.entries(obj).flatMap(([k, v]) => (v && typeof v === 'object' ? flat(v, `${prefix}${k}.`) : [`${prefix}${k}`]));

const SRC = path.resolve(__dirname, '../..');
function sources(dir = SRC) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) return d.name === '__tests__' ? [] : sources(p);
    return /\.(jsx?|mjs)$/.test(d.name) ? [p] : [];
  });
}

// Keys built at run time: family -> the members the code can produce.
const DYNAMIC = {
  'appt.status': ['scheduled', 'cancelled', 'completed', 'no_show'],
  'profile.genders': ['none', 'female', 'male', 'other'],
  'pay.status': ['active', 'completed', 'cancelled', 'overdue'],
  'pay.methods': ['cash', 'card', 'transfer', 'other'],
  'treatment.status': ['planned', 'in_progress', 'completed', 'cancelled'],
  'editor.types': ['examination', 'control', 'treatment', 'consultation', 'procedure', 'followUp'],
  'patient.tabs': ['overview', 'appointments', 'notes', 'treatment', 'payments'],
};
const NOTIF_KINDS = [
  'appt_created',
  'appt_cancelled_by_patient',
  'appt_cancelled_by_doctor',
  'appt_deleted',
  'appt_restored',
  'appt_moved',
  'appt_note',
  'note_shared',
  'plan_created',
  'payplan_created',
  'payment_received',
  'link_request',
  'link_accepted',
  'link_declined',
  'patient_activated',
];
// Keys chosen with a ternary inside t(...), which the scan below can't see.
const INDIRECT = [
  'auth.isDoctorAccount',
  'auth.isPatientAccount',
  'auth.switchToDoctor',
  'auth.switchToPatient',
  'activation.createdBy',
  'activation.createdByAdmin',
  'home.morning',
  'home.afternoon',
  'home.evening',
];

describe('translations', () => {
  const enKeys = new Set(flat(en));
  const trKeys = new Set(flat(tr));
  const has = (set, key) => set.has(key) || set.has(`${key}_one`) || set.has(`${key}_other`);

  it('en and tr have exactly the same keys', () => {
    expect([...enKeys].filter((k) => !trKeys.has(k))).toEqual([]);
    expect([...trKeys].filter((k) => !enKeys.has(k))).toEqual([]);
  });

  it('every key used in the code exists', () => {
    const used = new Set(INDIRECT);
    for (const file of sources()) {
      const text = fs.readFileSync(file, 'utf8');
      for (const m of text.matchAll(/\bt\(\s*'([a-zA-Z0-9_.]+)'/g)) used.add(m[1]);
    }
    for (const [family, members] of Object.entries(DYNAMIC)) for (const m of members) used.add(`${family}.${m}`);
    for (const k of NOTIF_KINDS) used.add(`notif.${k}.title`).add(`notif.${k}.body`);
    const missing = [...used].filter((k) => !has(enKeys, k) || !has(trKeys, k));
    expect(missing).toEqual([]);
  });

  it('plural keys come in pairs', () => {
    for (const k of enKeys) {
      if (k.endsWith('_one')) expect(enKeys.has(k.replace(/_one$/, '_other'))).toBe(true);
    }
  });

  it('placeholders match between languages', () => {
    const vars = (s) => [...String(s).matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort().join(',');
    const get = (obj, key) => key.split('.').reduce((o, k) => o?.[k], obj);
    const bad = [...enKeys].filter((k) => vars(get(en, k)) !== vars(get(tr, k)));
    expect(bad).toEqual([]);
  });
});
