import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PageHeader, Page } from '../../components/AppShell';
import { Avatar, Badge, Button, Card, EmptyState, Input, Modal, Select, Spinner, Toggle } from '../../components/ui';
import Icon from '../../components/Icons';
import { ActivationCard } from '../../components/Qr';
import { api, isNetworkError } from '../../lib/api';
import { useFmt } from '../../lib/format';
import { useMe } from '../../lib/hooks';
import { ask, toast } from '../../store/uiStore';
import { suggestUsername, USERNAME_RE } from '../../lib/people';

/** Admin doctors manage doctor accounts (online only — this is account administration, not synced data). */
export default function Admin() {
  const { t } = useTranslation();
  const fmt = useFmt();
  const me = useMe();
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [qr, setQr] = useState(null);

  const load = useCallback(async () => {
    try {
      setList(await api('/api/admin/doctors'));
      setError('');
    } catch (e) {
      setError(isNetworkError(e) ? t('admin.offline') : e.message);
    }
  }, [t]);
  useEffect(() => {
    load();
  }, [load]);

  async function act(d, body) {
    try {
      await api(`/api/admin/doctors/${d.id}`, { method: 'PATCH', body });
      load();
    } catch (e) {
      toast(e.message, { kind: 'error' });
    }
  }
  async function reset(d) {
    const ok = await ask({ title: t('admin.resetTitle'), message: t('admin.resetMsg', { name: d.name }), confirmLabel: t('access.reset'), danger: true });
    if (!ok) return;
    try {
      const r = await api(`/api/admin/doctors/${d.id}/activation`, { method: 'POST' });
      setQr(r);
      load();
    } catch (e) {
      toast(e.message, { kind: 'error' });
    }
  }
  async function disable(d) {
    const ok = await ask({ title: t('admin.disableTitle'), message: t('admin.disableMsg', { name: d.name }), confirmLabel: t('admin.disable'), danger: true });
    if (ok) act(d, { status: 'disabled' });
  }

  return (
    <>
      <PageHeader
        title={t('admin.title')}
        back="/settings"
        actions={
          <Button size="sm" icon="user-plus" onClick={() => setAdding(true)}>
            <span className="hidden sm:inline">{t('admin.addDoctor')}</span>
          </Button>
        }
      />
      <Page className="max-w-3xl">
        <p className="mb-4 text-sm text-neutral-500">{t('admin.intro')}</p>
        {error && <p className="mb-3 rounded-xl bg-amber-50 px-3 py-2.5 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">{error}</p>}
        {!list ? (
          !error && (
            <div className="flex justify-center p-10">
              <Spinner className="text-accent" />
            </div>
          )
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
      </Page>
      <AddDoctor
        open={adding}
        onClose={() => setAdding(false)}
        onCreated={(d) => {
          setAdding(false);
          setQr(d);
          load();
        }}
      />
      <Modal open={!!qr} onClose={() => setQr(null)} title={t('access.qrTitle', { name: qr?.name || '' })}>
        {qr?.activation && <ActivationCard activation={qr.activation} name={qr.name} who="doctor" />}
      </Modal>
    </>
  );
}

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
      setError(isNetworkError(e) ? t('admin.offline') : e.code === 'taken' ? t('patients.taken') : e.message);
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
        <div className="grid grid-cols-[auto_1fr_1fr] gap-3">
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
