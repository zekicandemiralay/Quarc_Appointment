import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { PageHeader, Page } from '../../components/AppShell';
import { Avatar, Badge, Button, Card, EmptyState, Input, Modal, Segmented, Select, Spinner, Textarea, Toggle } from '../../components/ui';
import Icon from '../../components/Icons';
import { ActivationCard } from '../../components/Qr';
import { api } from '../../lib/api';
import { errorText } from '../../lib/errors';
import { useFmt } from '../../lib/format';
import { useMe } from '../../lib/hooks';
import { ask, toast } from '../../store/uiStore';
import { suggestUsername, USERNAME_RE } from '../../lib/people';
import { auditLine } from '../../lib/auditText';
import DocText from '../../components/DocText';

// Admin doctors: doctor accounts, patients' password resets, the audit log
// and the KVKK texts. Online only — account administration, not synced data.

const TABS = ['doctors', 'patients', 'audit', 'kvkk'];

export default function Admin() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const tab = TABS.includes(params.get('tab')) ? params.get('tab') : 'doctors';
  const [adding, setAdding] = useState(false);
  const [reload, setReload] = useState(0);
  const go = (next, extra = {}) => setParams({ tab: next, ...extra }, { replace: true });

  return (
    <>
      <PageHeader
        title={t('admin.title')}
        back="/settings"
        actions={
          tab === 'doctors' && (
            <Button size="sm" icon="user-plus" onClick={() => setAdding(true)}>
              <span className="hidden sm:inline">{t('admin.addDoctor')}</span>
            </Button>
          )
        }
      />
      <Page className="max-w-3xl">
        <div className="mb-4 overflow-x-auto">
          <Segmented className="w-full min-w-max" value={tab} onChange={(v) => go(v)} options={TABS.map((v) => ({ value: v, label: t(`admin.tab.${v}`) }))} />
        </div>
        {tab === 'doctors' && <DoctorsTab adding={adding} setAdding={setAdding} reload={reload} setReload={setReload} />}
        {tab === 'patients' && <PatientsTab q={params.get('q') || ''} setQ={(q) => go('patients', q ? { q } : {})} onLog={(p) => go('audit', { patient: p.id, name: p.name })} />}
        {tab === 'audit' && (
          <AuditTab
            patient={params.get('patient') ? { id: params.get('patient'), name: params.get('name') || '' } : null}
            clearPatient={() => go('audit')}
          />
        )}
        {tab === 'kvkk' && <KvkkTab />}
      </Page>
    </>
  );
}

const Problem = ({ text }) =>
  text ? <p className="mb-3 rounded-xl bg-amber-50 px-3 py-2.5 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">{text}</p> : null;

const Loading = () => (
  <div className="flex justify-center p-10">
    <Spinner className="text-accent" />
  </div>
);

// ---- doctors -------------------------------------------------------------------------------

function DoctorsTab({ adding, setAdding, reload, setReload }) {
  const { t } = useTranslation();
  const fmt = useFmt();
  const me = useMe();
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [qr, setQr] = useState(null);

  const load = useCallback(async () => {
    try {
      setList(await api('/api/admin/doctors'));
      setError('');
    } catch (e) {
      setError(errorText(t, e, t('admin.offline')));
    }
  }, [t]);
  useEffect(() => {
    load();
  }, [load, reload]);

  async function act(d, body) {
    try {
      await api(`/api/admin/doctors/${d.id}`, { method: 'PATCH', body });
      load();
    } catch (e) {
      toast(errorText(t, e, t('admin.offline')), { kind: 'error' });
    }
  }
  async function reset(d) {
    const ok = await ask({ title: t('admin.resetTitle'), message: t('admin.resetMsg', { name: d.name }), confirmLabel: t('access.reset'), danger: true });
    if (!ok) return;
    try {
      setQr(await api(`/api/admin/doctors/${d.id}/activation`, { method: 'POST' }));
      load();
    } catch (e) {
      toast(errorText(t, e, t('admin.offline')), { kind: 'error' });
    }
  }
  async function disable(d) {
    const ok = await ask({ title: t('admin.disableTitle'), message: t('admin.disableMsg', { name: d.name }), confirmLabel: t('admin.disable'), danger: true });
    if (ok) act(d, { status: 'disabled' });
  }

  return (
    <>
      <p className="mb-4 text-sm text-neutral-500">{t('admin.intro')}</p>
      <Problem text={error} />
      {!list ? (
        !error && <Loading />
      ) : !list.length ? (
        <EmptyState icon="users" title={t('admin.none')} />
      ) : (
        <div className="flex flex-col gap-2">
          {list.map((d) => (
            <Card key={d.id} className="p-4">
              <div className="flex items-center gap-3">
                <Avatar name={d.name} size={44} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate font-semibold">{d.name}</span>
                    {d.is_admin && <Badge tone="info">{t('admin.badge')}</Badge>}
                    {d.status === 'pending' && <Badge tone="warn">{t('admin.pending')}</Badge>}
                    {d.status === 'disabled' && <Badge tone="danger">{t('admin.disabled')}</Badge>}
                    {d.id === me.id && <Badge>{t('admin.you')}</Badge>}
                  </div>
                  <div className="truncate text-sm text-neutral-500">
                    @{d.username} · {t('clinics.patients', { count: d.patients })}
                    {d.last_seen_at && ` · ${t('admin.lastSeen', { when: fmt.ago(d.last_seen_at) })}`}
                  </div>
                </div>
              </div>
              {d.id !== me.id && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {d.activation && (
                    <Button size="sm" variant="secondary" icon="qr" onClick={() => setQr(d)}>
                      {t('access.showQr')}
                    </Button>
                  )}
                  {d.status !== 'disabled' && (
                    <Button size="sm" variant="secondary" icon="key" onClick={() => reset(d)}>
                      {d.has_password ? t('access.reset') : t('activation.newCode')}
                    </Button>
                  )}
                  <Button size="sm" variant="secondary" icon="shield" onClick={() => act(d, { is_admin: !d.is_admin })}>
                    {d.is_admin ? t('admin.removeAdmin') : t('admin.makeAdmin')}
                  </Button>
                  {d.status === 'disabled' ? (
                    <Button size="sm" variant="secondary" icon="check" onClick={() => act(d, { status: 'active' })}>
                      {t('admin.enable')}
                    </Button>
                  ) : (
                    <Button size="sm" variant="danger-soft" icon="ban" onClick={() => disable(d)}>
                      {t('admin.disable')}
                    </Button>
                  )}
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
      <AddDoctor
        open={adding}
        onClose={() => setAdding(false)}
        onCreated={(d) => {
          setAdding(false);
          setQr(d);
          setReload((n) => n + 1);
        }}
      />
      <QrModal account={qr} who="doctor" onClose={() => setQr(null)} />
    </>
  );
}

function QrModal({ account, who, onClose }) {
  const { t } = useTranslation();
  return (
    <Modal open={!!account} onClose={onClose} title={t('access.qrTitle', { name: account?.name || '' })}>
      {account?.activation && <ActivationCard activation={account.activation} name={account.name} who={who} />}
    </Modal>
  );
}

// ---- patients ------------------------------------------------------------------------------

function PatientsTab({ q, setQ, onLog }) {
  const { t } = useTranslation();
  const fmt = useFmt();
  const [text, setText] = useState(q);
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [qr, setQr] = useState(null);

  const load = useCallback(
    async (query) => {
      try {
        setList(await api(`/api/admin/patients?q=${encodeURIComponent(query)}`));
        setError('');
      } catch (e) {
        setError(errorText(t, e, t('admin.offline')));
      }
    },
    [t]
  );
  useEffect(() => {
    const timer = setTimeout(() => load(text.trim()), text ? 300 : 0);
    return () => clearTimeout(timer);
  }, [text, load]);
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), 600);
    return () => clearTimeout(timer);
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps

  async function reset(p) {
    const signedIn = !!p.activated_at;
    const ok = await ask({
      title: signedIn ? t('admin.resetPatientTitle') : t('activation.newCode'),
      message: signedIn ? t('admin.resetPatientMsg', { name: p.name }) : t('admin.newCodeMsg', { name: p.name }),
      confirmLabel: signedIn ? t('access.reset') : t('activation.newCode'),
      danger: signedIn,
    });
    if (!ok) return;
    try {
      const fresh = await api(`/api/admin/patients/${p.id}/activation`, { method: 'POST' });
      setList((l) => l.map((x) => (x.id === p.id ? fresh : x)));
      setQr(fresh);
    } catch (e) {
      toast(errorText(t, e, t('admin.offline')), { kind: 'error' });
    }
  }

  return (
    <>
      <p className="mb-3 text-sm text-neutral-500">{t('admin.patientsIntro')}</p>
      <div className="relative mb-4">
        <Icon name="search" size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder={t('admin.searchPatients')} inputClassName="pl-9" autoCapitalize="none" />
      </div>
      <Problem text={error} />
      {!list ? (
        !error && <Loading />
      ) : !list.length ? (
        <EmptyState icon="users" title={t('admin.noPatients')} />
      ) : (
        <div className="flex flex-col gap-2">
          {list.map((p) => (
            <Card key={p.id} className="p-4" data-patient={p.username}>
              <div className="flex items-center gap-3">
                <Avatar name={p.name} size={44} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate font-semibold">{p.name || `@${p.username}`}</span>
                    {p.status === 'pending' && <Badge tone="warn">{p.activated_at ? t('admin.resetWaiting') : t('admin.pending')}</Badge>}
                    {p.status === 'disabled' && <Badge tone="danger">{t('admin.disabled')}</Badge>}
                    {p.activated_at && !p.consent.current && (
                      <Badge tone={p.consent.withdrawn_at ? 'danger' : 'warn'}>{p.consent.withdrawn_at ? t('admin.consentWithdrawn') : t('admin.consentMissing')}</Badge>
                    )}
                  </div>
                  <div className="truncate text-sm text-neutral-500">
                    @{p.username}
                    {p.last_seen_at && ` · ${t('admin.lastSeen', { when: fmt.ago(p.last_seen_at) })}`}
                  </div>
                  {p.doctors.length > 0 && <div className="truncate text-xs text-neutral-500">{p.doctors.join(', ')}</div>}
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {p.activation && (
                  <Button size="sm" variant="secondary" icon="qr" onClick={() => setQr(p)}>
                    {t('access.showQr')}
                  </Button>
                )}
                {p.status !== 'disabled' && (
                  <Button size="sm" variant="secondary" icon="key" onClick={() => reset(p)}>
                    {p.activated_at ? t('access.reset') : t('activation.newCode')}
                  </Button>
                )}
                <Button size="sm" variant="secondary" icon="list" onClick={() => onLog(p)}>
                  {t('admin.accessLog')}
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}
      <QrModal account={qr} who="patient" onClose={() => setQr(null)} />
    </>
  );
}

// ---- audit log -----------------------------------------------------------------------------

const ACTIONS = [
  'record_view',
  'record_change',
  'login',
  'login_failed',
  'password_reset',
  'code_renewed',
  'consent_given',
  'consent_withdrawn',
  'deletion_request',
  'data_export',
  'patient_created',
  'doctor_created',
];

function AuditTab({ patient, clearPatient }) {
  const { t } = useTranslation();
  const fmt = useFmt();
  const [action, setAction] = useState('');
  const [entries, setEntries] = useState(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    async (before) => {
      setBusy(true);
      try {
        const qs = new URLSearchParams();
        if (patient) qs.set('patient', patient.id);
        if (action) qs.set('action', action);
        if (before) qs.set('before', before);
        const r = await api(`/api/admin/audit?${qs}`);
        setEntries((cur) => (before ? [...(cur || []), ...r.entries] : r.entries));
        setMore(r.more);
        setError('');
      } catch (e) {
        setError(errorText(t, e, t('admin.offline')));
      } finally {
        setBusy(false);
      }
    },
    [patient?.id, action, t] // eslint-disable-line react-hooks/exhaustive-deps
  );
  useEffect(() => {
    setEntries(null);
    load();
  }, [load]);

  return (
    <>
      <p className="mb-3 text-sm text-neutral-500">{t('admin.auditIntro')}</p>
      <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center">
        {patient && (
          <button type="button" onClick={clearPatient} className="flex items-center gap-1.5 self-start rounded-full bg-accent-soft px-3 py-1.5 text-sm font-medium text-accent dark:bg-accent/10">
            {patient.name || t('audit.onePatient')}
            <Icon name="x" size={14} />
          </button>
        )}
        <Select value={action} onChange={(e) => setAction(e.target.value)} className="sm:ml-auto sm:w-64">
          <option value="">{t('audit.allActions')}</option>
          {ACTIONS.map((a) => (
            <option key={a} value={a}>
              {t(`audit.action.${a}`)}
            </option>
          ))}
        </Select>
      </div>
      <Problem text={error} />
      {!entries ? (
        !error && <Loading />
      ) : !entries.length ? (
        <EmptyState icon="list" title={t('audit.none')} />
      ) : (
        <Card className="divide-y divide-neutral-100 dark:divide-neutral-800">
          {entries.map((e) => {
            const { what, extra } = auditLine(t, e);
            return (
              <div key={e.id} className="px-4 py-3 text-sm" data-audit={e.action}>
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="font-medium">{what}</span>
                  <span className="text-xs text-neutral-500">{fmt.f(e.details?.viewed_at || e.at, 'dd.MM.yyyy HH:mm')}</span>
                </div>
                <div className="text-neutral-600 dark:text-neutral-300">
                  {e.actor ? `${e.actor.name} (@${e.actor.username})` : t('audit.system')}
                  {e.patient && e.patient.id !== e.actor?.id && ` → ${e.patient.name} (@${e.patient.username})`}
                </div>
                {(extra || e.ip) && (
                  <div className="text-xs text-neutral-500">
                    {extra}
                    {extra && e.ip ? ' · ' : ''}
                    {e.ip}
                  </div>
                )}
              </div>
            );
          })}
        </Card>
      )}
      {more && (
        <div className="mt-3 flex justify-center">
          <Button variant="secondary" busy={busy} onClick={() => load(entries[entries.length - 1].id)}>
            {t('audit.more')}
          </Button>
        </div>
      )}
    </>
  );
}

// ---- KVKK ----------------------------------------------------------------------------------

const CONTROLLER = ['name', 'address', 'phone', 'email', 'kep'];
const TEXTS = ['notice_tr', 'notice_en', 'consent_tr', 'consent_en'];

function KvkkTab() {
  const { t, i18n } = useTranslation();
  const fmt = useFmt();
  const [data, setData] = useState(null);
  const [v, setV] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(null); // 'notice' | 'consent'

  const fill = (d) => {
    setData(d);
    setV({ controller: { ...d.settings.controller }, ...Object.fromEntries(TEXTS.map((k) => [k, d.settings[k] || ''])) });
  };
  useEffect(() => {
    api('/api/admin/privacy')
      .then(fill)
      .catch((e) => setError(errorText(t, e, t('admin.offline'))));
  }, [t]);

  if (error) return <Problem text={error} />;
  if (!v) return <Loading />;

  const changed =
    CONTROLLER.some((k) => (v.controller[k] || '') !== (data.settings.controller[k] || '')) || TEXTS.some((k) => v[k] !== (data.settings[k] || ''));

  async function save() {
    const ok = await ask({ title: t('kvkk.saveTitle'), message: t('kvkk.saveMsg'), confirmLabel: t('common.save') });
    if (!ok) return;
    setBusy(true);
    try {
      fill(await api('/api/admin/privacy', { method: 'PUT', body: v }));
      toast(t('common.saved'), { kind: 'success' });
    } catch (e) {
      toast(errorText(t, e, t('admin.offline')), { kind: 'error' });
    } finally {
      setBusy(false);
    }
  }
  const lang = i18n.language?.startsWith('en') ? 'en' : 'tr';

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-neutral-500">{t('kvkk.intro')}</p>
      <Card className="flex flex-col gap-3 p-4">
        <h3 className="font-semibold">{t('kvkk.controller')}</h3>
        <p className="-mt-2 text-xs text-neutral-500">{t('kvkk.controllerHint')}</p>
        {CONTROLLER.map((k) => (
          <Input
            key={k}
            label={t(`kvkk.c.${k}`)}
            optional={k === 'kep'}
            value={v.controller[k]}
            onChange={(e) => setV((x) => ({ ...x, controller: { ...x.controller, [k]: e.target.value } }))}
          />
        ))}
      </Card>
      <Card className="flex flex-col gap-3 p-4">
        <h3 className="font-semibold">{t('kvkk.texts')}</h3>
        <p className="-mt-2 text-xs text-neutral-500">{t('kvkk.textsHint', { controller: '{{controller}}', controllerContact: '{{controllerContact}}', interpolation: { escapeValue: false } })}</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" icon="eye" onClick={() => setPreview('notice')}>
            {t('kvkk.showNotice')}
          </Button>
          <Button size="sm" variant="secondary" icon="eye" onClick={() => setPreview('consent')}>
            {t('kvkk.showConsent')}
          </Button>
        </div>
        {TEXTS.map((k) => (
          <Textarea key={k} rows={4} label={t(`kvkk.t.${k}`)} optional value={v[k]} placeholder={t('kvkk.useDefault')} onChange={(e) => setV((x) => ({ ...x, [k]: e.target.value }))} />
        ))}
      </Card>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <span className="text-xs text-neutral-500">
          {t('kvkk.version', { version: data.texts.version })}
          {data.settings.updated_at && ` · ${fmt.f(data.settings.updated_at, 'dd.MM.yyyy HH:mm')}`}
        </span>
        <Button busy={busy} disabled={!changed} onClick={save}>
          {t('common.save')}
        </Button>
      </div>
      <Modal open={!!preview} onClose={() => setPreview(null)} title={preview === 'consent' ? t('consent.consentTitle') : t('consent.noticeTitle')} size="lg">
        {preview && <DocText text={data.texts[preview][lang]} />}
      </Modal>
    </div>
  );
}

// ---- add a doctor --------------------------------------------------------------------------

const TITLES = ['Dr.', 'Dt.', 'Uzm. Dr.', 'Op. Dr.', 'Doç. Dr.', 'Prof. Dr.', ''];

function AddDoctor({ open, onClose, onCreated }) {
  const { t } = useTranslation();
  const [v, setV] = useState({ title: 'Dr.', first_name: '', last_name: '', username: '', is_admin: false });
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (open) {
      setV({ title: 'Dr.', first_name: '', last_name: '', username: '', is_admin: false });
      setTouched(false);
      setError('');
    }
  }, [open]);
  useEffect(() => {
    if (!touched) setV((s) => ({ ...s, username: suggestUsername(s.first_name, s.last_name) ? `dr.${suggestUsername(s.first_name, s.last_name)}`.slice(0, 32) : '' }));
  }, [v.first_name, v.last_name, touched]);
  const set = (k) => (e) => setV((s) => ({ ...s, [k]: e?.target ? e.target.value : e }));
  const valid = USERNAME_RE.test(v.username);

  async function create() {
    setBusy(true);
    setError('');
    try {
      onCreated(await api('/api/admin/doctors', { method: 'POST', body: v }));
    } catch (e) {
      setError(e.code === 'taken' ? t('patients.taken') : errorText(t, e, t('admin.offline')));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('admin.addDoctor')}
      footer={
        <>
          <Button variant="secondary" className="flex-1" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button className="flex-1" icon="qr" busy={busy} disabled={!valid} onClick={create}>
            {t('patients.createAndQr')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)] gap-3">
          <Select label={t('profile.title')} value={v.title} onChange={set('title')}>
            {TITLES.map((x) => (
              <option key={x} value={x}>
                {x || '—'}
              </option>
            ))}
          </Select>
          <Input label={t('profile.firstName')} value={v.first_name} onChange={set('first_name')} autoFocus />
          <Input label={t('profile.lastName')} value={v.last_name} onChange={set('last_name')} />
        </div>
        <Input
          label={t('auth.username')}
          value={v.username}
          onChange={(e) => {
            setTouched(true);
            set('username')(e.target.value.toLowerCase().replace(/\s/g, ''));
          }}
          inputClassName="font-mono"
          autoCapitalize="none"
          hint={t('patients.usernameRules')}
          error={v.username && !valid ? t('patients.invalidUsername') : ''}
        />
        <Toggle checked={v.is_admin} onChange={set('is_admin')} label={t('admin.makeAdmin')} description={t('admin.adminHint')} />
        {error && (
          <p className="flex gap-2 rounded-xl bg-rose-50 px-3 py-2.5 text-sm text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">
            <Icon name="alert" size={16} className="mt-0.5" />
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
