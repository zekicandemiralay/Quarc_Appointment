import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { PageHeader, Page } from '../../components/AppShell';
import { Avatar, Card, EmptyState, Segmented } from '../../components/ui';
import DoctorFilter from '../../components/DoctorFilter';
import TreatmentPlans from '../../components/TreatmentPlans';
import PaymentPlans from '../../components/PaymentPlans';
import ClinicalNotes from '../../components/ClinicalNotes';
import { useMe, useMyDoctors } from '../../lib/hooks';
import useSettings from '../../store/settingsStore';

const TABS = ['treatment', 'payments', 'notes'];

/** The patient's records from their doctors: treatment, payments, notes shared with them (read only). */
export default function Records() {
  const { t } = useTranslation();
  const me = useMe();
  const { doctors } = useMyDoctors();
  const selected = useSettings((s) => s.selectedDoctor);
  const [params, setParams] = useSearchParams();
  const tab = TABS.includes(params.get('tab')) ? params.get('tab') : 'treatment';
  const shown = selected !== 'all' && doctors.some((d) => d.link.doctor_id === selected) ? doctors.filter((d) => d.link.doctor_id === selected) : doctors;

  const Section = { treatment: TreatmentPlans, payments: PaymentPlans, notes: ClinicalNotes }[tab];

  return (
    <>
      <PageHeader title={t('nav.records')} />
      <Page className="max-w-3xl">
        <div className="mb-4 flex flex-col gap-3">
          <Segmented
            className="w-full"
            value={tab}
            onChange={(v) => setParams(v === 'treatment' ? {} : { tab: v }, { replace: true })}
            options={[
              { value: 'treatment', label: t('records.treatment'), icon: 'clipboard' },
              { value: 'payments', label: t('records.payments'), icon: 'wallet' },
              { value: 'notes', label: t('records.notes'), icon: 'note' },
            ]}
          />
          <DoctorFilter />
        </div>
        {!doctors.length && (
          <Card>
            <EmptyState icon="stethoscope" title={t('records.noDoctors')} text={t('home.noDoctorsText')} />
          </Card>
        )}
        <div className="flex flex-col gap-8">
          {shown.map((d) => (
            <section key={d.link.id}>
              {shown.length > 1 && (
                <div className="mb-3 flex items-center gap-2">
                  <Avatar name={d.name} photo={d.profile?.photo} size={28} />
                  <h2 className="font-semibold">{d.name}</h2>
                </div>
              )}
              <Section patientId={me.id} doctorId={d.link.doctor_id} editable={false} />
            </section>
          ))}
        </div>
      </Page>
    </>
  );
}
