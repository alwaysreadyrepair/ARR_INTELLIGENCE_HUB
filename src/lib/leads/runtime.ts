import { recoverLeadDeliveries } from './create.ts';
import { createGa4LeadSender } from './ga4.ts';
import { getLeadStore } from './store.ts';

let scheduled = false;

export function startLeadRecovery(env: NodeJS.ProcessEnv) {
  if (scheduled) return;
  scheduled = true;
  const store = getLeadStore(env);
  if (!store) return;
  let send: ReturnType<typeof createGa4LeadSender>;
  try { send = createGa4LeadSender(env); }
  catch { console.warn('GA4 lead recovery could not start because its configuration is incomplete.'); }
  if (!send) return;
  const deliver = send;
  let running = false;
  setInterval(async () => {
    if (running) return;
    running = true;
    try { await recoverLeadDeliveries(store, deliver); }
    catch { console.warn('Could not check the GA4 lead delivery queue.'); }
    finally { running = false; }
  }, 30_000).unref();
}
