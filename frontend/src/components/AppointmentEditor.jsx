import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { addDays, addMinutes, format, startOfDay } from 'date-fns';
import { Avatar, Button, ClinicDot, Input, Modal, PickerField, PopupList, Textarea } from './ui';
import Icon from './Icons';
import useUi, { toast } from '../store/uiStore';
import useSettings from '../store/settingsStore';
import { useAppointments, useClinics, useDirectory, useMe, usePatients } from '../lib/hooks';
import { DURATIONS, conflicts, minutesBetween } from '../lib/appt';
import { createAppointment, updateRow } from '../lib/data';
import { useFmt } from '../lib/format';

function nextSlot(now = new Date()) {
  const d = new Date(now);
  d.setSeconds(0, 0);
  const m = d.getMinutes();
  d.setMinutes(m < 30 ? 30 : 60);
  return d;
}

const TITLE_KEYS = ['examination', 'control', 'treatment', 'consultation', 'procedure', 'followUp'];

/** Create or edit an appointment (doctor). Opened through uiStore.openEditor({ appointment } | { defaults }). */
export default function AppointmentEditor() {
  const editor = useUi((s) => s.editor);
  const close = useUi((s) => s.closeEditor);
  if (!editor) return null;
  return <EditorForm key={editor.appointment?.id || 'new'} editor={editor} onClose={close} />;
}

function EditorForm({ editor, onClose }) {
  const { t } = useTranslation();
  const fmt = useFmt();
  const me = useMe();
  const dir = useDirectory();
  const patients = usePatients();
  const clinics = useClinics(me?.id);
  const defaultDuration = useSettings((s) => s.defaultDuration);
  const existing = editor.appointment || null;
  const defaults = editor.defaults || {};

  const initialStart = existing ? new Date(existing.start) : defaults.start ? new Date(defaults.start) : nextSlot();
  const [patientId, setPatientId] = useState(existing?.patient_id || defaults.patientId || '');
  const [clinicId, setClinicId] = useState(existing?.clinic_id ?? defaults.clinicId ?? null);
  const [date, setDate] = useState(format(initialStart, 'yyyy-MM-dd'));
  const [time, setTime] = useState(format(initialStart, 'HH:mm'));
  const [duration, setDuration] = useState(existing ? minutesBetween(existing.start, existing.end) : defaults.duration || defaultDuration);
  const [title, setTitle] = useState(existing?.title ?? '');
  const [description, setDescription] = useState(existing?.description ?? '');
  const [picker, setPicker] = useState(null); // 'patient' | 'clinic'
  const [busy, setBusy] = useState(false);

  const active = patients.filter((p) => p.link.status === 'active');
  const chosen = patients.find((p) => p.link.patient_id === patientId);

  // A newly picked patient brings their usual clinic.
  useEffect(() => {
    if (!existing && chosen && clinicId == null && chosen.link.clinic_id) setClinicId(chosen.link.clinic_id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientId]);
  // Only one clinic: use it.
  useEffect(() => {
    if (!existing && clinicId == null && clinics.length === 1) setClinicId(clinics[0].id);
  }, [clinics, clinicId, existing]);

  const start = useMemo(() => {
    const d = new Date(`${date}T${time || '00:00'}`);
    return Number.isNaN(d.getTime()) ? null : d;
  }, [date, time]);
  const end = start ? addMinutes(start, Number(duration) || 30) : null;

  const day = start ? startOfDay(start) : null;
  const sameDay = useAppointments(day, day ? addDays(day, 1) : null, { doctorId: me?.id });
  const clash = start ? conflicts(sameDay, { id: existing?.id, start: start.toISOString(), end: end.toISOString() }) : [];
  const clinic = clinics.find((c) => c.id === clinicId) || dir.clinics.get(clinicId);

  const valid = patientId && start && Number(duration) > 0;

  async function save() {
    if (!valid) return;
    setBusy(true);
    const fields = {
      clinic_id: clinicId || null,
      start: start.toISOString(),
      end: end.toISOString(),
      title: title.trim(),
      description: description.trim(),
    };
    try {
      if (existing) {
        const changed = Object.fromEntries(Object.entries(fields).filter(([k, v]) => (existing[k] ?? null) !== v));
        if (Object.keys(changed).length) await updateRow('appointments', existing.id, changed);
      } else {
        await createAppointment(me.id, { patient_id: patientId, ...fields });
      }
      toast(existing ? t('editor.saved') : t('editor.created'), { kind: 'success' });
      onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={existing ? t('editor.editTitle') : t('editor.newTitle')}
      footer={
        <>
          <Button variant="secondary" className="flex-1" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button className="flex-1" onClick={save} busy={busy} disabled={!valid}>
            {existing ? t('common.save') : t('editor.create')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <PickerField
          label={t('appt.patient')}
          placeholder={t('editor.pickPatient')}
          display={chosen?.name}
          leading={chosen ? <Avatar name={chosen.name} photo={chosen.profile?.photo} size={24} /> : <Icon name="user" size={18} className="text-neutral-400" />}
          onOpen={() => !existing && setPicker('patient')}
          hint={existing ? t('editor.patientFixed') : ''}
        />
        <PickerField
          label={t('appt.clinic')}
          optional
          placeholder={clinics.length ? t('editor.pickClinic') : t('editor.noClinicsYet')}
          display={clinic?.name}
          leading={clinic ? <ClinicDot color={clinic.color} /> : <Icon name="clinic" size={18} className="text-neutral-400" />}
          onOpen={() => setPicker('clinic')}
        />
        <div className="grid grid-cols-2 gap-3">
          <Input label={t('editor.date')} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          <Input label={t('editor.time')} type="time" value={time} step={300} onChange={(e) => setTime(e.target.value)} />
        </div>
        <div>
          <div className="mb-1.5 flex items-baseline justify-between text-sm font-medium text-neutral-700 dark:text-neutral-300">
            <span>{t('editor.duration')}</span>
            {end && <span className="text-xs font-normal text-neutral-500">{t('editor.until', { time: fmt.time(end) })}</span>}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {DURATIONS.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDuration(d)}
                className={`rounded-full px-3 py-1.5 text-sm font-medium transition ${
                  Number(duration) === d ? 'bg-accent text-white' : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-200'
                }`}
              >
                {d < 60 ? t('editor.min', { count: d }) : t('editor.hours', { count: d / 60 })}
              </button>
            ))}
            <input
              type="number"
              min={5}
              max={720}
              step={5}
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
              className="w-20 rounded-full border border-neutral-300 bg-transparent px-3 py-1.5 text-sm outline-none focus:border-accent dark:border-neutral-700"
              aria-label={t('editor.customMinutes')}
            />
          </div>
        </div>
        {clash.length > 0 && (
          <div className="flex gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
            <Icon name="alert" size={18} className="mt-0.5" />
            <div>
              <b>{t('editor.overlaps')}</b>
              {clash.map((c) => (
                <div key={c.id}>
                  {fmt.time(c.start)}–{fmt.time(c.end)} · {dir.patientName(c.patient_id)}
                </div>
              ))}
            </div>
          </div>
        )}
        <div>
          <Input label={t('editor.title')} placeholder={t('editor.titlePh')} value={title} onChange={(e) => setTitle(e.target.value)} />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {TITLE_KEYS.map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setTitle(t(`editor.types.${k}`))}
                className="rounded-full border border-neutral-200 px-2.5 py-1 text-xs text-neutral-600 hover:border-accent hover:text-accent dark:border-neutral-700 dark:text-neutral-300"
              >
                {t(`editor.types.${k}`)}
              </button>
            ))}
          </div>
        </div>
        <Textarea label={t('appt.description')} optional hint={t('editor.descriptionHint')} value={description} onChange={(e) => setDescription(e.target.value)} rows={3} />
      </div>

      <PopupList
        open={picker === 'patient'}
        onClose={() => setPicker(null)}
        title={t('editor.pickPatient')}
        searchable
        value={patientId}
        onPick={(v) => setPatientId(v)}
        emptyText={t('patients.none')}
        items={active.map((p) => ({
          value: p.link.patient_id,
          label: p.name,
          sub: `@${p.link.patient_username}`,
          leading: <Avatar name={p.name} photo={p.profile?.photo} size={32} />,
        }))}
      />
      <PopupList
        open={picker === 'clinic'}
        onClose={() => setPicker(null)}
        title={t('editor.pickClinic')}
        value={clinicId}
        onPick={(v) => setClinicId(v)}
        emptyText={t('clinics.none')}
        items={[
          { value: null, label: t('appt.noClinic'), leading: <Icon name="ban" size={18} className="text-neutral-400" /> },
          ...clinics.map((c) => ({ value: c.id, label: c.name, sub: c.address, leading: <ClinicDot color={c.color} size={14} /> })),
        ]}
      />
    </Modal>
  );
}
