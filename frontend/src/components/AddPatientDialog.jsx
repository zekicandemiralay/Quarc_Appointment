import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Button, ClinicDot, Input, Modal, PickerField, PopupList, Segmented } from './ui';
import Icon from './Icons';
import { ActivationCard } from './Qr';
import { api, isNetworkError } from '../lib/api';
import { syncNow } from '../lib/sync';
import { suggestUsername, USERNAME_RE } from '../lib/people';
import { useClinics, useMe } from '../lib/hooks';
import { errorText as anyErrorText } from '../lib/errors';

/**
 * Doctor adds a patient: either a NEW account (doctor picks the username, gets
 * a QR + code to hand over), or an EXISTING patient by username (they approve
 * the request in their own app).
 */
export default function AddPatientDialog({ open, onClose }) {
  const { t } = useTranslation();
  const [mode, setMode] = useState('new');
  useEffect(() => {
    if (open) setMode('new');
  }, [open]);
  return (
    <Modal open={open} onClose={onClose} title={t('patients.add')}>
      <Segmented
        className="mb-5 w-full"
        value={mode}
        onChange={setMode}
        options={[
          { value: 'new', label: t('patients.newAccount'), icon: 'user-plus' },
          { value: 'existing', label: t('patients.existingAccount'), icon: 'link' },
        ]}
      />
      {mode === 'new' ? <NewPatient onClose={onClose} /> : <ExistingPatient onClose={onClose} />}
    </Modal>
  );
}

function errorText(t, e) {
  if (isNetworkError(e)) return t('patients.needsConnection');
  if (e.code === 'taken') return t('patients.taken');
  if (e.code === 'invalid_username') return t('patients.invalidUsername');
  if (e.code === 'not_found') return t('patients.notFound');
  if (e.code === 'already_linked') return t('patients.alreadyLinked');
  if (e.code === 'already_requested') return t('patients.alreadyRequested');
  return anyErrorText(t, e);
}

function NewPatient({ onClose }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const me = useMe();
  const clinics = useClinics(me?.id);
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const [username, setUsername] = useState('');
  const [touched, setTouched] = useState(false);
  const [avail, setAvail] = useState(null); // null | 'checking' | 'ok' | 'taken' | 'invalid'
  const [clinicId, setClinicId] = useState(null);
  const [picker, setPicker] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState(null);

  useEffect(() => {
    if (clinicId == null && clinics.length === 1) setClinicId(clinics[0].id);
  }, [clinics, clinicId]);

  // Suggest a username from the name until the doctor types their own.
  useEffect(() => {
    if (!touched) setUsername(suggestUsername(first, last));
  }, [first, last, touched]);

  // Availability, checked shortly after typing stops.
  useEffect(() => {
    const u = username.trim().toLowerCase();
    if (!u) return setAvail(null);
    if (!USERNAME_RE.test(u)) return setAvail('invalid');
    setAvail('checking');
    const timer = setTimeout(async () => {
      try {
        const r = await api(`/api/doctor/username?u=${encodeURIComponent(u)}`);
        setAvail(r.available ? 'ok' : r.valid ? 'taken' : 'invalid');
      } catch {
        setAvail(null);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [username]);

  async function create(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api('/api/doctor/patients', {
        method: 'POST',
        body: { username: username.trim(), first_name: first.trim(), last_name: last.trim(), clinic_id: clinicId },
      });
      setCreated(r);
      syncNow();
    } catch (err) {
      setError(errorText(t, err));
    } finally {
      setBusy(false);
    }
  }

  if (created) {
    const name = [first, last].filter(Boolean).join(' ') || created.activation.username;
    return (
      <div>
        <div className="mb-4 flex items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-200">
          <Icon name="check-circle" size={18} />
          {t('patients.created', { name })}
        </div>
        <ActivationCard activation={created.activation} name={name} />
        <div className="mt-6 flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={onClose}>
            {t('common.done')}
          </Button>
          <Button
            className="flex-1"
            onClick={() => {
              onClose();
              navigate(`/patients/${created.patient_id}`);
            }}
          >
            {t('patients.openPatient')}
          </Button>
        </div>
      </div>
    );
  }

  const clinic = clinics.find((c) => c.id === clinicId);
  const availHint = {
    checking: [t('patients.checking'), 'text-neutral-500'],
    ok: [t('patients.available'), 'text-emerald-600'],
    taken: [t('patients.taken'), 'text-rose-600'],
    invalid: [t('patients.invalidUsername'), 'text-rose-600'],
  }[avail];

  return (
    <form onSubmit={create} className="flex flex-col gap-4">
      <p className="text-sm text-neutral-500">{t('patients.newIntro')}</p>
      <div className="grid grid-cols-2 gap-3">
        <Input label={t('profile.firstName')} optional value={first} onChange={(e) => setFirst(e.target.value)} autoFocus />
        <Input label={t('profile.lastName')} optional value={last} onChange={(e) => setLast(e.target.value)} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Input
          label={t('auth.username')}
          value={username}
          onChange={(e) => {
            setTouched(true);
            setUsername(e.target.value.toLowerCase().replace(/\s/g, ''));
          }}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          inputClassName="font-mono"
        />
        {availHint ? <p className={`text-xs ${availHint[1]}`}>{availHint[0]}</p> : <p className="text-xs text-neutral-500">{t('patients.usernameRules')}</p>}
      </div>
      <PickerField
        label={t('appt.clinic')}
        optional
        placeholder={clinics.length ? t('editor.pickClinic') : t('editor.noClinicsYet')}
        display={clinic?.name}
        leading={clinic ? <ClinicDot color={clinic.color} /> : <Icon name="clinic" size={18} className="text-neutral-400" />}
        onOpen={() => clinics.length && setPicker(true)}
        hint={t('patients.clinicHint')}
      />
      <PopupList
        open={picker}
        onClose={() => setPicker(false)}
        title={t('editor.pickClinic')}
        value={clinicId}
        onPick={setClinicId}
        items={clinics.map((c) => ({ value: c.id, label: c.name, sub: c.address, leading: <ClinicDot color={c.color} size={14} /> }))}
      />
      {error && <p className="rounded-xl bg-rose-50 px-3 py-2.5 text-sm text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">{error}</p>}
      <Button type="submit" size="lg" icon="qr" busy={busy} disabled={avail !== 'ok'}>
        {t('patients.createAndQr')}
      </Button>
    </form>
  );
}

function ExistingPatient({ onClose }) {
  const { t } = useTranslation();
  const [username, setUsername] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);

  async function request(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/api/doctor/links', { method: 'POST', body: { username: username.trim() } });
      setSent(true);
      syncNow();
    } catch (err) {
      setError(errorText(t, err));
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <div className="flex flex-col items-center gap-3 py-4 text-center">
        <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-accent-soft text-accent">
          <Icon name="send" size={26} />
        </span>
        <p className="font-semibold">{t('patients.requestSent')}</p>
        <p className="max-w-xs text-sm text-neutral-500">{t('patients.requestSentText', { username })}</p>
        <Button className="mt-2" onClick={onClose}>
          {t('common.done')}
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={request} className="flex flex-col gap-4">
      <p className="text-sm text-neutral-500">{t('patients.existingIntro')}</p>
      <Input
        label={t('patients.theirUsername')}
        value={username}
        onChange={(e) => setUsername(e.target.value)}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        inputClassName="font-mono"
        autoFocus
      />
      {error && <p className="rounded-xl bg-rose-50 px-3 py-2.5 text-sm text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">{error}</p>}
      <Button type="submit" size="lg" icon="send" busy={busy} disabled={!username.trim()}>
        {t('patients.sendRequest')}
      </Button>
    </form>
  );
}
