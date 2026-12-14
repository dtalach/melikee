/**
 * The scheduled run (vercel.json → schedules.email-backups): emails every
 * backup that's due. Private: only Vercel's scheduler can call it.
 */
import { handleSchedule } from '@vercel/schedules';

import { runDue } from '../server/backup';

export const POST = handleSchedule(async (meta) => {
  const r = await runDue();
  console.log(`[backup] ${meta.name} ${meta.executionId}: sent ${r.sent}, failed ${r.failed}`);
});
