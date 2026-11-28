import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams, useSearchParams } from 'react-router-dom';
import { PageHeader, Page } from '../../components/AppShell';
import { Avatar, Badge, Button, Card, ClinicDot, EmptyState, Modal, PopupList, SectionTitle, Spinner } from '../../components/ui';
import Icon from '../../components/Icons';
import ProfileForm from '../../components/ProfileForm';
import AppointmentCard from '../../components/AppointmentCard';
import ClinicalNotes from '../../components/ClinicalNotes';
import TreatmentPlans from '../../components/TreatmentPlans';
import PaymentPlans from '../../components/PaymentPlans';
import { ActivationCard } from '../../components/Qr';
import { useClinics, useDirectory, useMe, useNoteCounts, usePatient, usePatientAppointments } from '../../lib/hooks';
import { ageFrom } from '../../lib/people';
import { useFmt } from '../../lib/format';
import { saveProfile, updateRow } from '../../lib/data';
import { api } from '../../lib/api';
import { errorText } from '../../lib/errors';
import { recordView } from '../../lib/auditViews';
import { openExternal } from '../../lib/native';
import useUi, { ask, toast } from '../../store/uiStore';

const TABS = ['overview', 'appointments', 'notes', 'treatment', 'payments'];
const TAB_ICONS = { overview: 'user', appointments: 'calendar', notes: 'note', treatment: 'clipboard', payments: 'wallet' };

export default function PatientDetail() {
  const { id } = useParams();
  const { t } = useTranslation();
  const me = useMe();
  const data = usePatient(id);
  const [params, setParams] = useSearchParams();
  const tab = TABS.includes(params.get('tab')) ? params.get('tab') : 'overview';
  const openEditor = useUi((s) => s.openEditor);
  const visible = data?.link?.status === 'active';

  // KVKK access log: this doctor looked at this part of the record.
  useEffect(() => {
    if (visible) recordView(id, tab);
  }, [visible, id, tab]);

  if (data === undefined) {
    return (
      <div className="flex flex-1 items-center justify-center p-10">
        <Spinner className="text-accent" />
      </div>
    );
  }
  if (!data?.link || data.link.status !== 'active') {
    return (
      <>
        <PageHeader title={t('nav.patients')} back="/patients" />
        <EmptyState icon="users" title={t('patients.notYours')} />
      </>
    );
  }
  const { link, profile, name } = data;

  return (
    <>
      <PageHeader
        title={name}
        subtitle={`@${link.patient_username}`}
        back="/patients"
        actions={
          <Button size="sm" icon="plus" onClick={() => openEditor({ defaults: { patientId: id, clinicId: link.clinic_id } })}>
            <span className="hidden sm:inline">{t('calendar.new')}</span>
          </Button>
        }
      >
        <div className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-3 pb-2 [scrollbar-width:none] sm:px-5">
          {TABS.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setParams(k === 'overview' ? {} : { tab: k }, { replace: true })}
              className={`flex items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-medium transition ${
                tab === k ? 'bg-accent text-white' : 'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800'
              }`}
            >
              <Icon name={TAB_ICONS[k]} size={15} />
              {t(`patient.tabs.${k}`)}
            </button>
          ))}
        </div>
      </PageHeader>
      <Page>
        {tab === 'overview' && <Overview link={link} profile={profile} name={name} />}
        {tab === 'appointments' && <Appointments patientId={id} doctorId={me.id} clinicId={link.clinic_id} />}
        {tab === 'notes' && <ClinicalNotes patientId={id} doctorId={me.id} editable />}
        {tab === 'treatment' && <TreatmentPlans patientId={id} doctorId={me.id} editable />}
        {tab === 'payments' && <PaymentPlans patientId={id} doctorId={me.id} editable />}
      </Page>
    </>
  );
}

function Row({ icon, label, value, href, tone }) {
  if (!value) return null;
  const content = (
    <>
      <Icon name={icon} size={17} className="mt-0.5 text-neutral-400" />
      <div className="min-w-0 flex-1">
        <div className="text-xs text-neutral-500">{label}</div>
        <div className={`whitespace-pre-wrap break-words text-[15px] ${tone || ''}`}>{value}</div>
      </div>
    </>
  );
  return href ? (
    <a href={href} className="flex gap-3 rounded-xl px-2 py-2 hover:bg-neutral-50 dark:hover:bg-neutral-800/60">
      {content}
    </a>
  ) : (
    <div className="flex gap-3 px-2 py-2">{content}</div>
  );
}

function Overview({ link, profile, name }) {
  const { t } = useTranslation();
  const fmt = useFmt();
  const me = useMe();
  const clinics = useClinics(me.id);
  const [editing, setEditing] = useState(false);
  const [picker, setPicker] = useState(false);
  const p = profile || {};
  const age = ageFrom(p.birth_date);
  const clinic = clinics.find((c) => c.id === link.clinic_id);

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <div className="flex flex-col gap-4">
        <Card className="p-5">
          <div className="flex items-center gap-4">
            <Avatar name={name} photo={p.photo} size={72} />
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-xl font-semibold">{name}</h2>
              <p className="text-sm text-neutral-500">
                {[age != null && t('patients.age', { count: age }), p.gender && t(`profile.genders.${p.gender}`)].filter(Boolean).join(' · ') || `@${link.patient_username}`}
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {!link.patient_activated && (
                  <Badge tone="warn" icon="qr">
                    {t('patients.waitingActivation')}
                  </Badge>
                )}
                {!p.completed_at && link.patient_activated ? <Badge tone="info">{t('patients.profileIncomplete')}</Badge> : null}
                {link.doctor_archived ? <Badge>{t('patients.archived')}</Badge> : null}
              </div>
            </div>
            <Button size="sm" variant="secondary" icon="edit" onClick={() => setEditing(true)}>
              <span className="hidden sm:inline">{t('common.edit')}</span>
            </Button>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {p.phone && (
              <Button size="sm" variant="outline" icon="phone" onClick={() => openExternal(`tel:${p.phone}`)}>
                {t('common.call')}
              </Button>
            )}
            {p.email && (
              <Button size="sm" variant="outline" icon="mail" onClick={() => openExternal(`mailto:${p.email}`)}>
                {t('common.email')}
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={() => setPicker(true)}>
              {clinic ? <ClinicDot color={clinic.color} /> : <Icon name="clinic" size={16} />}
              {clinic?.name || t('patients.setClinic')}
            </Button>
          </div>
        </Card>

        <Card className="p-3">
          <SectionTitle className="px-2 pt-1">{t('profile.personal')}</SectionTitle>
          <div className="grid sm:grid-cols-2">
            <Row icon="cake" label={t('profile.birthDate')} value={p.birth_date && `${fmt.date(p.birth_date)}${age != null ? ` (${t('patients.age', { count: age })})` : ''}`} />
            <Row icon="idcard" label={t('profile.nationalId')} value={p.national_id} />
            <Row icon="phone" label={t('profile.phone')} value={p.phone} href={p.phone && `tel:${p.phone}`} />
            <Row icon="mail" label={t('profile.email')} value={p.email} href={p.email && `mailto:${p.email}`} />
            <Row icon="pin" label={t('profile.address')} value={[p.address, p.city].filter(Boolean).join(', ')} />
          </div>
          {!p.birth_date && !p.phone && !p.email && <p className="px-2 pb-2 text-sm text-neutral-500">{t('patients.noInfoYet')}</p>}
        </Card>

        <Card className="p-3">
          <SectionTitle className="px-2 pt-1">{t('profile.health')}</SectionTitle>
          <div className="grid sm:grid-cols-2">
            <Row icon="droplet" label={t('profile.bloodType')} value={p.blood_type} />
            <Row icon="alert" label={t('profile.allergies')} value={p.allergies} tone="font-medium text-rose-600 dark:text-rose-400" />
            <Row icon="heart" label={t('profile.conditions')} value={p.conditions} />
            <Row icon="clipboard" label={t('profile.medications')} value={p.medications} />
          </div>
          {!p.blood_type && !p.allergies && !p.conditions && !p.medications && <p className="px-2 pb-2 text-sm text-neutral-500">{t('patients.noHealthInfo')}</p>}
        </Card>

        {(p.emergency_name || p.emergency_phone) && (
          <Card className="p-3">
            <SectionTitle className="px-2 pt-1">{t('profile.emergency')}</SectionTitle>
            <Row icon="user" label={t('profile.emergencyName')} value={p.emergency_name} />
            <Row icon="phone" label={t('profile.emergencyPhone')} value={p.emergency_phone} href={p.emergency_phone && `tel:${p.emergency_phone}`} />
          </Card>
        )}
      </div>

      <div className="flex flex-col gap-4">
        <Access link={link} name={name} />
        <Card className="p-4">
          <SectionTitle>{t('patients.manage')}</SectionTitle>
          <Button variant="secondary" icon="archive" className="w-full" onClick={() => updateRow('links', link.id, { doctor_archived: link.doctor_archived ? 0 : 1 })}>
            {link.doctor_archived ? t('patients.unarchive') : t('patients.archive')}
          </Button>
          <p className="mt-2 text-xs text-neutral-500">{t('patients.archiveHint')}</p>
        </Card>
      </div>

      <Modal open={editing} onClose={() => setEditing(false)} title={t('patients.editInfo')} size="lg">
        <ProfileForm
          profile={p}
          requireBasics={false}
          onSave={async (changed) => {
            if (Object.keys(changed).length) await saveProfile('patient', link.patient_id, changed);
            setEditing(false);
            toast(t('common.saved'), { kind: 'success' });
          }}
        />
      </Modal>
      <PopupList
        open={picker}
        onClose={() => setPicker(false)}
        title={t('editor.pickClinic')}
        value={link.clinic_id}
        onPick={(v) => updateRow('links', link.id, { clinic_id: v })}
        emptyText={t('clinics.none')}
        items={clinics.map((c) => ({ value: c.id, label: c.name, sub: c.address, leading: <ClinicDot color={c.color} size={14} /> }))}
      />
    </div>
  );
}

/**
 * First sign-in QR while waiting. Once the patient has signed in, a new code
 * is a password reset — only an admin may do that (never the patient's own
 * doctor, so no doctor can take over a patient's account).
 */
function Access({ link, name }) {
  const { t } = useTranslation();
  const me = useMe();
  const [activation, setActivation] = useState(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  async function load(regenerate) {
    setBusy(true);
    try {
      const r = await api(`/api/doctor/patients/${link.patient_id}/activation`, { method: regenerate ? 'POST' : 'GET' });
      setActivation(r.activation);
      setOpen(true);
    } catch (e) {
      toast(errorText(t, e, t('patients.needsConnection')), { kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    const ok = await ask({ title: t('access.resetTitle'), message: t('access.resetMsg', { name }), confirmLabel: t('access.reset'), danger: true });
    if (ok) load(true);
  }

  return (
    <Card className="p-4">
      <SectionTitle>{t('access.title')}</SectionTitle>
      {!link.patient_activated ? (
        <>
          <div className="mb-3 flex items-start gap-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
            <Icon name="qr" size={20} />
            <span>{t('access.waiting')}</span>
          </div>
          <Button className="w-full" icon="qr" busy={busy} onClick={() => load(false)}>
            {t('access.showQr')}
          </Button>
        </>
      ) : (
        <>
          <p className="mb-3 flex items-center gap-2 text-sm text-neutral-600 dark:text-neutral-300">
            <Icon name="check-circle" size={18} className="text-emerald-500" />
            {t('access.active')}
          </p>
          {me?.is_admin ? (
            <>
              <Button variant="secondary" className="w-full" icon="key" busy={busy} onClick={reset}>
                {t('access.reset')}
              </Button>
              <p className="mt-2 text-xs text-neutral-500">{t('access.resetHint')}</p>
            </>
          ) : (
            <p className="flex items-start gap-2 rounded-xl bg-neutral-50 p-3 text-xs text-neutral-600 dark:bg-neutral-800/60 dark:text-neutral-300" data-testid="reset-admin-only">
              <Icon name="shield" size={16} className="mt-px flex-shrink-0" />
              {t('access.adminOnly')}
            </p>
          )}
        </>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title={t('access.qrTitle', { name })}>
        {activation ? (
          <ActivationCard activation={activation} name={name} onRegenerate={() => load(true)} busy={busy} />
        ) : (
          <EmptyState icon="check-circle" title={t('access.alreadyActive')} />
        )}
      </Modal>
    </Card>
  );
}

function Appointments({ patientId, doctorId, clinicId }) {
  const { t } = useTranslation();
  const dir = useDirectory();
  const notes = useNoteCounts();
  const all = usePatientAppointments(patientId, doctorId);
  const openEditor = useUi((s) => s.openEditor);
  const now = Date.now();
  const upcoming = all.filter((a) => Date.parse(a.end) >= now).reverse();
  const past = all.filter((a) => Date.parse(a.end) < now);
  return (
    <div className="flex flex-col gap-6">
      <Button icon="plus" className="self-start" onClick={() => openEditor({ defaults: { patientId, clinicId } })}>
        {t('calendar.new')}
      </Button>
      <section>
        <SectionTitle>{t('patient.upcoming')}</SectionTitle>
        {upcoming.length ? (
          <div className="flex flex-col gap-2">
            {upcoming.map((a) => (
              <AppointmentCard key={a.id} a={a} dir={dir} notes={notes.get(a.id) || 0} showDate />
            ))}
          </div>
        ) : (
          <p className="text-sm text-neutral-500">{t('patient.noUpcoming')}</p>
        )}
      </section>
      <section>
        <SectionTitle>{t('patient.past')}</SectionTitle>
        {past.length ? (
          <div className="flex flex-col gap-2">
            {past.map((a) => (
              <AppointmentCard key={a.id} a={a} dir={dir} notes={notes.get(a.id) || 0} showDate compact />
            ))}
          </div>
        ) : (
          <p className="text-sm text-neutral-500">{t('patient.noPast')}</p>
        )}
      </section>
    </div>
  );
}
