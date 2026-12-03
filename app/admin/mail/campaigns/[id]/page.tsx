'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import toast from 'react-hot-toast';
import PageLoadingState from '@/components/PageLoadingState';
import CampaignLive from '@/components/admin/mail/CampaignLive';
import CampaignWizard from '@/components/admin/mail/CampaignWizard';
import { cardClass, mailApi } from '@/components/admin/mail/shared';

export default function MailCampaignPage() {
  const { id } = useParams<{ id: string }>();
  const [campaign, setCampaign] = useState<any>(null);
  const [missing, setMissing] = useState(false);

  const load = useCallback(async () => {
    try {
      const { data } = await mailApi(`/api/admin/mail/campaigns/${id}`);
      setCampaign(data);
    } catch (error) {
      toast.error((error as Error).message);
      setMissing(true);
    }
  }, [id]);

  useEffect(() => { void load(); }, [load]);

  if (missing) return <p role="alert" className={cardClass}>This campaign could not be found.</p>;
 if (!campaign) return <PageLoadingState label="Loading campaign" />;

  // The email can only be edited until sending starts. After that this is the
  // live view, because every recipient must get the same thing.
  return ['draft', 'scheduled'].includes(campaign.status)
    ? <CampaignWizard campaign={campaign} onChanged={setCampaign} />
    : <CampaignLive initial={campaign} />;
}
