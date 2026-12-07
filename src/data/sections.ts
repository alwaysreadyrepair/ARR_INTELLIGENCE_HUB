/* Every section of the Hub, in one list. The sidebar, the command palette, the coming-soon page and the access rules
 * all read it. A section with `soon` has no page of its own and no data: the catch-all route renders what it will do
 * and what it is waiting on. `static` marks a built page that shows no data family, so mock rules don't hide it. */
export interface Section {
  path: string;
  label: string;
  icon: string;
  soon?: { does: string; needs: string };
  static?: true;
}
export interface SectionGroup { label: string; items: Section[] }

const SERA = 'Sera customer and job data in Supabase';
const SEND = 'A sending channel (email or text) and customer data';

export const NAV_GROUPS: SectionGroup[] = [
  { label: 'Intelligence', items: [
    { path: '/', label: 'Overview', icon: 'overview' },
    { path: '/properties', label: 'Properties', icon: 'home' },
    { path: '/markets', label: 'Market Intelligence', icon: 'chart' },
    { path: '/weather', label: 'Weather Intelligence', icon: 'weather' }
  ] },
  { label: 'Data operations', items: [
    { path: '/coverage', label: 'Data Coverage', icon: 'map' },
    { path: '/imports', label: 'Imports', icon: 'import' },
    { path: '/quality', label: 'Data Quality', icon: 'shield' }
  ] },
  { label: 'Growth', items: [
    { path: '/seo', label: 'SEO & AEO', icon: 'globe' },
    { path: '/traffic', label: 'Web Analytics', icon: 'pulse' }
  ] },
  { label: 'Outreach', items: [
    { path: '/campaigns', label: 'Campaigns', icon: 'megaphone', soon: { does: 'One-time sends to a group of customers, with a start and an end, a calendar that flags overlaps, and results shown as counts.', needs: SEND } },
    { path: '/initiatives', label: 'Initiatives', icon: 'rocket', soon: { does: 'Ongoing conversations with a goal, such as a maintenance reminder or a follow-up after a job.', needs: SEND } },
    { path: '/journeys', label: 'Customer journeys', icon: 'flow', soon: { does: 'A step-by-step path each customer follows: wait, message, branch on the reply.', needs: SEND } }
  ] },
  { label: 'Shared inbox', items: [
    { path: '/inbox', label: 'Inbox', icon: 'inbox', soon: { does: 'One queue for every customer conversation, with assignment, snooze and a record of what the assistant did.', needs: 'A connected messaging channel' } }
  ] },
  { label: 'Customers', items: [
    { path: '/leads', label: 'Leads', icon: 'users', static: true },
    { path: '/people', label: 'People', icon: 'users', soon: { does: 'A directory of customers with their homes, jobs and contact preferences, plus a queue for merging duplicates.', needs: SERA } },
    { path: '/segments', label: 'Segments', icon: 'layers', soon: { does: 'Saved groups of customers defined by filters, re-evaluated on a schedule.', needs: SERA } },
    { path: '/pipelines', label: 'Pipelines', icon: 'columns', soon: { does: 'Stages a lead or an estimate moves through, as a board.', needs: SERA } },
    { path: '/events', label: 'Events', icon: 'bolt', soon: { does: 'A timeline of what customers did: booked, paid, cancelled, called back.', needs: SERA } },
    { path: '/objects', label: 'Objects', icon: 'box', soon: { does: 'Records tied to a customer, such as equipment, memberships and estimates.', needs: SERA } }
  ] },
  { label: 'Self-service', items: [
    { path: '/help-centers', label: 'Help centers', icon: 'help', soon: { does: 'A public site of answers customers ask for most, with a live preview while you style it.', needs: 'A place to publish and an article editor' } },
    { path: '/popups', label: 'Pop-ups', icon: 'popup', soon: { does: 'Small prompts on the website that capture a lead.', needs: 'A script on the ARR website' } },
    { path: '/forms', label: 'Forms', icon: 'form', soon: { does: 'Forms and registrations you can place on a page.', needs: 'A script on the ARR website' } },
    { path: '/templates', label: 'Templates', icon: 'template', soon: { does: 'Reusable messages for email and text, with approval before first use.', needs: SEND } }
  ] },
  { label: 'Assistant', items: [
    { path: '/agent-studio', label: 'Agent Studio', icon: 'bot', soon: { does: 'Where the assistant is shaped: who it is, how it speaks, what it can and cannot do. Every change is shown as a before and after and needs approval.', needs: 'An assistant connected to the Hub' } },
    { path: '/chat', label: 'Chat', icon: 'chat', soon: { does: 'Ask the Hub a question in plain words and see the steps it took to answer.', needs: 'An assistant connected to the Hub' } }
  ] },
  { label: 'Configuration', items: [
    { path: '/integrations', label: 'Integrations', icon: 'plug', static: true },
    { path: '/settings', label: 'Settings', icon: 'gear', static: true },
    { path: '/projects', label: 'Projects & API', icon: 'key' }
  ] }
];

/** Reached from the Settings page, not the sidebar. */
export const SETTINGS_PAGES: Section[] = [
  { path: '/settings/roles', label: 'Roles', icon: 'shield', static: true },
  { path: '/settings/language', label: 'Language & region', icon: 'globe', soon: { does: 'The language and time zone the Hub and the assistant use.', needs: 'More than one language to offer' } },
  { path: '/settings/channels', label: 'Channels', icon: 'chat', soon: { does: 'Email, text and web chat connections, each with its own setup checklist.', needs: 'A messaging provider' } },
  { path: '/settings/shared-inbox', label: 'Shared inbox', icon: 'inbox', soon: { does: 'The inbox side panel, quick replies and labels.', needs: 'The inbox' } },
  { path: '/settings/sensitive-data', label: 'Sensitive data', icon: 'lock', soon: { does: 'Hide personal fields from teammates and from the assistant, field by field.', needs: SERA } },
  { path: '/settings/smart-sending', label: 'Smart sending', icon: 'clock', soon: { does: 'A limit on how often one person hears from ARR, and a cooldown between sends.', needs: SEND } },
  { path: '/settings/webhooks', label: 'Webhooks', icon: 'link', soon: { does: 'Notify another system when something happens in the Hub.', needs: 'Events worth sending' } },
  { path: '/settings/environments', label: 'Environments', icon: 'layers', soon: { does: 'Named sets of values, so staging and production can differ.', needs: 'Customer journeys' } },
  { path: '/settings/billing', label: 'Usage and cost', icon: 'chart', soon: { does: 'What paid data calls cost by day and by type.', needs: 'Cost records from the SEO refresh' } }
];

const ALL: Section[] = [
  ...NAV_GROUPS.flatMap((g) => g.items),
  ...SETTINGS_PAGES,
  {
    path: '/seo/aeo-tracker', label: 'AEO tracker', icon: 'globe',
    soon: { does: 'Track how often AI answers mention or cite ARR and check whether search crawlers can reach the site.', needs: 'A published tracker report' }
  }
];
export const sectionAt = (path: string): Section | undefined => ALL.find((s) => s.path === path);
/** True for a section that shows no data family: a coming-soon page or a static one. Exact paths only. */
export const showsNoData = (path: string): boolean => { const s = sectionAt(path); return !!s && (!!s.soon || !!s.static); };
