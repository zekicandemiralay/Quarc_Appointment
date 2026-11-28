import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../lib/db';
import { useClinics, useMe, useMyDoctors } from '../lib/hooks';
import { saveClinic, saveProfile, updateRow } from '../lib/data';
import { toast } from '../store/uiStore';
import ProfileForm, { PhotoPicker } from '../components/ProfileForm';
import { Avatar, Button, Card, ClinicDot, Input, PickerField, PopupList, Select, Spinner } from '../components/ui';
import Icon from '../components/Icons';
import { CURRENCIES } from '../lib/money';
import { useSyncStore } from '../lib/sync';
import { setupDone } from '../store/setupStore';
import { serverIso } from '../lib/clock';

/** First run after activation: the account fills in who they are. */
export default function Setup() {
  const me = useMe();
  return me?.kind === 'doctor' ? <DoctorSetup /> : <PatientSetup />;
}

function Frame({ title, intro, children }) {
  return (
    <div className="min-h-full bg-gradient-to-b from-teal-50 to-white pb-16 dark:from-neutral-950 dark:to-neutral-950">
      <div className="mx-auto max-w-2xl px-4 pt-8" style={{ paddingTop: 'calc(2rem + env(safe-area-inset-top))' }}>
        <div className="mb-6 flex items-center gap-3">
          <img src="/logo.png" alt="" className="h-12 w-12 rounded-2xl shadow-soft" />
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
            <p className="text-sm text-neutral-500">{intro}</p>
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}

function Waiting() {
  const { t } = useTranslation();
  const status = useSyncStore((s) => s.status);
  return (
    <div className="flex min-h-full flex-col items-center justify-center gap-3 p-8 text-center text-neutral-500">
      <Spinner size={28} className="text-accent" />
      {status === 'offline' || status === 'error' ? t('setup.waitingOffline') : t('setup.loading')}
    </div>
  );
}

function PatientSetup() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const me = useMe();
  const profile = useLiveQuery(() => db.patient_profiles.get(me.id), [me.id], undefined);
  const { doctors } = useMyDoctors();
  const creator = doctors.find((d) => d.link.created_by_doctor) || doctors[0];
  const clinics = useClinics(creator?.link.doctor_id);
  const [picker, setPicker] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!profile) return <Waiting />;

  const clinic = clinics.find((c) => c.id === creator?.link.clinic_id);

  async function save(changed) {
    setBusy(true);
    await saveProfile('patient', me.id, { ...changed, completed_at: serverIso() });
    setBusy(false);
    toast(t('setup.done'), { kind: 'success' });
    setupDone();
    navigate('/', { replace: true });
  }

  return (
    <Frame title={t('setup.welcome', { username: me.username })} intro={t('setup.patientIntro')}>
      {creator && (
        <Card className="mb-5 p-4">
          <div className="flex items-center gap-3">
            <Avatar name={creator.name} photo={creator.profile?.photo} size={48} />
            <div className="min-w-0">
              <p className="text-xs font-medium uppercase tracking-wide text-neutral-500">{t('setup.createdBy')}</p>
              <p className="truncate text-lg font-semibold">{creator.name}</p>
              {creator.profile?.specialty && <p className="truncate text-sm text-neutral-500">{creator.profile.specialty}</p>}
            </div>
          </div>
          <PickerField
            className="mt-4"
            label={t('setup.whichClinic')}
            placeholder={clinics.length ? t('setup.pickClinic') : t('setup.noClinics')}
            display={clinic?.name}
            leading={clinic ? <ClinicDot color={clinic.color} /> : <Icon name="clinic" size={18} className="text-neutral-400" />}
            onOpen={() => clinics.length && setPicker(true)}
          />
          <PopupList
            open={picker}
            onClose={() => setPicker(false)}
            title={t('setup.whichClinic')}
            value={creator.link.clinic_id}
            onPick={(v) => updateRow('links', creator.link.id, { clinic_id: v })}
            items={clinics.map((c) => ({ value: c.id, label: c.name, sub: c.address, leading: <ClinicDot color={c.color} size={14} /> }))}
          />
        </Card>
      )}
      <Card className="p-4 sm:p-6">
        <ProfileForm profile={profile} onSave={save} busy={busy} saveLabel={t('setup.finish')} />
      </Card>
    </Frame>
  );
}

const TITLES = ['Dr.', 'Dt.', 'Uzm. Dr.', 'Op. Dr.', 'Doç. Dr.', 'Prof. Dr.', ''];

export function DoctorProfileFields({ v, set }) {
  const { t } = useTranslation();
  return (
    <div className="grid gap-3.5 sm:grid-cols-2">
      <Select label={t('profile.title')} value={v.title} onChange={set('title')}>
        {TITLES.map((x) => (
          <option key={x} value={x}>
            {x || t('profile.noTitle')}
          </option>
        ))}
      </Select>
      <Input label={t('profile.specialty')} optional value={v.specialty} onChange={set('specialty')} placeholder={t('profile.specialtyPh')} />
      <Input label={t('profile.firstName')} value={v.first_name} onChange={set('first_name')} />
      <Input label={t('profile.lastName')} value={v.last_name} onChange={set('last_name')} />
      <Input label={t('profile.phone')} optional type="tel" value={v.phone} onChange={set('phone')} />
      <Input label={t('profile.email')} optional type="email" value={v.email} onChange={set('email')} />
      <Select label={t('profile.currency')} value={v.currency} onChange={set('currency')} hint={t('profile.currencyHint')}>
        {CURRENCIES.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </Select>
    </div>
  );
}

function DoctorSetup() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const me = useMe();
  const profile = useLiveQuery(() => db.doctor_profiles.get(me.id), [me.id], undefined);
  const clinics = useClinics(me.id);
  if (!profile) return <Waiting />;
  const done = () => {
    setupDone();
    navigate('/', { replace: true });
  };
  return <DoctorSetupForm profile={profile} hasClinics={clinics.length > 0} onDone={done} me={me} t={t} />;
}

function DoctorSetupForm({ profile, hasClinics, onDone, me, t }) {
  const [v, setV] = useState({
    title: profile.title ?? 'Dr.',
    first_name: profile.first_name || '',
    last_name: profile.last_name || '',
    specialty: profile.specialty || '',
    phone: profile.phone || '',
    email: profile.email || '',
    currency: profile.currency || 'TRY',
    photo: profile.photo || '',
  });
  const [clinic, setClinic] = useState({ name: '', address: '' });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setV((s) => ({ ...s, [k]: e?.target ? e.target.value : e }));
  const ok = v.first_name.trim() && v.last_name.trim();

  async function save(e) {
    e.preventDefault();
    if (!ok) return;
    setBusy(true);
    const changed = Object.fromEntries(Object.entries(v).filter(([k, x]) => (profile[k] ?? '') !== x));
    if (Object.keys(changed).length) await saveProfile('doctor', me.id, changed);
    if (!hasClinics && clinic.name.trim()) await saveClinic(me.id, { name: clinic.name.trim(), address: clinic.address.trim(), color: '#0d9488', sort_order: 0 });
    setBusy(false);
    onDone();
  }

  const name = [v.title, v.first_name, v.last_name].filter(Boolean).join(' ');
  return (
    <Frame title={t('setup.welcomeDoctor')} intro={t('setup.doctorIntro')}>
      <form onSubmit={save} className="flex flex-col gap-5">
        <Card className="flex flex-col gap-5 p-4 sm:p-6">
          <PhotoPicker name={name} photo={v.photo} onChange={set('photo')} />
          <DoctorProfileFields v={v} set={set} />
        </Card>
        {!hasClinics && (
          <Card className="p-4 sm:p-6">
            <h2 className="mb-1 flex items-center gap-2 font-semibold">
              <Icon name="clinic" size={18} className="text-accent" />
              {t('setup.firstClinic')}
            </h2>
            <p className="mb-4 text-sm text-neutral-500">{t('setup.firstClinicHint')}</p>
            <div className="grid gap-3.5 sm:grid-cols-2">
              <Input label={t('clinics.name')} value={clinic.name} onChange={(e) => setClinic((c) => ({ ...c, name: e.target.value }))} placeholder={t('clinics.namePh')} />
              <Input label={t('clinics.address')} optional value={clinic.address} onChange={(e) => setClinic((c) => ({ ...c, address: e.target.value }))} />
            </div>
          </Card>
        )}
        <Button type="submit" size="lg" busy={busy} disabled={!ok} className="sm:self-end sm:px-8">
          {t('setup.finish')}
        </Button>
      </form>
    </Frame>
  );
}
