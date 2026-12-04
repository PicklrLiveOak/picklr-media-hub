// ideas-ai — the Claude behind the Ideas page.
//
// The page sends what you typed; this function adds it to your private chat,
// gives Claude your ideas (your own + the ones shared with the team) and a set
// of tools to capture, organize, connect, prioritize and plan them, then saves
// Claude's reply. Every database call runs AS YOU, so the normal permissions
// (RLS) apply: Claude can only change ideas you own.
//
// Needs: the ANTHROPIC_API_KEY secret (Supabase → Edge Functions → Secrets),
// and the person needs "section.ideas" + "ideas.ai" (admins have everything).
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import Anthropic from 'npm:@anthropic-ai/sdk';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const TZ = 'America/Chicago';
const MODEL = 'claude-opus-5-5';
const MAX_ROUNDS = 8;          // tool-use round trips per message
const TIME_BUDGET_MS = 110_000; // stay under the Edge Function wall clock

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

type Json = Record<string, any>;
type Idea = {
  id: string; owner_id: string; title: string; body: string; category: string | null; tags: string[]; status: string;
  priority: string | null; impact: number | null; effort: number | null; pillar: string | null; target_date: string | null;
  next_steps: { text: string; done: boolean }[]; plan: string; visibility: string; request_id: string | null; archived: boolean;
};
type Ctx = { db: SupabaseClient; me: Json; ideas: Idea[]; actions: string[]; canRequest: boolean };

const STATUSES = ['Spark', 'Exploring', 'Planned', 'Doing', 'Done', 'Parked'];
const PRIORITIES = ['Now', 'Next', 'Later', 'Someday'];
const ref = (id: string) => id.slice(0, 8);

function findIdea(ctx: Ctx, r: string) {
  const key = String(r ?? '').trim().replace(/^#/, '').toLowerCase();
  const hit = ctx.ideas.find((i) => i.id.startsWith(key));
  if (!key || !hit) throw new Error(`No idea with ref "${r}".`);
  return hit;
}
function mine(ctx: Ctx, i: Idea) {
  if (i.owner_id !== ctx.me.id) throw new Error(`"${i.title}" belongs to someone else; you can only change your own ideas.`);
}

/** Pull the editable fields out of a tool input, checking values. */
function fields(a: Json) {
  const row: Json = {};
  for (const k of ['title', 'body', 'category', 'pillar', 'plan'] as const) if (typeof a[k] === 'string') row[k] = a[k].trim();
  if (row.category === '') row.category = null;
  if (row.pillar === '') row.pillar = null;
  if (Array.isArray(a.tags)) row.tags = a.tags.map((t: string) => String(t).replace(/^#/, '').trim().toLowerCase()).filter(Boolean).slice(0, 12);
  if (a.status !== undefined) { if (!STATUSES.includes(a.status)) throw new Error(`status must be one of ${STATUSES.join(', ')}`); row.status = a.status; }
  if (a.priority !== undefined) { if (a.priority !== null && !PRIORITIES.includes(a.priority)) throw new Error(`priority must be one of ${PRIORITIES.join(', ')}`); row.priority = a.priority; }
  for (const k of ['impact', 'effort'] as const) if (a[k] !== undefined) {
    const n = Number(a[k]); if (!(n >= 1 && n <= 5)) throw new Error(`${k} must be 1–5`); row[k] = Math.round(n);
  }
  if (a.target_date !== undefined) row.target_date = a.target_date || null;
  if (Array.isArray(a.next_steps)) row.next_steps = a.next_steps.slice(0, 20).map((s: Json | string) =>
    typeof s === 'string' ? { text: s, done: false } : { text: String(s.text ?? ''), done: !!s.done }).filter((s: Json) => s.text);
  return row;
}

const IDEA_PROPS = {
  title: { type: 'string', description: 'Short, punchy name (under 80 chars)' },
  body: { type: 'string', description: 'The idea in their words, cleaned up. Keep their details.' },
  category: { type: 'string', description: 'A short theme bucket, e.g. "Content", "Events", "Growth", "Ops". Reuse existing categories when they fit.' },
  tags: { type: 'array', items: { type: 'string' } },
  status: { type: 'string', enum: STATUSES },
  priority: { type: 'string', enum: PRIORITIES },
  impact: { type: 'integer', minimum: 1, maximum: 5, description: '1 = small, 5 = huge payoff' },
  effort: { type: 'integer', minimum: 1, maximum: 5, description: '1 = an hour, 5 = a big project' },
  pillar: { type: 'string', description: 'A content pillar, only when it clearly fits one' },
  target_date: { type: 'string', description: 'YYYY-MM-DD' },
};

const TOOLS: (Anthropic.Tool & { run: (ctx: Ctx, a: Json) => Promise<unknown> })[] = [
  {
    name: 'add_ideas',
    description: 'Capture one or more new ideas. Split a brain dump into separate ideas. Do not add something that is already on the board; update it instead.',
    input_schema: { type: 'object', properties: { ideas: { type: 'array', items: { type: 'object', properties: IDEA_PROPS, required: ['title'] } } }, required: ['ideas'] },
    async run(ctx, a) {
      const rows = (a.ideas ?? []).slice(0, 25).map((x: Json) => ({ ...fields(x), title: String(x.title).slice(0, 200) }));
      if (!rows.length) throw new Error('No ideas given.');
      // defaultToNull: false → fields a row leaves out get the column default, not null
      const { data, error } = await ctx.db.from('ideas').insert(rows, { defaultToNull: false }).select('*');
      if (error) throw error;
      ctx.ideas.push(...(data as Idea[]));
      ctx.actions.push(`Added ${rows.length} idea${rows.length > 1 ? 's' : ''}`);
      return (data as Idea[]).map((i) => ({ ref: ref(i.id), title: i.title }));
    },
  },
  {
    name: 'update_idea',
    description: 'Change an idea you own: retitle, rewrite, categorize, set status/priority/impact/effort/date, replace next_steps (a checklist), write a plan, or append notes.',
    input_schema: { type: 'object', properties: {
      ref: { type: 'string', description: 'The idea ref (first 8 characters of its id)' }, ...IDEA_PROPS,
      append_body: { type: 'string', description: 'Text to add under the existing notes' },
      next_steps: { type: 'array', items: { type: 'object', properties: { text: { type: 'string' }, done: { type: 'boolean' } }, required: ['text'] },
        description: 'Replaces the whole checklist; keep finished steps marked done.' },
      plan: { type: 'string', description: 'A short plan in plain text / simple markdown: goal, steps, timeline, who, what success looks like.' },
    }, required: ['ref'] },
    async run(ctx, a) {
      const i = findIdea(ctx, a.ref); mine(ctx, i);
      const row = fields(a);
      if (typeof a.append_body === 'string' && a.append_body.trim()) row.body = `${row.body ?? i.body}\n\n${a.append_body.trim()}`.trim();
      if (!Object.keys(row).length) return 'Nothing to change.';
      const { data, error } = await ctx.db.from('ideas').update(row).eq('id', i.id).select('*').single();
      if (error) throw error;
      Object.assign(i, data);
      ctx.actions.push(`Updated "${i.title}"`);
      return { ok: true, ref: ref(i.id) };
    },
  },
  {
    name: 'connect_ideas',
    description: 'Link ideas that belong together, build on each other, or share an audience/event. Give a short reason for each link.',
    input_schema: { type: 'object', properties: { links: { type: 'array', items: { type: 'object', properties: {
      a: { type: 'string' }, b: { type: 'string' }, reason: { type: 'string' } }, required: ['a', 'b', 'reason'] } } }, required: ['links'] },
    async run(ctx, a) {
      const rows = (a.links ?? []).slice(0, 40).map((l: Json) => {
        const [x, y] = [findIdea(ctx, l.a).id, findIdea(ctx, l.b).id].sort();
        if (x === y) throw new Error('Cannot link an idea to itself.');
        return { a_id: x, b_id: y, reason: String(l.reason ?? '').slice(0, 300) };
      });
      const { error } = await ctx.db.from('idea_links').upsert(rows, { onConflict: 'a_id,b_id', defaultToNull: false });
      if (error) throw error;
      ctx.actions.push(`Made ${rows.length} connection${rows.length > 1 ? 's' : ''}`);
      return { ok: true, linked: rows.length };
    },
  },
  {
    name: 'disconnect_ideas',
    description: 'Remove a link between two ideas.',
    input_schema: { type: 'object', properties: { a: { type: 'string' }, b: { type: 'string' } }, required: ['a', 'b'] },
    async run(ctx, a) {
      const [x, y] = [findIdea(ctx, a.a).id, findIdea(ctx, a.b).id].sort();
      const { error } = await ctx.db.from('idea_links').delete().eq('a_id', x).eq('b_id', y);
      if (error) throw error;
      ctx.actions.push('Removed a connection');
      return { ok: true };
    },
  },
  {
    name: 'merge_ideas',
    description: 'Fold duplicate or overlapping ideas into one: their notes are appended to the kept idea and they are archived.',
    input_schema: { type: 'object', properties: { keep: { type: 'string' }, merge: { type: 'array', items: { type: 'string' } } }, required: ['keep', 'merge'] },
    async run(ctx, a) {
      const keep = findIdea(ctx, a.keep); mine(ctx, keep);
      const others = (a.merge ?? []).map((r: string) => findIdea(ctx, r)).filter((i: Idea) => i.id !== keep.id);
      others.forEach((o: Idea) => mine(ctx, o));
      const body = [keep.body, ...others.map((o: Idea) => `— from "${o.title}": ${o.body}`.trim())].filter(Boolean).join('\n\n').slice(0, 20000);
      const tags = [...new Set([...keep.tags, ...others.flatMap((o: Idea) => o.tags)])].slice(0, 12);
      const { error } = await ctx.db.from('ideas').update({ body, tags }).eq('id', keep.id);
      if (error) throw error;
      const { error: e2 } = await ctx.db.from('ideas').update({ archived: true }).in('id', others.map((o: Idea) => o.id));
      if (e2) throw e2;
      Object.assign(keep, { body, tags });
      others.forEach((o: Idea) => { o.archived = true; });
      ctx.actions.push(`Merged ${others.length} into "${keep.title}"`);
      return { ok: true };
    },
  },
  {
    name: 'archive_ideas',
    description: 'Archive ideas the person says are dead or done with (they can restore them later). Prefer status "Parked" for "not now".',
    input_schema: { type: 'object', properties: { refs: { type: 'array', items: { type: 'string' } } }, required: ['refs'] },
    async run(ctx, a) {
      const list = (a.refs ?? []).map((r: string) => findIdea(ctx, r));
      list.forEach((i: Idea) => mine(ctx, i));
      const { error } = await ctx.db.from('ideas').update({ archived: true }).in('id', list.map((i: Idea) => i.id));
      if (error) throw error;
      list.forEach((i: Idea) => { i.archived = true; });
      ctx.actions.push(`Archived ${list.length}`);
      return { ok: true };
    },
  },
  {
    name: 'create_request_from_idea',
    description: 'Turn an idea into a real media request on the Board (only when the person asks to make it happen / submit it). Links the request to the idea.',
    input_schema: { type: 'object', properties: {
      ref: { type: 'string' }, type: { type: 'string', description: 'A request type from the list in the context' },
      details: { type: 'string' }, needed_by: { type: 'string', description: 'YYYY-MM-DD' }, priority: { type: 'string', enum: ['Low', 'Normal', 'High', 'Urgent'] },
    }, required: ['ref', 'type'] },
    async run(ctx, a) {
      if (!ctx.canRequest) throw new Error('This person cannot submit requests.');
      const i = findIdea(ctx, a.ref); mine(ctx, i);
      const row: Json = { title: i.title, type: a.type, details: a.details ?? i.body ?? null, needed_by: a.needed_by ?? i.target_date ?? null,
        requester_id: ctx.me.id };
      if (i.pillar) row.pillar = i.pillar;
      if (a.priority) row.priority = a.priority;
      const { data, error } = await ctx.db.from('requests').insert(row).select('id, number').single();
      if (error) throw error;
      await ctx.db.from('ideas').update({ request_id: data.id, status: i.status === 'Spark' || i.status === 'Exploring' ? 'Planned' : i.status }).eq('id', i.id);
      ctx.actions.push(`Submitted request #${data.number}`);
      return { ok: true, number: data.number };
    },
  },
];

const SYSTEM = `You are Claude, the idea partner inside Picklr Media Hub, the media department's app at The Picklr Live Oak (a pickleball club in San Antonio, TX).
This is the person's private brain-dump space. They throw ideas at you in any shape: fragments, rambles, lists, voice-memo style. Your job is to turn that into an organized, connected, prioritized idea board and to help them decide and plan.

How to work:
- Capture first. When they dump ideas, split them into separate ideas with add_ideas: a clear title, their details in the body (cleaned up, nothing lost), a category, a few tags, and a first guess at impact and effort. New ideas start as "Spark".
- Don't duplicate. If something matches an idea already on the board, update or append to it instead, or merge true duplicates.
- Connect. Link ideas that share an audience, event, format or goal, or where one unlocks another (connect_ideas, with a short reason).
- Prioritize honestly. Impact 1–5 and effort 1–5. Priority: Now (this week/next couple of weeks), Next, Later, Someday. Quick wins (high impact, low effort) usually go Now. Keep "Now" short: three to five ideas at most.
- Plan. When asked to plan, write a short practical plan on the idea and a checklist of concrete next steps (3–7 small steps, the first one doable today). Use dates in San Antonio time.
- Statuses: Spark (raw), Exploring (thinking it through), Planned (has a plan), Doing, Done, Parked (not now).
- Only change ideas the person owns (owner "you"). Ideas shared by teammates are read-only context: you can connect your ideas to them.
- Only create a media request when they clearly ask to make an idea real or submit it.
- Use the tools to make changes; never claim a change you didn't make. Refer to ideas by title, never by ref.

Your reply (after the tools) is shown in a small chat panel on a phone. Keep it short and lively: a one-line takeaway, then a few bullets of what you did or what you recommend, then at most one question that moves them forward. Plain text with simple "- " bullets; no headings, no tables.`;

function snapshot(ctx: Ctx, extra: Json) {
  const active = ctx.ideas.filter((i) => !i.archived);
  const lines = active.map((i) => {
    const bits = [`ref ${ref(i.id)}`, i.owner_id === ctx.me.id ? 'owner you' : `shared by ${extra.names[i.owner_id] ?? 'a teammate'}`,
      `status ${i.status}`, i.priority && `priority ${i.priority}`, i.impact && `impact ${i.impact}`, i.effort && `effort ${i.effort}`,
      i.category && `category ${i.category}`, i.tags.length && `tags ${i.tags.join(',')}`, i.pillar && `pillar ${i.pillar}`,
      i.target_date && `target ${i.target_date}`, i.visibility === 'team' && 'shared', i.request_id && 'has request'].filter(Boolean).join(' | ');
    const steps = i.next_steps.length ? `\n   steps: ${i.next_steps.map((s) => `${s.done ? '[x]' : '[ ]'} ${s.text}`).join('; ')}` : '';
    const plan = i.plan ? `\n   plan: ${i.plan.slice(0, 600).replace(/\n+/g, ' / ')}` : '';
    return `- "${i.title}" (${bits})${i.body ? `\n   notes: ${i.body.slice(0, 800).replace(/\n+/g, ' / ')}` : ''}${steps}${plan}`;
  });
  const links = extra.links.map((l: Json) => `- ${ref(l.a_id)} ↔ ${ref(l.b_id)}${l.reason ? `: ${l.reason}` : ''}`);
  return `<context>
Today: ${new Date().toLocaleDateString('en-US', { timeZone: TZ, weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}
Person: ${ctx.me.full_name}
Content pillars: ${extra.pillars.join(', ') || 'none'}
Request types: ${extra.types.join(', ') || 'none'}${ctx.canRequest ? '' : ' (this person cannot submit requests)'}
Ideas on the board (${active.length}):
${lines.join('\n') || '(none yet)'}
Connections:
${links.join('\n') || '(none yet)'}
</context>`;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const started = Date.now();

  const token = req.headers.get('Authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return json({ error: 'Sign in required' }, 401);
  const admin = createClient(SUPABASE_URL, SERVICE, { auth: { persistSession: false } });
  const { data: u, error: authErr } = await admin.auth.getUser(token);
  if (authErr || !u.user) return json({ error: 'Your session expired. Sign in again.' }, 401);
  const { data: me } = await admin.from('profiles').select('id, full_name, role, active, permissions').eq('id', u.user.id).maybeSingle();
  const can = (p: string) => !!me?.active && (me.role === 'admin' || me.permissions.includes(p));
  if (!can('section.ideas') || !can('ideas.ai')) return json({ error: 'Ask the admin to turn on "Use Claude in Ideas" for you.' }, 403);

  const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
  let input: Json = {};
  try { input = await req.json(); } catch { /* empty */ }
  // The page asks once whether in-app Claude is set up (it works fine without it,
  // through the Claude app connector instead)
  if (input.status) return json({ ready: !!apiKey });
  if (!apiKey) return json({ error: 'Claude isn’t connected yet: the admin needs to add the ANTHROPIC_API_KEY secret in Supabase.' }, 503);

  const message = String(input.message ?? '').trim();
  if (!message) return json({ error: 'Say something first.' }, 400);
  if (message.length > 8000) return json({ error: 'That’s a lot at once. Send it in a couple of pieces (8,000 characters max).' }, 400);

  const db = createClient(SUPABASE_URL, ANON, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${token}` } } });

  // Save what they said first, so it's never lost even if Claude fails
  const { error: e0 } = await db.from('idea_messages').insert({ role: 'user', body: message });
  if (e0) return json({ error: e0.message }, 400);

  const [ideasQ, linksQ, histQ, pillarsQ, typesQ, teamQ] = await Promise.all([
    db.from('ideas').select('*').eq('archived', false).order('updated_at', { ascending: false }).limit(300),
    db.from('idea_links').select('a_id, b_id, reason'),
    db.from('idea_messages').select('role, body, actions').order('created_at', { ascending: false }).limit(21),
    db.from('pillars').select('name').eq('active', true).order('sort'),
    db.from('request_types').select('name').eq('active', true).order('sort'),
    admin.from('profiles').select('id, full_name'),
  ]);
  const ctx: Ctx = { db, me: me!, ideas: (ideasQ.data ?? []) as Idea[], actions: [], canRequest: can('section.requests') };
  const names = Object.fromEntries((teamQ.data ?? []).map((p: Json) => [p.id, p.full_name]));

  // Earlier chat (oldest first), without the message we just saved
  const history = ((histQ.data ?? []) as Json[]).slice(1).reverse();
  const messages: Anthropic.Beta.BetaMessageParam[] = [];
  for (const h of history) {
    const text = h.role === 'assistant' && h.actions?.length ? `${h.body}\n\n[Changes made: ${h.actions.join('; ')}]` : h.body;
    const role = h.role === 'assistant' ? 'assistant' : 'user';
    const last = messages.at(-1);
    if (last?.role === role) last.content = `${last.content}\n\n${text}`;
    else messages.push({ role, content: text });
  }
  while (messages[0]?.role === 'assistant') messages.shift();
  const ctxText = snapshot(ctx, { names, links: linksQ.data ?? [], pillars: (pillarsQ.data ?? []).map((p: Json) => p.name), types: (typesQ.data ?? []).map((t: Json) => t.name) });
  const now: Anthropic.Beta.BetaMessageParam = { role: 'user', content: [{ type: 'text', text: ctxText }, { type: 'text', text: message }] };
  if (messages.at(-1)?.role === 'user') messages.push({ role: 'assistant', content: '(noted)' });
  messages.push(now);

  const client = new Anthropic({ apiKey });
  const tools = TOOLS.map(({ run: _run, ...t }) => t);
  let reply = '';
  try {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const res = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 16000,
        system: SYSTEM,
        tools,
        messages,
        output_config: { effort: 'medium' },
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
      } as any);

      const text = res.content.filter((b) => b.type === 'text').map((b: any) => b.text).join('\n').trim();
      if (res.stop_reason === 'refusal') { reply = text || 'I can’t help with that one. Try rephrasing?'; break; }
      if (res.stop_reason !== 'tool_use') { reply = text; break; }

      messages.push({ role: 'assistant', content: res.content as any });
      const results = await Promise.all(res.content.filter((b) => b.type === 'tool_use').map(async (b: any) => {
        const tool = TOOLS.find((t) => t.name === b.name);
        try {
          if (!tool) throw new Error(`Unknown tool ${b.name}`);
          const out = await tool.run(ctx, (b.input ?? {}) as Json);
          return { type: 'tool_result' as const, tool_use_id: b.id, content: typeof out === 'string' ? out : JSON.stringify(out) };
        } catch (e) {
          return { type: 'tool_result' as const, tool_use_id: b.id, is_error: true, content: (e as Error).message ?? String(e) };
        }
      }));
      messages.push({ role: 'user', content: results });
      if (Date.now() - started > TIME_BUDGET_MS) {
        reply = 'I made a first pass (see the changes below). Say "keep going" and I’ll finish the rest.';
        break;
      }
    }
  } catch (e) {
    const err = e as any;
    const msg = err?.status === 429 ? 'Claude is busy right now. Try again in a minute.'
      : err?.status === 401 ? 'The Claude API key isn’t valid. The admin needs to update ANTHROPIC_API_KEY.'
      : `Claude hit a snag: ${err?.message ?? e}`;
    if (!ctx.actions.length) return json({ error: msg }, 502);
    reply = `${msg} (Some changes were saved.)`;
  }
  if (!reply) reply = ctx.actions.length ? 'Done.' : 'Hmm, I didn’t get that. Try again?';

  await db.from('idea_messages').insert({ role: 'assistant', body: reply.slice(0, 30000), actions: ctx.actions });
  return json({ reply, actions: ctx.actions });
});
