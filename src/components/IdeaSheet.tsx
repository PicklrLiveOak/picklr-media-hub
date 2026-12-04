// One idea, opened: edit everything, tick off steps, see and add connections,
// share with the team, or hand it to Claude to plan.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { IDEA_PRIORITIES, IDEA_STATUSES, IDEA_STATUS_HELP, ideaColor } from '../lib/constants';
import { fmtDateTime } from '../lib/format';
import type { Idea, IdeaLink, IdeaStep } from '../lib/types';
import { Avatar, ErrorNote, Field } from './ui';
import { Icon } from './Icon';

type Props = {
  idea: Idea; ideas: Idea[]; links: IdeaLink[]; categories: string[]; canAI: boolean;
  onClose: () => void; onChanged: () => void; onAsk: (prompt: string) => void;
};

export default function IdeaSheet({ idea, ideas, links, categories, canAI, onClose, onChanged, onAsk }: Props) {
  const { me, person, pillars } = useAuth();
  const mine = idea.owner_id === me?.id;
  const [d, setD] = useState<Idea>(idea);
  const [tagText, setTagText] = useState(idea.tags.join(', '));
  const [newStep, setNewStep] = useState('');
  const [linkTo, setLinkTo] = useState('');
  const [reqNumber, setReqNumber] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { setD(idea); setTagText(idea.tags.join(', ')); }, [idea]);
  useEffect(() => {
    if (!idea.request_id) { setReqNumber(null); return; }
    supabase.from('requests').select('number').eq('id', idea.request_id).maybeSingle().then(({ data }) => setReqNumber(data?.number ?? null));
  }, [idea.request_id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const set = <K extends keyof Idea>(k: K, v: Idea[K]) => setD((x) => ({ ...x, [k]: v }));
  const dirty = JSON.stringify({ ...d, tags: tagText }) !== JSON.stringify({ ...idea, tags: idea.tags.join(', ') });

  async function save(patch?: Partial<Idea>) {
    setBusy(true); setError('');
    const src = { ...d, ...patch };
    const row = {
      title: src.title.trim() || idea.title, body: src.body, category: src.category?.trim() || null,
      tags: tagText.split(',').map((t) => t.trim().replace(/^#/, '').toLowerCase()).filter(Boolean),
      status: src.status, priority: src.priority || null, impact: src.impact, effort: src.effort, pillar: src.pillar || null,
      target_date: src.target_date || null, next_steps: src.next_steps, plan: src.plan, visibility: src.visibility, archived: src.archived,
    };
    const { error } = await supabase.from('ideas').update(row).eq('id', idea.id);
    setBusy(false);
    if (error) { setError(error.message); return false; }
    onChanged();
    return true;
  }

  // Ticking a step saves straight away (it's the thing you do most)
  async function toggleStep(n: number) {
    const steps = d.next_steps.map((s, i) => (i === n ? { ...s, done: !s.done } : s));
    set('next_steps', steps);
    if (mine) await supabase.from('ideas').update({ next_steps: steps }).eq('id', idea.id).then(() => onChanged());
  }

  const connections = links.filter((l) => l.a_id === idea.id || l.b_id === idea.id)
    .map((l) => ({ link: l, other: ideas.find((i) => i.id === (l.a_id === idea.id ? l.b_id : l.a_id)) }))
    .filter((c) => c.other);

  async function addLink() {
    if (!linkTo) return;
    const [a_id, b_id] = [idea.id, linkTo].sort();
    const { error } = await supabase.from('idea_links').upsert({ a_id, b_id }, { onConflict: 'a_id,b_id' });
    if (error) setError(error.message); else { setLinkTo(''); onChanged(); }
  }
  async function removeLink(l: IdeaLink) {
    const { error } = await supabase.from('idea_links').delete().eq('a_id', l.a_id).eq('b_id', l.b_id);
    if (error) setError(error.message); else onChanged();
  }
  async function remove() {
    if (!confirm(`Delete "${idea.title}" for good? Archive it instead if you might want it back.`)) return;
    const { error } = await supabase.from('ideas').delete().eq('id', idea.id);
    if (error) setError(error.message); else { onChanged(); onClose(); }
  }

  const color = ideaColor(d.category);
  const done = d.next_steps.filter((s) => s.done).length;
  const owner = person(idea.owner_id);
  const ro = !mine;

  return (
    <div className="fixed inset-0 z-40 flex items-end md:items-center justify-center" role="dialog" aria-modal="true" aria-label={idea.title}>
      <button className="absolute inset-0 bg-ink/50" aria-label="Close" onClick={onClose} />
      <div className="relative bg-cream w-full md:max-w-2xl max-h-[92dvh] overflow-y-auto rounded-t-2xl md:rounded-2xl shadow-2xl pb-safe">
        <div className="h-2 rounded-t-2xl" style={{ background: color }} />
        <div className="p-4 space-y-4">
          <div className="flex items-start gap-2">
            <input className="input !text-xl !font-bold !bg-transparent !border-transparent focus:!bg-white !px-1" value={d.title} readOnly={ro}
              aria-label="Title" onChange={(e) => set('title', e.target.value)} />
            <button className="btn btn-ghost !p-2 shrink-0" onClick={onClose} aria-label="Close"><Icon name="close" size={18} /></button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs text-stone-600 -mt-2 px-1">
            {owner && <span className="flex items-center gap-1.5"><Avatar person={owner} size={18} />{mine ? 'Yours' : owner.full_name}</span>}
            <span>· Updated {fmtDateTime(idea.updated_at)}</span>
            {reqNumber && <Link to={`/r/${reqNumber}`} className="rounded-full bg-ink text-cream px-2 py-0.5 font-semibold">Request #{reqNumber}</Link>}
          </div>

          {mine && (
            <div className="flex rounded-xl bg-white border border-line p-1 text-sm font-semibold" role="radiogroup" aria-label="Who can see it">
              {(['private', 'team'] as const).map((v) => (
                <button key={v} role="radio" aria-checked={d.visibility === v} onClick={() => set('visibility', v)}
                  className={`flex-1 flex items-center justify-center gap-1.5 rounded-lg py-1.5 ${d.visibility === v ? 'bg-ink text-cream' : 'text-stone-600'}`}>
                  <Icon name={v === 'private' ? 'lock' : 'users'} size={15} />{v === 'private' ? 'Only me' : 'Shared with team'}
                </button>
              ))}
            </div>
          )}

          <Field label="Notes">
            <textarea className="input min-h-28" value={d.body} readOnly={ro} placeholder="What's the idea? Who's it for? Why now?"
              onChange={(e) => set('body', e.target.value)} />
          </Field>

          <div>
            <span className="label">Stage</span>
            <div className="flex flex-wrap gap-1.5">
              {IDEA_STATUSES.map((s) => (
                <button key={s} disabled={ro} title={IDEA_STATUS_HELP[s]} onClick={() => set('status', s)}
                  className={`rounded-full px-3 py-1 text-sm font-semibold border ${d.status === s ? 'bg-ink text-cream border-ink' : 'bg-white border-line text-stone-700'}`}>{s}</button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Priority">
              <select className="input" value={d.priority ?? ''} disabled={ro} onChange={(e) => set('priority', e.target.value || null)}>
                <option value="">Not set</option>
                {IDEA_PRIORITIES.map((p) => <option key={p}>{p}</option>)}
              </select>
            </Field>
            <Field label="Target date">
              <input className="input" type="date" value={d.target_date ?? ''} readOnly={ro} onChange={(e) => set('target_date', e.target.value || null)} />
            </Field>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <Scale label="Impact" hint="How big a payoff" value={d.impact} ro={ro} onChange={(v) => set('impact', v)} />
            <Scale label="Effort" hint="How much work" value={d.effort} ro={ro} onChange={(v) => set('effort', v)} />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Category">
              <input className="input" list="idea-cats" value={d.category ?? ''} readOnly={ro} maxLength={40} placeholder="e.g. Content"
                onChange={(e) => set('category', e.target.value)} />
              <datalist id="idea-cats">{categories.map((c) => <option key={c} value={c} />)}</datalist>
            </Field>
            <Field label="Pillar">
              <select className="input" value={d.pillar ?? ''} disabled={ro} onChange={(e) => set('pillar', e.target.value || null)}>
                <option value="">None</option>
                {pillars.filter((p) => p.active || p.name === d.pillar).map((p) => <option key={p.name}>{p.name}</option>)}
              </select>
            </Field>
          </div>
          <Field label="Tags (comma separated)">
            <input className="input" value={tagText} readOnly={ro} placeholder="reels, members, tournament" onChange={(e) => setTagText(e.target.value)} />
          </Field>

          <div className="card p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold">Next steps</span>
              {d.next_steps.length > 0 && <span className="text-xs text-stone-500">{done}/{d.next_steps.length} done</span>}
            </div>
            {d.next_steps.length > 0 && (
              <div className="h-1.5 rounded-full bg-cream overflow-hidden"><div className="h-full bg-blue transition-[width]" style={{ width: `${(done / d.next_steps.length) * 100}%` }} /></div>
            )}
            <ul className="space-y-1">
              {d.next_steps.map((s, n) => (
                <li key={n} className="flex items-start gap-2">
                  <input type="checkbox" className="mt-1 h-4 w-4 accent-[#0075E7]" checked={s.done} disabled={ro} onChange={() => toggleStep(n)} aria-label={s.text} />
                  <span className={`flex-1 text-sm ${s.done ? 'line-through text-stone-400' : ''}`}>{s.text}</span>
                  {mine && <button className="text-stone-400 hover:text-red-600" aria-label={`Remove step ${s.text}`}
                    onClick={() => set('next_steps', d.next_steps.filter((_, i) => i !== n) as IdeaStep[])}><Icon name="close" size={14} /></button>}
                </li>
              ))}
            </ul>
            {mine && (
              <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (!newStep.trim()) return; set('next_steps', [...d.next_steps, { text: newStep.trim(), done: false }]); setNewStep(''); }}>
                <input className="input !py-1.5" value={newStep} onChange={(e) => setNewStep(e.target.value)} placeholder="Add a step…" />
                <button className="btn btn-ghost !py-1.5 text-sm"><Icon name="plus" size={16} />Add</button>
              </form>
            )}
          </div>

          <Field label="Plan">
            <textarea className="input min-h-24 text-sm" value={d.plan} readOnly={ro} placeholder={canAI ? 'Tap “Plan it with Claude” below, or write your own.' : 'Goal, steps, timeline, who…'}
              onChange={(e) => set('plan', e.target.value)} />
          </Field>

          <div className="card p-3 space-y-2">
            <span className="font-bold flex items-center gap-1.5"><Icon name="link" size={16} />Connected ideas</span>
            {connections.length === 0 && <p className="text-sm text-stone-500">Nothing connected yet.</p>}
            <ul className="space-y-1.5">
              {connections.map(({ link, other }) => (
                <li key={other!.id} className="flex items-start gap-2 text-sm">
                  <span className="mt-1.5 h-2.5 w-2.5 rounded-full shrink-0" style={{ background: ideaColor(other!.category) }} />
                  <div className="flex-1 min-w-0">
                    <div className="font-semibold">{other!.title}</div>
                    {link.reason && <div className="text-xs text-stone-500">{link.reason}</div>}
                  </div>
                  <button className="text-stone-400 hover:text-red-600" aria-label={`Disconnect ${other!.title}`} onClick={() => removeLink(link)}><Icon name="close" size={14} /></button>
                </li>
              ))}
            </ul>
            <div className="flex gap-2">
              <select className="input !py-1.5 text-sm" value={linkTo} onChange={(e) => setLinkTo(e.target.value)} aria-label="Connect to">
                <option value="">Connect to…</option>
                {ideas.filter((i) => i.id !== idea.id && !connections.some((c) => c.other!.id === i.id)).map((i) => <option key={i.id} value={i.id}>{i.title}</option>)}
              </select>
              <button className="btn btn-ghost !py-1.5 text-sm" disabled={!linkTo} onClick={addLink}>Link</button>
            </div>
          </div>

          <ErrorNote error={error} />

          <div className="flex flex-wrap gap-2 sticky bottom-0 bg-cream py-2 -mx-4 px-4 border-t border-line">
            {mine && <button className="btn btn-primary" disabled={busy || !dirty} onClick={() => save()}>{busy ? 'Saving…' : dirty ? 'Save' : 'Saved'}</button>}
            {canAI && (
              <button className="btn btn-dark" onClick={async () => {
                if (mine && dirty && !(await save())) return;
                onAsk(`Make a practical plan for "${idea.title}": a short plan and 3–7 next steps, and set its priority.`); onClose();
              }}><Icon name="sparkles" size={16} />Plan it with Claude</button>
            )}
            {mine && <button className="btn btn-ghost" onClick={() => save({ archived: !idea.archived }).then((ok) => ok && onClose())}>{idea.archived ? 'Restore' : 'Archive'}</button>}
            {mine && <button className="btn btn-ghost text-red-600 ml-auto" onClick={remove} aria-label="Delete"><Icon name="trash" size={16} /></button>}
          </div>
          {ro && <p className="text-xs text-stone-500">Shared by {owner?.full_name ?? 'a teammate'}. Only they can change it; you can connect your own ideas to it.</p>}
        </div>
      </div>
    </div>
  );
}

function Scale({ label, hint, value, ro, onChange }: { label: string; hint: string; value: number | null; ro: boolean; onChange: (v: number | null) => void }) {
  return (
    <div>
      <span className="label">{label} <span className="font-normal text-stone-500">· {hint}</span></span>
      <div className="flex gap-1">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} disabled={ro} aria-label={`${label} ${n}`} aria-pressed={value === n} onClick={() => onChange(value === n ? null : n)}
            className={`flex-1 h-9 rounded-lg text-sm font-bold border ${value !== null && n <= value ? 'bg-blue text-white border-blue' : 'bg-white border-line text-stone-500'}`}>{n}</button>
        ))}
      </div>
    </div>
  );
}
