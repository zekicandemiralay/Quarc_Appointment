import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { PageHeader, Page, SyncBadge, useMyProfile } from '../../components/AppShell';
import { Avatar, Badge, Button, Card, ClinicDot, Input, Modal, PasswordInput, PopupList, Segmented, Spinner, Toggle } from '../../components/ui';
import Icon from '../../components/Icons';
import ProfileForm, { PhotoPicker } from '../../components/ProfileForm';
import { DoctorProfileFields } from '../Setup';
import useSettings from '../../store/settingsStore';
import useAuthStore from '../../store/authStore';
import { ask, toast } from '../../store/uiStore';
import { useClinics, useMe, useMyDoctors, useOutboxCount } from '../../lib/hooks';
import { saveProfile, updateRow } from '../../lib/data';
import { api, isNetworkError } from '../../lib/api';
import { enableNotifications, permissionState, scheduleReminders, stopNotifications } from '../../lib/notifications';
import { searchPlaces } from '../../lib/weather/provider';
import { refreshPosition, useWeatherLocation } from '../../lib/weather/store';
import { setLanguage } from '../../i18n';
import { isNative } from '../../lib/native';
import { UpdateSection } from '../../components/Updates';

function Section({ title, icon, children, id }) {
  return (
    <section id={id} className="scroll-mt-20">
      <h2 className="mb-2 flex items-center gap-2 px-1 text-[13px] font-semibold uppercase tracking-wide text-neutral-500">
        <Icon name={icon} size={15} />
        {title}
      </h2>
      <Card className="divide-y divide-neutral-100 dark:divide-neutral-800">{children}</Card>
    </section>
  );
}

const Item = ({ children, className = '' }) => <div className={`px-4 py-3 ${className}`}>{children}</div>;

function LinkItem({ icon, label, sub, onClick, right }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition hover:bg-neutral-50 dark:hover:bg-neutral-800/50">
      <Icon name={icon} size={20} className="text-neutral-500" />
      <span className="min-w-0 flex-1">
        <span className="block text-[15px]">{label}</span>
        {sub && <span className="block truncate text-xs text-neutral-500">{sub}</span>}
      </span>
      {right}
      <Icon name="chevron-right" size={18} className="text-neutral-300" />
    </button>
  );
}

export default function Settings() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const me = useMe();
  const mine = useMyProfile();
  const s = useSettings();
  const logout = useAuthStore((x) => x.logout);
  const pending = useOutboxCount();
  const [modal, setModal] = useState(null); // 'profile' | 'password'
  const isDoctor = me?.kind === 'doctor';

  useEffect(() => {
    if (location.hash) setTimeout(() => document.querySelector(location.hash)?.scrollIntoView({ behavior: 'smooth' }), 100);
  }, [location.hash]);

  async function signOut() {
    const ok = await ask({ title: t('settings.signOutTitle'), message: t('settings.signOutMsg'), confirmLabel: t('settings.signOut') });
    if (!ok) return;
    if (!(await logout())) {
      const force = await ask({ title: t('settings.unsyncedTitle'), message: t('settings.unsyncedMsg', { count: pending }), confirmLabel: t('settings.signOutAnyway'), danger: true });
      if (force) await logout({ force: true });
    }
  }

  return (
    <>
      <PageHeader title={isDoctor ? t('nav.settings') : t('nav.profile')} />
      <Page className="max-w-2xl">
        <div className="flex flex-col gap-6">
          <Card className="flex items-center gap-4 p-4">
            <Avatar name={mine?.name} photo={mine?.profile?.photo} size={64} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-lg font-semibold">{mine?.name}</div>
              <div className="truncate text-sm text-neutral-500">@{me?.username}</div>
              <div className="mt-1 flex gap-1.5">
                <Badge tone="accent" icon={isDoctor ? 'stethoscope' : 'user'}>
                  {isDoctor ? t('auth.asDoctor') : t('auth.asPatient')}
                </Badge>
                {me?.is_admin && <Badge tone="info">{t('admin.badge')}</Badge>}
              </div>
            </div>
            <Button size="sm" variant="secondary" icon="edit" onClick={() => setModal('profile')}>
              <span className="hidden sm:inline">{t('common.edit')}</span>
            </Button>
          </Card>

          {isDoctor ? (
            <Section title={t('settings.practice')} icon="clinic">
              <LinkItem icon="clinic" label={t('clinics.title')} sub={t('settings.clinicsSub')} onClick={() => navigate('/settings/clinics')} />
              {me?.is_admin && <LinkItem icon="shield" label={t('admin.title')} sub={t('admin.sub')} onClick={() => navigate('/settings/admin')} />}
            </Section>
          ) : (
            <MyDoctors />
          )}

          <NotificationSettings isDoctor={isDoctor} />

          <Section title={t('settings.appearance')} icon="globe">
            <Item className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <span className="text-[15px]">{t('settings.language')}</span>
              <Segmented
                size="sm"
                value={s.language === 'en' ? 'en' : 'tr'}
                onChange={(v) => setLanguage(v)}
                options={[
                  { value: 'tr', label: 'Türkçe' },
                  { value: 'en', label: 'English' },
                ]}
              />
            </Item>
            <Item className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <span className="text-[15px]">{t('settings.theme')}</span>
              <Segmented
                size="sm"
                value={s.theme}
                onChange={(v) => s.update({ theme: v })}
                options={[
                  { value: 'system', label: t('settings.auto') },
                  { value: 'light', label: t('settings.light'), icon: 'sun' },
                  { value: 'dark', label: t('settings.dark'), icon: 'moon' },
                ]}
              />
            </Item>
            <Item className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <span className="text-[15px]">{t('settings.weekStart')}</span>
              <Segmented
                size="sm"
                value={s.weekStartsOn}
                onChange={(v) => s.update({ weekStartsOn: v })}
                options={[
                  { value: 1, label: t('settings.monday') },
                  { value: 0, label: t('settings.sunday') },
                  { value: 6, label: t('settings.saturday') },
                ]}
              />
            </Item>
            {isDoctor && (
              <Item className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <span className="text-[15px]">{t('settings.defaultDuration')}</span>
                <Segmented
                  size="sm"
                  value={s.defaultDuration}
                  onChange={(v) => s.update({ defaultDuration: v })}
                  options={[15, 20, 30, 45, 60].map((m) => ({ value: m, label: t('editor.min', { count: m }) }))}
                />
              </Item>
            )}
          </Section>

          <WeatherSettings />

          <UpdateSection Section={Section} Item={Item} />

          <Section title={t('settings.security')} icon="lock">
            <LinkItem icon="key" label={t('settings.changePassword')} onClick={() => setModal('password')} />
            <Item className="flex items-center justify-between">
              <span className="text-[15px]">{t('settings.syncStatus')}</span>
              <SyncBadge />
            </Item>
            <button type="button" onClick={signOut} className="flex w-full items-center gap-3 px-4 py-3.5 text-left text-rose-600 transition hover:bg-rose-50 dark:hover:bg-rose-500/10">
              <Icon name="logout" size={20} />
              <span className="text-[15px] font-medium">{t('settings.signOut')}</span>
            </button>
          </Section>

          <p className="pb-4 text-center text-xs text-neutral-400">
            {t('app.name')} · v{import.meta.env.VITE_APP_VERSION || '1.0.0'}
          </p>
        </div>
      </Page>

      <Modal open={modal === 'profile'} onClose={() => setModal(null)} title={isDoctor ? t('settings.doctorProfile') : t('settings.myInfo')} size="lg">
        {isDoctor ? (
          <DoctorProfileEditor profile={mine?.profile} onDone={() => setModal(null)} />
        ) : (
          <ProfileForm
            profile={mine?.profile}
            onSave={async (changed) => {
              if (Object.keys(changed).length) await saveProfile('patient', me.id, changed);
              setModal(null);
              toast(t('common.saved'), { kind: 'success' });
            }}
          />
        )}
      </Modal>
      <ChangePassword open={modal === 'password'} onClose={() => setModal(null)} />
    </>
  );
}

function DoctorProfileEditor({ profile, onDone }) {
  const { t } = useTranslation();
  const me = useMe();
  const p = profile || {};
  const [v, setV] = useState({
    title: p.title ?? 'Dr.',
    first_name: p.first_name || '',
    last_name: p.last_name || '',
    specialty: p.specialty || '',
    phone: p.phone || '',
    email: p.email || '',
    currency: p.currency || 'TRY',
    photo: p.photo || '',
  });
  const set = (k) => (e) => setV((x) => ({ ...x, [k]: e?.target ? e.target.value : e }));
  return (
    <div className="flex flex-col gap-5">
      <PhotoPicker name={[v.first_name, v.last_name].join(' ')} photo={v.photo} onChange={set('photo')} />
      <DoctorProfileFields v={v} set={set} />
      <Button
        size="lg"
        className="sm:self-end sm:px-8"
        disabled={!v.first_name.trim() || !v.last_name.trim()}
        onClick={async () => {
          const changed = Object.fromEntries(Object.entries(v).filter(([k, x]) => (p[k] ?? '') !== x));
          if (Object.keys(changed).length) await saveProfile('doctor', me.id, changed);
          toast(t('common.saved'), { kind: 'success' });
          onDone();
        }}
      >
        {t('common.save')}
      </Button>
    </div>
  );
}

function MyDoctors() {
  const { t } = useTranslation();
  const { doctors } = useMyDoctors();
  const [picking, setPicking] = useState(null);
  const clinics = useClinics(picking?.link.doctor_id);
  return (
    <Section title={t('settings.myDoctors')} icon="stethoscope">
      {!doctors.length && <Item className="text-sm text-neutral-500">{t('home.noDoctorsText')}</Item>}
      {doctors.map((d) => (
        <button key={d.link.id} type="button" onClick={() => setPicking(d)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-neutral-50 dark:hover:bg-neutral-800/50">
          <Avatar name={d.name} photo={d.profile?.photo} size={40} />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{d.name}</span>
            <span className="flex items-center gap-1.5 truncate text-xs text-neutral-500">
              {d.clinic ? <ClinicDot color={d.clinic.color} size={8} /> : <Icon name="clinic" size={12} />}
              {d.clinic?.name || t('settings.chooseClinic')}
            </span>
          </span>
          <Icon name="chevron-right" size={18} className="text-neutral-300" />
        </button>
      ))}
      <Item className="text-xs text-neutral-500">{t('settings.myDoctorsHint')}</Item>
      <PopupList
        open={!!picking}
        onClose={() => setPicking(null)}
        title={t('setup.whichClinic')}
        value={picking?.link.clinic_id}
        onPick={(v) => updateRow('links', picking.link.id, { clinic_id: v })}
        emptyText={t('setup.noClinics')}
        items={clinics.map((c) => ({ value: c.id, label: c.name, sub: c.address, leading: <ClinicDot color={c.color} size={14} /> }))}
      />
    </Section>
  );
}

const REMINDER_CHOICES = [1440, 180, 120, 60, 30];

function NotificationSettings({ isDoctor }) {
  const { t } = useTranslation();
  const s = useSettings();
  const [perm, setPerm] = useState(permissionState());
  const [busy, setBusy] = useState(false);

  async function turnOn() {
    setBusy(true);
    setPerm(await enableNotifications());
    setBusy(false);
    scheduleReminders();
  }
  async function toggle(on) {
    if (on) return turnOn();
    s.update({ notifications: false });
    await stopNotifications();
  }
  const blocked = perm === 'denied';

  return (
    <Section title={t('settings.notifications')} icon="bell">
      <Item>
        <Toggle
          checked={s.notifications}
          onChange={toggle}
          label={t('settings.notificationsOn')}
          description={isDoctor ? t('settings.notificationsDoctor') : t('settings.notificationsPatient')}
        />
      </Item>
      {s.notifications && (perm === 'default' || blocked || perm === 'unsupported') && (
        <Item className="flex items-center gap-3">
          <Icon name={blocked ? 'alert' : 'info'} size={18} className={blocked ? 'text-amber-500' : 'text-accent'} />
          <p className="flex-1 text-sm text-neutral-600 dark:text-neutral-300">
            {blocked ? t('settings.notifBlocked') : perm === 'unsupported' ? t('settings.notifUnsupported') : t('settings.notifAsk')}
          </p>
          {perm === 'default' && (
            <Button size="sm" busy={busy} onClick={turnOn}>
              {t('settings.allow')}
            </Button>
          )}
        </Item>
      )}
      {isNative() && s.notifications && (
        <Item className="flex items-center justify-between gap-3">
          <p className="text-sm text-neutral-600 dark:text-neutral-300">{t('settings.notifAndroid')}</p>
          <Button size="sm" variant="secondary" busy={busy} onClick={turnOn}>
            {t('settings.recheck')}
          </Button>
        </Item>
      )}
      {!isDoctor && s.notifications && (
        <Item>
          <p className="mb-2 text-[15px]">{t('settings.reminders')}</p>
          <div className="flex flex-wrap gap-1.5">
            {REMINDER_CHOICES.map((m) => {
              const on = s.reminders.includes(m);
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    s.update({ reminders: on ? s.reminders.filter((x) => x !== m) : [...s.reminders, m].sort((a, b) => b - a) });
                    setTimeout(scheduleReminders, 0);
                  }}
                  className={`rounded-full px-3 py-1.5 text-sm font-medium transition ${on ? 'bg-accent text-white' : 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-200'}`}
                >
                  {m >= 1440 ? t('settings.dayBefore') : m >= 60 ? t('settings.hoursBefore', { count: m / 60 }) : t('settings.minutesBefore', { count: m })}
                </button>
              );
            })}
          </div>
        </Item>
      )}
    </Section>
  );
}

function WeatherSettings() {
  const { t, i18n } = useTranslation();
  const s = useSettings();
  const loc = useWeatherLocation();
  const [q, setQ] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);

  useEffect(() => {
    if (q.trim().length < 2) return setResults([]);
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        setResults(await searchPlaces(q, { language: i18n.language?.slice(0, 2) || 'en' }));
      } catch {
        setResults([]);
      } finally {
        setSearching(false);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [q, i18n.language]);

  return (
    <Section title={t('weather.title')} icon="sun" id="weather">
      <Item>
        <Toggle checked={s.weatherEnabled} onChange={(v) => s.update({ weatherEnabled: v })} label={t('weather.show')} description={t('weather.showHint')} />
      </Item>
      {s.weatherEnabled && (
        <>
          <Item className="flex items-center justify-between">
            <span className="text-[15px]">{t('weather.unit')}</span>
            <Segmented size="sm" value={s.tempUnit} onChange={(v) => s.update({ tempUnit: v })} options={[{ value: 'C', label: '°C' }, { value: 'F', label: '°F' }]} />
          </Item>
          <Item>
            <p className="mb-2 text-[15px]">{t('weather.location')}</p>
            <div className="mb-3 flex items-center gap-2 rounded-xl bg-neutral-50 px-3 py-2.5 text-sm dark:bg-neutral-800/60">
              <Icon name="pin" size={16} className="text-accent" />
              <span className="min-w-0 flex-1 truncate">{loc ? [loc.name, loc.detail].filter(Boolean).join(', ') : t('weather.unknown')}</span>
              <Badge>{s.weatherHome ? t('weather.fixed') : t('weather.device')}</Badge>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant={s.weatherHome ? 'secondary' : 'outline'}
                icon="pin"
                busy={locating}
                onClick={async () => {
                  s.update({ weatherHome: null });
                  setLocating(true);
                  const ok = await refreshPosition();
                  setLocating(false);
                  if (!ok) toast(t('weather.noFix'), { kind: 'error' });
                }}
              >
                {t('weather.useDevice')}
              </Button>
            </div>
            <div className="relative mt-3">
              <Icon name="search" size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('weather.searchCity')} inputClassName="pl-9" />
              {searching && <Spinner size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-400" />}
            </div>
            {results.length > 0 && (
              <ul className="mt-2 overflow-hidden rounded-xl ring-1 ring-neutral-200 dark:ring-neutral-700">
                {results.map((r) => (
                  <li key={`${r.latitude},${r.longitude}`}>
                    <button
                      type="button"
                      onClick={() => {
                        s.update({ weatherHome: r });
                        setQ('');
                        setResults([]);
                      }}
                      className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-neutral-50 dark:hover:bg-neutral-800"
                    >
                      <Icon name="pin" size={15} className="text-neutral-400" />
                      <span className="font-medium">{r.name}</span>
                      <span className="truncate text-neutral-500">{r.detail}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Item>
        </>
      )}
    </Section>
  );
}

function ChangePassword({ open, onClose }) {
  const { t } = useTranslation();
  const [cur, setCur] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [others, setOthers] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (open) {
      setCur('');
      setPw('');
      setPw2('');
      setError('');
    }
  }, [open]);
  const ok = cur && pw.length >= 8 && pw === pw2;
  async function save() {
    setBusy(true);
    setError('');
    try {
      await api('/api/auth/change-password', { method: 'POST', body: { currentPassword: cur, newPassword: pw, signOutOthers: others } });
      toast(t('settings.passwordChanged'), { kind: 'success' });
      onClose();
    } catch (e) {
      setError(isNetworkError(e) ? t('auth.needsConnection') : e.code === 'wrong_password' ? t('settings.wrongPassword') : e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      title={t('settings.changePassword')}
      footer={
        <>
          <Button variant="secondary" className="flex-1" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button className="flex-1" busy={busy} disabled={!ok} onClick={save}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3.5">
        <PasswordInput label={t('settings.currentPassword')} value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" />
        <PasswordInput label={t('activation.newPassword')} value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" error={pw && pw.length < 8 ? t('activation.min8') : ''} />
        <PasswordInput
          label={t('activation.repeatPassword')}
          value={pw2}
          onChange={(e) => setPw2(e.target.value)}
          autoComplete="new-password"
          error={pw2 && pw !== pw2 ? t('activation.noMatchPw') : ''}
        />
        <Toggle checked={others} onChange={setOthers} label={t('settings.signOutOthers')} />
        {error && <p className="rounded-xl bg-rose-50 px-3 py-2.5 text-sm text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">{error}</p>}
      </div>
    </Modal>
  );
}
