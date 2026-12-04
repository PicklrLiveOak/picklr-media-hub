// Fixed lists used across the app. Keep these in sync with the CHECK
// constraints in supabase/migrations/*_core.sql.

export const STATUSES = [
  'New', 'In Strategy', 'Ready for Execution', 'In Production', 'Scheduled', 'Posted', 'On Hold',
] as const;

// Pillars and request categories are editable: see Admin → Setup (tables pillars / request_types).

export const PRIORITIES = ['Low', 'Normal', 'High', 'Urgent'] as const;
// Section is derived from status in the database (requests_section_sync); never edited in the UI.
export const SECTIONS = ['Strategy', 'Execution'] as const;

export type Status = (typeof STATUSES)[number];

// Tailwind classes for status chips
export const STATUS_STYLE: Record<string, string> = {
  'New': 'bg-blue text-white',
  'In Strategy': 'bg-blue/10 text-blue',
  'Ready for Execution': 'bg-ink text-cream',
  'In Production': 'bg-ink/10 text-ink',
  'Scheduled': 'bg-white text-blue border border-blue',
  'Posted': 'bg-emerald-50 text-emerald-800',
  'On Hold': 'bg-stone-200 text-stone-600',
};

export const PRIORITY_STYLE: Record<string, string> = {
  Low: 'text-stone-500', Normal: 'text-stone-700', High: 'text-orange-600 font-semibold', Urgent: 'text-red-600 font-bold',
};

// Every permission toggle shown on the Team page. `key` must match what the
// database policies check with has_perm().
export const PERMISSIONS: { group: string; key: string; label: string }[] = [
  { group: 'Sections they can open', key: 'section.requests', label: 'Requests' },
  { group: 'Sections they can open', key: 'section.board', label: 'Board' },
  { group: 'Sections they can open', key: 'section.calendar', label: 'Calendar' },
  { group: 'Sections they can open', key: 'section.chat', label: 'Chat' },
  { group: 'Sections they can open', key: 'section.insights', label: 'Insights' },
  { group: 'Sections they can open', key: 'section.library', label: 'Library (scripts & templates)' },
  { group: 'Sections they can open', key: 'section.ideas', label: 'Ideas (private brain-dump board)' },
  { group: 'Requests', key: 'requests.view_dept', label: "See all of their department's requests" },
  { group: 'Requests', key: 'requests.view_all', label: 'See every request' },
  { group: 'Requests', key: 'requests.manage', label: 'Manage requests (status, assignees, brief, tags)' },
  { group: 'Requests', key: 'requests.internal', label: 'See internal media-team comments' },
  { group: 'Workflow', key: 'team.strategy', label: 'Strategy team (sees & gets new requests, approves to Execution)' },
  { group: 'Workflow', key: 'team.execution', label: 'Execution team (sees & gets approved requests, schedules shoots)' },
  { group: 'Calendar', key: 'calendar.view_all', label: "See everyone's calendar (off = only their own)" },
  { group: 'Calendar', key: 'calendar.edit', label: 'Create & edit calendar items' },
  { group: 'Other', key: 'library.edit', label: 'Add & edit Library docs (scripts, hooks, templates)' },
  { group: 'Other', key: 'chat.create_groups', label: 'Create group chats' },
  { group: 'Other', key: 'insights.manage', label: 'Upload insights / connect Instagram' },
  { group: 'Other', key: 'ideas.ai', label: 'Use Claude in Ideas (organize, connect, prioritize, plan)' },
  { group: 'Other', key: 'claude.connect', label: 'Use Claude as an assistant (Claude app connector)' },
  { group: 'Other', key: 'team.manage', label: 'Manage team & see audit log (admin)' },
];

export const TIMEZONE = 'America/Chicago'; // San Antonio

export const CALENDAR_TYPES = ['Shoot', 'Club Event', 'Post', 'Livestream', 'Meeting', 'Deadline'] as const;
export const CALENDAR_STYLE: Record<string, string> = {
  Shoot: 'bg-blue text-white', 'Club Event': 'bg-emerald-600 text-white', Post: 'bg-violet-600 text-white',
  Livestream: 'bg-red-600 text-white', Meeting: 'bg-stone-700 text-white', Deadline: 'bg-amber-500 text-ink',
  Due: 'bg-amber-100 text-amber-900 border border-amber-300', Submitted: 'bg-stone-100 text-stone-700 border border-line',
  Event: 'bg-emerald-50 text-emerald-900 border border-emerald-300',
};
export const POST_STATUSES = ['Draft', 'Ready', 'Scheduled', 'Posted'] as const;
// Solid dot colors for the month grid on phones (the chip styles above are too pale for dots)
export const CALENDAR_DOT: Record<string, string> = {
  Shoot: 'bg-blue', 'Club Event': 'bg-emerald-600', Post: 'bg-violet-600', Livestream: 'bg-red-600',
  Meeting: 'bg-stone-700', Deadline: 'bg-amber-500', Due: 'bg-amber-500', Submitted: 'bg-stone-400', Event: 'bg-emerald-500',
};

export const LIBRARY_KINDS = ['Script', 'Hook', 'Shot list', 'Caption', 'Template', 'Notes', 'Other'] as const;
export const LIBRARY_STYLE: Record<string, string> = {
  Script: 'bg-blue text-white', Hook: 'bg-blue/10 text-blue', 'Shot list': 'bg-ink text-cream',
  Caption: 'bg-ink/10 text-ink', Template: 'bg-white text-ink border border-line', Notes: 'bg-stone-200 text-stone-700',
  Other: 'bg-stone-100 text-stone-600',
};

// ---- Ideas ----
export const IDEA_STATUSES = ['Spark', 'Exploring', 'Planned', 'Doing', 'Done', 'Parked'] as const;
export const IDEA_PRIORITIES = ['Now', 'Next', 'Later', 'Someday'] as const;
export const IDEA_STATUS_HELP: Record<string, string> = {
  Spark: 'Raw thought', Exploring: 'Thinking it through', Planned: 'Has a plan', Doing: 'In motion', Done: 'Shipped', Parked: 'Not now',
};
export const IDEA_PRIORITY_STYLE: Record<string, string> = {
  Now: 'bg-blue text-white', Next: 'bg-blue/10 text-blue', Later: 'bg-ink/10 text-ink', Someday: 'bg-stone-100 text-stone-500',
};
// Category colors are picked from this set by name, so a category keeps its color everywhere.
const IDEA_PALETTE = ['#0075E7', '#7C3AED', '#059669', '#E11D48', '#D97706', '#0891B2', '#DB2777', '#65A30D', '#9333EA', '#EA580C'];
const ideaColorMap = new Map<string, string>();
/** The Ideas page registers the categories in use so each one gets a different color. */
export function setIdeaCategories(categories: string[]) {
  ideaColorMap.clear();
  [...categories].sort((a, b) => a.localeCompare(b)).forEach((c, i) => ideaColorMap.set(c.toLowerCase(), IDEA_PALETTE[i % IDEA_PALETTE.length]));
}
export function ideaColor(category: string | null | undefined) {
  if (!category) return '#A8A29E';
  const known = ideaColorMap.get(category.toLowerCase());
  if (known) return known;
  let h = 0;
  for (const c of category.toLowerCase()) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return IDEA_PALETTE[h % IDEA_PALETTE.length];
}
