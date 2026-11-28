import { useTranslation } from 'react-i18next';
import { Avatar } from './ui';
import useSettings from '../store/settingsStore';
import { useMyDoctors } from '../lib/hooks';

/** Patient: choose whose appointments / records to show — one doctor, or all. Hidden with only one doctor. */
export default function DoctorFilter({ className = '', always }) {
  const { t } = useTranslation();
  const { doctors } = useMyDoctors();
  const selected = useSettings((s) => s.selectedDoctor);
  const update = useSettings((s) => s.update);
  if (doctors.length < 2 && !always) return null;
  const chip = (active) =>
    `flex items-center gap-2 whitespace-nowrap rounded-full py-1 pl-1 pr-3 text-sm font-medium transition ${
      active ? 'bg-accent text-white shadow-sm' : 'bg-white text-neutral-700 ring-1 ring-neutral-200 hover:bg-neutral-50 dark:bg-neutral-900 dark:text-neutral-200 dark:ring-neutral-700'
    }`;
  const valid = selected === 'all' || doctors.some((d) => d.link.doctor_id === selected);
  const current = valid ? selected : 'all';
  return (
    <div className={`-mx-1 flex gap-2 overflow-x-auto px-1 py-0.5 [scrollbar-width:none] ${className}`}>
      {doctors.length > 1 && (
        <button type="button" className={`${chip(current === 'all')} !pl-3`} onClick={() => update({ selectedDoctor: 'all' })}>
          {t('doctors.all')}
        </button>
      )}
      {doctors.map((d) => (
        <button key={d.link.id} type="button" className={chip(current === d.link.doctor_id)} onClick={() => update({ selectedDoctor: d.link.doctor_id })}>
          <Avatar name={d.name} photo={d.profile?.photo} size={26} />
          {d.name}
        </button>
      ))}
    </div>
  );
}
