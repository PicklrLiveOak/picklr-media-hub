// Ideas: dump every idea on Claude in a chat, and it sorts, connects,
// prioritizes and plans them. The board beside the chat shows the result four
// ways: Board (by stage), Matrix (impact vs effort), Map (connections) and
// Plan (what to do now). Ideas are private unless you share them.
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { IDEA_PRIORITIES, IDEA_PRIORITY_STYLE, IDEA_STATUSES, IDEA_STATUS_HELP, ideaColor, setIdeaCategories } from '../lib/constants';
import { fmtDate } from '../lib/format';
import type { Idea, IdeaLink, IdeaMessage } from '../lib/types';
import { Avatar, PageHeader, Toast } from '../components/ui';
import { Icon, type IconName } from '../components/Icon';
import IdeaSheet from '../components/IdeaSheet';
import IdeaMap from '../components/IdeaMap';

type View = 'board' | 'matrix' | 'map' | 'plan';
const VIEWS: { key: View; label: string; icon: IconName }[] = [
  { key: 'board', label: 'Board', icon: 'board' },
  { key: 'matrix', label: 'Matrix', icon: 'grid' },
  { key: 'map', label: 'Map', icon: 'network' },
  { key: 'plan', label: 'Plan', icon: 'list' },
];
const QUICK = [
  { label: 'Organize everything', prompt: 'Organize all my ideas: clean up titles, group them into categories, merge duplicates and tag them.' },
  { label: 'Prioritize', prompt: 'Score every idea for impact and effort and set priorities. Keep Now to the top 3–5. Tell me why.' },
  { label: 'Find connections', prompt: 'Find the connections between my ideas and link the ones that belong together or build on each other.' },
  { label: 'Plan my week', prompt: 'Look at my Now ideas and make a plan for this week with concrete next steps on each.' },
  { label: 'What next?', prompt: 'What is the single best thing I should do next, and why?' },
];
const VIEW_KEY = 'picklr.ideas.view';

export default function Ideas() {
  const { me, can } = useAuth();
  // In-app Claude needs the ANTHROPIC_API_KEY secret; without it the panel is a
  // quick-capture box and Claude works through the Claude app connector instead.
  const [aiReady, setAiReady] = useState<boolean | null>(null);
  useEffect(() => {
    if (!can('ideas.ai')) { setAiReady(false); return; }
    supabase.functions.invoke('ideas-ai', { body: { status: true } })
      .then(({ data }) => setAiReady(!!(data as { ready?: boolean })?.ready), () => setAiReady(false));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const canAI = can('ideas.ai') && aiReady === true;
  const canConnector = can('claude.connect');
  const [ideas, setIdeas] = useState<Idea[] | null>(null);
  const [links, setLinks] = useState<IdeaLink[]>([]);
  const [msgs, setMsgs] = useState<IdeaMessage[]>([]);
  const [view, setViewState] = useState<View>(() => (localStorage.getItem(VIEW_KEY) as View) || 'board');
  const [pane, setPane] = useState<'chat' | 'ideas'>('chat'); // phones show one at a time
  const [scope, setScope] = useState<'all' | 'mine' | 'team'>('all');
  const [cat, setCat] = useState('');
  const [q, setQ] = useState('');
  const [archived, setArchived] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [toast, setToast] = useState('');
  const [fresh, setFresh] = useState<Set<string>>(new Set()); // ideas Claude just touched, briefly highlighted

  const setView = (v: View) => { setViewState(v); try { localStorage.setItem(VIEW_KEY, v); } catch { /* private mode */ } };

  const load = useCallback(async () => {
    const [i, l, m] = await Promise.all([
      supabase.from('ideas').select('*').eq('archived', archived).order('updated_at', { ascending: false }),
      supabase.from('idea_links').select('*'),
      supabase.from('idea_messages').select('*').order('created_at', { ascending: false }).limit(60),
    ]);
    setIdeas((i.data as Idea[]) ?? []);
    setLinks((l.data as IdeaLink[]) ?? []);
    setMsgs(((m.data as IdeaMessage[]) ?? []).reverse());
    return (i.data as Idea[]) ?? [];
  }, [archived]);
  useEffect(() => { load(); }, [load]);

  const all = ideas ?? [];
  const categories = useMemo(() => {
    const list = [...new Set(all.map((i) => i.category).filter(Boolean) as string[])].sort();
    setIdeaCategories(list);
    return list;
  }, [all]);
  const shown = useMemo(() => all.filter((i) => {
    if (scope === 'mine' && i.owner_id !== me?.id) return false;
    if (scope === 'team' && i.visibility !== 'team') return false;
    if (cat && i.category !== cat) return false;
    if (q && !`${i.title} ${i.body} ${i.tags.join(' ')} ${i.category ?? ''}`.toLowerCase().includes(q.toLowerCase())) return false;
    return true;
  }), [all, scope, cat, q, me?.id]);
  const shownIds = new Set(shown.map((i) => i.id));
  const shownLinks = links.filter((l) => shownIds.has(l.a_id) && shownIds.has(l.b_id));
  const open = all.find((i) => i.id === openId);
  const linkCount = (id: string) => links.filter((l) => l.a_id === id || l.b_id === id).length;

  // ---- Chat ----
  const [draft, setDraft] = useState('');
  const [thinking, setThinking] = useState(false);
  const [chatError, setChatError] = useState('');

  async function ask(text: string) {
    const message = text.trim();
    if (!message || thinking) return;
    setDraft(''); setChatError(''); setThinking(true);
    setMsgs((m) => [...m, { id: -Date.now(), role: 'user', body: message, actions: [], created_at: new Date().toISOString() }]);
    const before = new Map(all.map((i) => [i.id, i.updated_at]));
    const { data, error } = await supabase.functions.invoke('ideas-ai', { body: { message } });
    let failure = '';
    if (error) {
      failure = error.message;
      try { const b = await (error as { context?: Response }).context?.json(); if (b?.error) failure = b.error; } catch { /* not JSON */ }
    }
    const after = await load();
    setThinking(false);
    // Give the text back so nothing typed is lost
    if (failure) { setChatError(failure); setDraft((d) => d || message); return; }
    const touched = after.filter((i) => before.get(i.id) !== i.updated_at).map((i) => i.id);
    if (touched.length) {
      setFresh(new Set(touched));
      setTimeout(() => setFresh(new Set()), 4000);
    }
    if ((data as { actions?: string[] })?.actions?.length) setToast((data as { actions: string[] }).actions[0]);
  }

  async function jot() {
    const text = draft.trim();
    if (!text) return;
    const [first, ...rest] = text.split('\n');
    const title = first.length > 120 ? `${first.slice(0, 117)}…` : first;
    const body = [first.length > 120 ? first : '', ...rest].join('\n').trim();
    const { error } = await supabase.from('ideas').insert({ title, body });
    if (error) { setChatError(error.message); return; }
    setDraft(''); setToast('Jotted down');
    load();
  }

  async function clearChat() {
    if (!confirm('Clear your chat with Claude? Your ideas stay; only the conversation is removed.')) return;
    await supabase.from('idea_messages').delete().eq('user_id', me!.id);
    setMsgs([]);
  }

  async function moveTo(id: string, status: string) {
    const i = all.find((x) => x.id === id);
    if (!i || i.owner_id !== me?.id || i.status === status) return;
    setIdeas((xs) => xs!.map((x) => (x.id === id ? { ...x, status } : x)));
    const { error } = await supabase.from('ideas').update({ status }).eq('id', id);
    if (error) alert(error.message);
    load();
  }

  const mineCount = all.filter((i) => i.owner_id === me?.id).length;
  const nowCount = all.filter((i) => i.priority === 'Now' && i.status !== 'Done').length;

  return (
    <div className="space-y-3">
      <PageHeader title="Ideas" right={
        <div className="flex items-center gap-2 text-xs font-semibold">
          <span className="rounded-full bg-white border border-line px-2.5 py-1">{mineCount} yours</span>
          {nowCount > 0 && <span className="rounded-full bg-blue text-white px-2.5 py-1">{nowCount} for now</span>}
        </div>
      } />

      {/* Phone: switch between the chat and the board */}
      <div className="md:hidden flex rounded-xl bg-white border border-line p-1 text-sm font-semibold">
        {(['chat', 'ideas'] as const).map((p) => (
          <button key={p} onClick={() => setPane(p)} aria-pressed={pane === p}
            className={`flex-1 flex items-center justify-center gap-1.5 rounded-lg py-2 ${pane === p ? 'bg-ink text-cream' : 'text-stone-600'}`}>
            <Icon name={p === 'chat' ? 'sparkles' : 'bulb'} size={16} />{p === 'chat' ? (canAI ? 'Brain dump' : 'Jot it down') : `Ideas (${all.length})`}
          </button>
        ))}
      </div>

      <div className="md:grid md:grid-cols-[minmax(0,360px)_minmax(0,1fr)] md:gap-4 md:items-start">
        {/* ---------- Chat ---------- */}
        <section className={`${pane === 'chat' ? 'flex' : 'hidden'} md:flex flex-col card overflow-hidden md:sticky md:top-[4.5rem]
          h-[calc(100dvh-15rem)] min-h-[380px] md:h-[calc(100dvh-8.5rem)]`} aria-label="Chat with Claude">
          <div className="bg-ink text-cream px-3 py-2.5 flex items-center gap-2">
            <span className="grid place-items-center h-8 w-8 rounded-full bg-blue text-white"><Icon name="sparkles" size={18} /></span>
            <div className="flex-1 min-w-0">
              <div className="font-bold leading-tight">{canAI ? 'Brain dump with Claude' : 'Quick capture'}</div>
              <div className="text-[11px] text-cream/60 leading-tight">{canAI ? 'Say anything. It sorts, links and plans.' : 'Jot ideas here; organize them with Claude'}</div>
            </div>
            {msgs.length > 0 && <button className="text-cream/60 hover:text-cream text-xs font-semibold" onClick={clearChat}>Clear</button>}
          </div>

          <ChatLog msgs={msgs} thinking={thinking} canAI={canAI} canConnector={canConnector} onPick={(p) => ask(p)} />

          {chatError && <p className="mx-3 mb-2 rounded-lg bg-red-50 text-red-700 text-sm p-2">{chatError}</p>}

          {canAI && msgs.length > 0 && (
            <div className="flex gap-1.5 overflow-x-auto px-3 pb-2 shrink-0">
              {QUICK.map((x) => (
                <button key={x.label} disabled={thinking} onClick={() => ask(x.prompt)}
                  className="shrink-0 rounded-full border border-line bg-cream px-3 py-1 text-xs font-semibold hover:border-blue hover:text-blue disabled:opacity-50">{x.label}</button>
              ))}
            </div>
          )}

          <form className="border-t border-line p-2 flex items-end gap-2 bg-white shrink-0"
            onSubmit={(e) => { e.preventDefault(); if (canAI) ask(draft); else jot(); }}>
            <textarea className="input !py-2 resize-none max-h-40" rows={Math.min(5, Math.max(1, draft.split('\n').length))}
              value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Your idea"
              placeholder={canAI ? 'Spit out your ideas…' : 'Jot an idea…'}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) { e.preventDefault(); if (canAI) ask(draft); else jot(); } }} />
            {canAI && (
              <button type="button" className="btn btn-ghost !px-2.5 !py-2 text-xs" disabled={!draft.trim() || thinking} onClick={jot}
                title="Save as a raw idea without asking Claude">Jot</button>
            )}
            <button className="btn btn-primary !px-3 !py-2" disabled={!draft.trim() || thinking} aria-label={canAI ? 'Send to Claude' : 'Save idea'}>
              <Icon name={canAI ? 'send' : 'plus'} size={18} />
            </button>
          </form>
        </section>

        {/* ---------- Board ---------- */}
        <section className={`${pane === 'ideas' ? 'block' : 'hidden'} md:block space-y-3 min-w-0`} aria-label="Your ideas">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex rounded-xl bg-white border border-line p-1 text-sm font-semibold">
              {VIEWS.map((v) => (
                <button key={v.key} onClick={() => setView(v.key)} aria-pressed={view === v.key}
                  className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 ${view === v.key ? 'bg-ink text-cream' : 'text-stone-600 hover:text-ink'}`}>
                  <Icon name={v.icon} size={15} />{v.label}
                </button>
              ))}
            </div>
            <input className="input !py-1.5 !w-36 flex-1 min-w-[8rem]" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search ideas" />
          </div>

          <div className="flex gap-1.5 overflow-x-auto -mx-4 px-4 md:mx-0 md:px-0 pb-1">
            {(['all', 'mine', 'team'] as const).map((s) => (
              <Chip key={s} on={scope === s} onClick={() => setScope(s)}>{s === 'all' ? 'All' : s === 'mine' ? 'Mine' : <><Icon name="users" size={13} />Shared</>}</Chip>
            ))}
            <span className="w-px bg-line shrink-0 mx-1" />
            {categories.map((c) => (
              <Chip key={c} on={cat === c} onClick={() => setCat(cat === c ? '' : c)}>
                <span className="h-2 w-2 rounded-full" style={{ background: ideaColor(c) }} />{c}
              </Chip>
            ))}
            <Chip on={archived} onClick={() => setArchived(!archived)}>{archived ? 'Showing archived' : 'Archived'}</Chip>
          </div>

          {ideas === null ? <p className="text-sm text-stone-500">Loading…</p>
            : all.length === 0 ? <EmptyBoard canAI={canAI} archived={archived} onStart={() => setPane('chat')} />
            : shown.length === 0 ? <div className="card p-6 text-center text-sm text-stone-500">No ideas match.</div>
            : view === 'board' ? <BoardView ideas={shown} fresh={fresh} meId={me?.id} linkCount={linkCount} onOpen={setOpenId} onMove={moveTo} />
            : view === 'matrix' ? <MatrixView ideas={shown} onOpen={setOpenId} canAI={canAI} onAsk={() => { setPane('chat'); ask(QUICK[1].prompt); }} />
            : view === 'map' ? (
              <div className="space-y-2">
                <IdeaMap ideas={shown} links={shownLinks} onOpen={setOpenId} />
                <p className="text-xs text-stone-500">One cluster per category. Bigger dot = bigger impact, blue ring = Now. Hover a dot to see what it's linked to{canAI ? ' (ask Claude to “find connections” to add more)' : ''}. Drag to move, scroll or pinch to zoom, tap a dot to open it.</p>
              </div>
            )
            : <PlanView ideas={shown} meId={me?.id} onOpen={setOpenId} onChanged={load} />}

          {scope !== 'mine' && shown.some((i) => i.owner_id !== me?.id) && (
            <p className="text-xs text-stone-500 flex items-center gap-1.5"><Icon name="users" size={13} />Ideas with a face are shared by teammates: you can read and connect to them, but only they edit them.</p>
          )}
        </section>
      </div>

      {open && (
        <IdeaSheet idea={open} ideas={all} links={links} categories={categories} canAI={canAI}
          onClose={() => setOpenId(null)} onChanged={load} onAsk={(p) => { setPane('chat'); ask(p); }} />
      )}
      <Toast msg={toast} onDone={() => setToast('')} />
      <span className="sr-only" aria-live="polite">{thinking ? 'Claude is working' : ''}</span>
    </div>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button onClick={onClick} aria-pressed={on}
      className={`shrink-0 flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold border ${on ? 'bg-ink text-cream border-ink' : 'bg-white border-line text-stone-700'}`}>
      {children}
    </button>
  );
}

// ---------- Chat log ----------
function ChatLog({ msgs, thinking, canAI, canConnector, onPick }: { msgs: IdeaMessage[]; thinking: boolean; canAI: boolean; canConnector: boolean; onPick: (p: string) => void }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [msgs.length, thinking]);

  if (msgs.length === 0 && !thinking) {
    return (
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        <div className="text-center pt-4">
          <span className="inline-grid place-items-center h-14 w-14 rounded-2xl bg-blue/10 text-blue"><Icon name="bulb" size={30} /></span>
          <h2 className="h-display text-2xl mt-3">{canAI ? 'Empty your head' : 'Catch every idea'}</h2>
          <p className="text-sm text-stone-600 mt-1">{canAI
            ? 'Type or dictate everything you’ve been thinking about: half-ideas, rants, lists. Claude turns it into a board, links what belongs together, ranks it and plans the next move.'
            : 'Type an idea and tap +. It lands on your board as a Spark.'}</p>
        </div>
        {!canAI && <ClaudeAppCard canConnector={canConnector} />}
        {canAI && (
          <div className="space-y-2">
            <p className="label text-center !text-stone-500">Try one</p>
            {[
              'Ideas: a weekly “Fix your dink” tip reel, a member-of-the-month spotlight, a ladder league recap every Monday, and maybe a podcast with the pros?',
              'I want more people at Friday Night Mixers. Give me 5 ideas and rank them.',
              'Help me plan content for the holiday tournament',
            ].map((p) => (
              <button key={p} onClick={() => onPick(p)} className="block w-full text-left text-sm rounded-xl border border-line bg-cream hover:border-blue p-3">{p}</button>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto p-3 space-y-3">
      {msgs.map((m) => m.role === 'user' ? (
        <div key={m.id} className="flex justify-end">
          <p className="max-w-[85%] rounded-2xl rounded-br-md bg-blue text-white px-3 py-2 text-sm whitespace-pre-wrap break-words">{m.body}</p>
        </div>
      ) : (
        <div key={m.id} className="flex gap-2">
          <span className="grid place-items-center h-7 w-7 shrink-0 rounded-full bg-ink text-blue mt-0.5"><Icon name="sparkles" size={14} /></span>
          <div className="max-w-[88%] min-w-0 space-y-1.5">
            <p className="rounded-2xl rounded-tl-md bg-cream border border-line px-3 py-2 text-sm whitespace-pre-wrap break-words">{m.body}</p>
            {m.actions.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {m.actions.map((a, n) => <span key={n} className="flex items-center gap-1 rounded-full bg-emerald-50 text-emerald-800 text-[11px] font-semibold px-2 py-0.5"><Icon name="check" size={11} />{a}</span>)}
              </div>
            )}
          </div>
        </div>
      ))}
      {thinking && (
        <div className="flex gap-2 items-center">
          <span className="grid place-items-center h-7 w-7 shrink-0 rounded-full bg-ink text-blue"><Icon name="sparkles" size={14} className="animate-pulse" /></span>
          <span className="rounded-2xl bg-cream border border-line px-3 py-2 text-sm text-stone-600 flex items-center gap-2">
            Sorting your thoughts
            <span className="flex gap-1">{[0, 150, 300].map((d) => <span key={d} className="h-1.5 w-1.5 rounded-full bg-blue animate-bounce" style={{ animationDelay: `${d}ms` }} />)}</span>
          </span>
        </div>
      )}
      <div ref={end} />
    </div>
  );
}

// Shown when in-app Claude isn't set up: use Claude on your phone through the connector
function ClaudeAppCard({ canConnector }: { canConnector: boolean }) {
  return (
    <div className="rounded-xl border border-line bg-cream p-3 space-y-2 text-sm">
      <div className="font-bold flex items-center gap-1.5"><Icon name="sparkles" size={16} className="text-blue" />Organize with Claude on your phone</div>
      {canConnector ? (
        <>
          <p className="text-stone-600">Open the Claude app (with the Picklr Media Hub connector on) and talk it out. Claude adds, sorts, links, prioritizes and plans right here. Try:</p>
          <ul className="space-y-1">
            {['“Add these to my ideas in Media Hub: …”', '“Organize and prioritize my Media Hub ideas.”', '“Find connections between my ideas.”', '“Make a plan for my Now ideas this week.”'].map((t) => (
              <li key={t} className="rounded-lg bg-white border border-line px-2.5 py-1.5">{t}</li>
            ))}
          </ul>
          <p className="text-xs text-stone-500">Not connected yet? Claude → Settings → Connectors → Picklr Media Hub. Ideas you jot here show up for Claude too.</p>
        </>
      ) : (
        <p className="text-stone-600">Ask the admin to turn on <b>Use Claude as an assistant</b> for you, then add the Picklr Media Hub connector in the Claude app.</p>
      )}
    </div>
  );
}

function EmptyBoard({ canAI, archived, onStart }: { canAI: boolean; archived: boolean; onStart: () => void }) {
  if (archived) return <div className="card p-6 text-center text-sm text-stone-500">Nothing archived.</div>;
  return (
    <div className="card p-8 text-center space-y-2 border-dashed">
      <Icon name="bulb" size={34} className="mx-auto text-blue" />
      <div className="h-display text-2xl">No ideas yet</div>
      <p className="text-sm text-stone-600 max-w-sm mx-auto">{canAI ? 'Start talking to Claude. Every idea you mention shows up here, sorted by stage, scored and connected.' : 'Jot your first idea in the box.'}</p>
      <button className="btn btn-primary text-sm md:hidden" onClick={onStart}><Icon name="sparkles" size={16} />Start</button>
    </div>
  );
}

// ---------- Card ----------
function IdeaCard({ idea, fresh, links, onOpen, draggable, compact }: {
  idea: Idea; fresh?: boolean; links: number; onOpen: () => void; draggable?: boolean; compact?: boolean;
}) {
  const { me, person } = useAuth();
  const done = idea.next_steps.filter((s) => s.done).length;
  const owner = idea.owner_id !== me?.id ? person(idea.owner_id) : undefined;
  return (
    <button onClick={onOpen} draggable={draggable}
      onDragStart={(e: DragEvent) => { e.dataTransfer.setData('text/idea', idea.id); e.dataTransfer.effectAllowed = 'move'; }}
      className={`group block w-full text-left card p-2.5 pl-3.5 relative overflow-hidden hover:border-blue transition-shadow ${fresh ? 'ring-2 ring-blue shadow-lg' : ''}`}>
      <span className="absolute left-0 inset-y-0 w-1.5" style={{ background: ideaColor(idea.category) }} />
      <div className="flex items-start gap-2">
        <span className="font-bold text-sm leading-snug flex-1 min-w-0 break-words">{idea.title}</span>
        {owner && <Avatar person={owner} size={20} />}
      </div>
      {!compact && idea.body && <p className="text-xs text-stone-600 line-clamp-2 mt-1 break-words">{idea.body}</p>}
      <div className="flex flex-wrap items-center gap-1.5 mt-1.5 text-[11px] text-stone-600">
        {idea.priority && <span className={`rounded px-1.5 py-0.5 font-bold ${IDEA_PRIORITY_STYLE[idea.priority]}`}>{idea.priority}</span>}
        {idea.category && <span className="font-semibold" style={{ color: ideaColor(idea.category) }}>{idea.category}</span>}
        {(idea.impact || idea.effort) && <span title={`Impact ${idea.impact ?? '?'} of 5, effort ${idea.effort ?? '?'} of 5`}>Impact {idea.impact ?? '–'} · Effort {idea.effort ?? '–'}</span>}
        {links > 0 && <span className="flex items-center gap-0.5"><Icon name="link" size={11} />{links}</span>}
        {idea.next_steps.length > 0 && <span className="flex items-center gap-0.5"><Icon name="check" size={11} />{done}/{idea.next_steps.length}</span>}
        {idea.target_date && <span className="flex items-center gap-0.5"><Icon name="calendar" size={11} />{fmtDate(idea.target_date)}</span>}
        {idea.visibility === 'team' && !owner && <span className="flex items-center gap-0.5 text-blue"><Icon name="users" size={11} />Shared</span>}
      </div>
    </button>
  );
}

// ---------- Board (by stage) ----------
function BoardView({ ideas, fresh, meId, linkCount, onOpen, onMove }: {
  ideas: Idea[]; fresh: Set<string>; meId?: string; linkCount: (id: string) => number; onOpen: (id: string) => void; onMove: (id: string, status: string) => void;
}) {
  const [over, setOver] = useState('');
  const order = (i: Idea) => IDEA_PRIORITIES.indexOf(i.priority as never) >>> 0;
  return (
    <div className="flex gap-3 overflow-x-auto -mx-4 px-4 md:mx-0 md:px-0 pb-2 snap-x">
      {IDEA_STATUSES.map((s) => {
        const col = ideas.filter((i) => i.status === s).sort((a, b) => order(a) - order(b));
        return (
          <div key={s} className={`w-[230px] shrink-0 snap-start rounded-2xl p-2 space-y-2 transition-colors ${over === s ? 'bg-blue/10' : 'bg-ink/[0.04]'}`}
            onDragOver={(e) => { e.preventDefault(); setOver(s); }} onDragLeave={() => setOver('')}
            onDrop={(e) => { e.preventDefault(); setOver(''); const id = e.dataTransfer.getData('text/idea'); if (id) onMove(id, s); }}>
            <div className="px-1">
              <div className="flex items-baseline justify-between gap-2">
                <span className="h-display text-lg">{s}</span>
                <span className="text-xs font-bold text-stone-500">{col.length}</span>
              </div>
              <div className="text-[11px] text-stone-500">{IDEA_STATUS_HELP[s]}</div>
            </div>
            {col.map((i) => <IdeaCard key={i.id} idea={i} fresh={fresh.has(i.id)} links={linkCount(i.id)} onOpen={() => onOpen(i.id)} draggable={i.owner_id === meId} />)}
            {col.length === 0 && <div className="rounded-xl border-2 border-dashed border-line h-16" />}
          </div>
        );
      })}
    </div>
  );
}

// ---------- Matrix (impact vs effort) ----------
function MatrixView({ ideas, onOpen, canAI, onAsk }: { ideas: Idea[]; onOpen: (id: string) => void; canAI: boolean; onAsk: () => void }) {
  const scored = ideas.filter((i) => i.impact && i.effort && i.status !== 'Done');
  const unscored = ideas.filter((i) => !(i.impact && i.effort) && i.status !== 'Done');
  // Spread ideas that land on the same spot
  const seen: Record<string, number> = {};
  const quads = [
    { label: 'Quick wins', note: 'Do these first', cls: 'left-0 top-0 bg-blue/[0.07]' },
    { label: 'Big bets', note: 'Plan them well', cls: 'right-0 top-0 bg-violet-500/[0.06]' },
    { label: 'Easy extras', note: 'Fill gaps with these', cls: 'left-0 bottom-0 bg-emerald-500/[0.06]' },
    { label: 'Money pits', note: 'Rethink or park', cls: 'right-0 bottom-0 bg-stone-500/[0.07]' },
  ];
  return (
    <div className="space-y-3">
      <div className="card p-3">
        <div className="flex gap-1.5">
        <span className="[writing-mode:vertical-rl] rotate-180 text-center text-[11px] font-bold text-stone-500">IMPACT →</span>
        <div className="flex-1 min-w-0">
        <div className="relative aspect-[4/3] sm:aspect-[16/10]">
          {quads.map((qd) => (
            <div key={qd.label} className={`absolute w-1/2 h-1/2 ${qd.cls} p-2 flex flex-col ${qd.cls.includes('bottom-0') ? 'justify-end' : ''}`}>
              <div className="h-display text-base text-ink/70">{qd.label}</div>
              <div className="text-[11px] text-stone-500">{qd.note}</div>
            </div>
          ))}
          <div className="absolute inset-0 border border-line rounded" />
          <div className="absolute left-1/2 inset-y-0 border-l border-dashed border-line" />
          <div className="absolute top-1/2 inset-x-0 border-t border-dashed border-line" />
          {scored.map((i) => {
            const key = `${i.impact}-${i.effort}`;
            const n = (seen[key] = (seen[key] ?? -1) + 1);
            const x = ((i.effort! - 1) / 4) * 84 + 8;
            const y = (1 - (i.impact! - 1) / 4) * 76 + 12 + n * 9;
            const left = x <= 50; // the chip grows away from the nearest edge, so it never spills out
            return (
              <button key={i.id} onClick={() => onOpen(i.id)} title={`${i.title} · impact ${i.impact}, effort ${i.effort}`}
                className={`absolute -translate-y-1/2 ${left ? '-translate-x-2 pl-1 pr-2' : '-translate-x-[calc(100%-0.5rem)] flex-row-reverse pr-1 pl-2'} flex items-center gap-1 max-w-[46%] rounded-full bg-white border border-line shadow-sm py-0.5 text-[11px] font-semibold hover:border-blue hover:z-10`}
                style={{ left: `${x}%`, top: `${y}%` }}>
                <span className="h-3 w-3 rounded-full shrink-0" style={{ background: ideaColor(i.category) }} />
                <span className="truncate">{i.title}</span>
              </button>
            );
          })}
        </div>
        <div className="text-center text-[11px] font-bold text-stone-500 mt-1">EFFORT →</div>
        </div>
        </div>
      </div>
      {unscored.length > 0 && (
        <div className="card p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-sm">Not scored yet ({unscored.length})</span>
            {canAI && <button className="btn btn-dark !py-1 !px-2.5 text-xs" onClick={onAsk}><Icon name="sparkles" size={14} />Score them</button>}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {unscored.map((i) => (
              <button key={i.id} onClick={() => onOpen(i.id)} className="flex items-center gap-1 rounded-full border border-line px-2 py-0.5 text-xs hover:border-blue">
                <span className="h-2 w-2 rounded-full" style={{ background: ideaColor(i.category) }} />{i.title}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- Plan (what to do, in order) ----------
function PlanView({ ideas, meId, onOpen, onChanged }: { ideas: Idea[]; meId?: string; onOpen: (id: string) => void; onChanged: () => void }) {
  const active = ideas.filter((i) => i.status !== 'Done' && i.status !== 'Parked');
  const groups = [...IDEA_PRIORITIES.map((p) => ({ p, list: active.filter((i) => i.priority === p) })),
    { p: 'No priority', list: active.filter((i) => !i.priority) }].filter((g) => g.list.length);

  async function toggle(i: Idea, n: number) {
    const steps = i.next_steps.map((s, k) => (k === n ? { ...s, done: !s.done } : s));
    await supabase.from('ideas').update({ next_steps: steps }).eq('id', i.id);
    onChanged();
  }

  if (!groups.length) return <div className="card p-6 text-center text-sm text-stone-500">Nothing in motion. Set priorities to build your plan.</div>;
  return (
    <div className="space-y-4">
      {groups.map(({ p, list }) => (
        <div key={p} className="space-y-2">
          <h3 className="flex items-center gap-2"><span className={`rounded px-2 py-0.5 text-xs font-bold ${IDEA_PRIORITY_STYLE[p] ?? 'bg-stone-100 text-stone-500'}`}>{p}</span>
            <span className="text-xs text-stone-500">{list.length} idea{list.length > 1 ? 's' : ''}</span></h3>
          {list.sort((a, b) => (a.target_date ?? '9').localeCompare(b.target_date ?? '9')).map((i) => {
            const done = i.next_steps.filter((s) => s.done).length;
            const mine = i.owner_id === meId;
            return (
              <div key={i.id} className="card p-3 relative overflow-hidden">
                <span className="absolute left-0 inset-y-0 w-1.5" style={{ background: ideaColor(i.category) }} />
                <button className="flex items-start gap-2 w-full text-left" onClick={() => onOpen(i.id)}>
                  <span className="font-bold flex-1">{i.title}</span>
                  <span className="text-xs text-stone-500 shrink-0">{i.status}{i.target_date ? ` · ${fmtDate(i.target_date)}` : ''}</span>
                </button>
                {i.next_steps.length > 0 ? (
                  <>
                    <div className="h-1 rounded-full bg-cream overflow-hidden my-2"><div className="h-full bg-blue" style={{ width: `${(done / i.next_steps.length) * 100}%` }} /></div>
                    <ul className="space-y-1">
                      {i.next_steps.map((s, n) => (
                        <li key={n} className="flex items-start gap-2 text-sm">
                          <input type="checkbox" className="mt-1 h-4 w-4 accent-[#0075E7]" checked={s.done} disabled={!mine} onChange={() => toggle(i, n)} aria-label={s.text} />
                          <span className={s.done ? 'line-through text-stone-400' : ''}>{s.text}</span>
                        </li>
                      ))}
                    </ul>
                  </>
                ) : <p className="text-xs text-stone-500 mt-1">No next steps yet. Open it and tap “Plan it with Claude”.</p>}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
