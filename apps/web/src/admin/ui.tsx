/** Small UI kit for the admin panel. */
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { ApiError } from './api';
import { Icon } from './icons';

/** `group`: for more than one box, each with a name of its own. */
export function Field(p: { label: string; hint?: ComponentChildren; children: ComponentChildren; wide?: boolean; group?: boolean }) {
  const look = 'fld' + (p.wide ? ' wide' : '');
  const inside = <><span class="fld-l">{p.label}</span>{p.children}{p.hint && <span class="fld-h">{p.hint}</span>}</>;
  return p.group ? <div class={look} role="group" aria-label={p.label}>{inside}</div> : <label class={look}>{inside}</label>;
}

/** `name`: what the box is called where no label stands beside it (the same for Area and Select) */
export function Text(p: { name?: string; value: string | number | undefined; onInput: (v: string) => void; placeholder?: string; type?: "text" | "password" | "email" | "url" | "search"; mono?: boolean; disabled?: boolean; autocomplete?: string }) {
  return <input aria-label={p.name} class={p.mono ? 'mono' : ''} {...({ type: p.type || 'text' } as any)} value={p.value ?? ''} placeholder={p.placeholder} disabled={p.disabled} autocomplete={p.autocomplete || 'off'} onInput={(e) => p.onInput((e.target as HTMLInputElement).value)} />;
}

export function Num(p: { value: number | undefined; onInput: (v: number) => void; min?: number; max?: number; step?: number }) {
  return <input type="number" value={p.value ?? ''} min={p.min} max={p.max} step={p.step} onInput={(e) => p.onInput(Number((e.target as HTMLInputElement).value))} />;
}

export function Area(p: { name?: string; value: string | undefined; onInput: (v: string) => void; rows?: number; placeholder?: string; mono?: boolean }) {
  return <textarea aria-label={p.name} class={p.mono === false ? '' : 'mono'} rows={p.rows || 6} value={p.value ?? ''} placeholder={p.placeholder} spellcheck={false} onInput={(e) => p.onInput((e.target as HTMLTextAreaElement).value)} />;
}

export function Select<T extends string>(p: { name?: string; value: T; options: (T | [T, string])[]; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <select aria-label={p.name} value={p.value} disabled={p.disabled} onChange={(e) => p.onChange((e.target as HTMLSelectElement).value as T)}>
      {p.options.map((o) => (Array.isArray(o) ? <option value={o[0]}>{o[1]}</option> : <option value={o}>{o}</option>))}
    </select>
  );
}

/** Without a label of its own it stands in a Field, whose label is its name. */
export function Toggle(p: { checked: boolean; onChange: (v: boolean) => void; label?: string; disabled?: boolean }) {
  const Tag = p.label ? 'label' : 'span';
  return (
    <Tag class="toggle">
      <input type="checkbox" role="switch" checked={p.checked} disabled={p.disabled} onChange={(e) => p.onChange((e.target as HTMLInputElement).checked)} />
      <span class="track" aria-hidden="true"></span>
      {p.label && <span>{p.label}</span>}
    </Tag>
  );
}

/** The head of a column of buttons: only read aloud. */
export const ButtonsTh = () => <th><span class="sr-only">Actions</span></th>;

export function Badge(p: { tone?: 'ok' | 'warn' | 'bad' | 'muted' | 'info'; children: ComponentChildren }) {
  return <span class={`bdg ${p.tone || 'muted'}`}>{p.children}</span>;
}

/** The way back to the list a page belongs to. */
export const Back = ({ href, children }: { href: string; children: ComponentChildren }) => <a href={href} class="back"><Icon name="back" size={14} /> {children}</a>;

/** Names and what belongs to them, side by side; on a phone below each other. */
export const Facts = ({ children }: { children: ComponentChildren }) => <dl class="facts">{children}</dl>;
export const Fact = ({ label, children }: { label: string; children: ComponentChildren }) => <div><dt>{label}</dt><dd>{children}</dd></div>;

export function healthTone(s: string): 'ok' | 'warn' | 'bad' | 'muted' {
  return s === 'healthy' ? 'ok' : s === 'degraded' ? 'warn' : s === 'down' ? 'bad' : 'muted';
}

export function HealthBadge({ status }: { status: string }) {
  const icon = status === 'healthy' ? '●' : status === 'degraded' ? '▲' : status === 'down' ? '■' : '○';
  return <Badge tone={healthTone(status)}>{icon} {status}</Badge>;
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null;
  const e = error as ApiError;
  return (
    <div class="err" role="alert">
      <strong>{e.message || String(error)}</strong>
      {e.issues?.length > 0 && <ul>{e.issues.slice(0, 30).map((i) => <li>{i}</li>)}</ul>}
    </div>
  );
}

export function useAsync<T>() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const run = async (fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true); setError(null);
    try { return await fn(); } catch (e) { setError(e); return undefined; } finally { setBusy(false); }
  };
  return { busy, error, run, setError };
}

export const fmtDate = (ms?: number | null) => (ms ? new Date(ms).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
/** Without the year as long as it is this one, for lists. */
export const shortDate = (ms: number) => { const d = new Date(ms); return d.toLocaleString('en-GB', { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }), hour: '2-digit', minute: '2-digit' }); };
/** "5 minutes ago"; further back than a week, the date. */
export function ago(ms: number): string {
  const min = Math.round((Date.now() - ms) / 60_000), of = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
  return min < 1 ? 'just now' : min < 60 ? of(min, 'minute') : min < 36 * 60 ? of(Math.round(min / 60), 'hour') : min < 8 * 1440 ? of(Math.round(min / 1440), 'day') : new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}
export const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

/** Collapsible JSON tree; leaves are clickable (used by the visual field mapper). */
export function JsonTree(p: { data: unknown; path?: string; onPick?: (path: string, value: unknown, isArray: boolean) => void; depth?: number; selected?: string; expand?: boolean }) {
  const { data, path = '$', onPick, depth = 0 } = p;
  // open the top levels and the whole first item of each list, so values are clickable right away
  const [open, setOpen] = useState(depth < 3 || (!!p.expand && depth < 10));
  if (data === null || typeof data !== 'object') {
    return (
      <button type="button" class={'leaf ' + (p.selected === path ? 'sel' : '')} title={path} onClick={() => onPick?.(path, data, false)}>
        <span class={'v ' + typeof data}>{JSON.stringify(data)?.slice(0, 120)}</span>
      </button>
    );
  }
  const isArr = Array.isArray(data);
  const entries = isArr ? (data as unknown[]).slice(0, 25).map((v, i) => [i, v] as const) : Object.entries(data as object).slice(0, 200);
  const childPath = (k: string | number) => (isArr ? `${path}[${k}]` : /^[A-Za-z_$][\w$-]*$/.test(String(k)) ? `${path}.${k}` : `${path}['${k}']`);
  return (
    <div class="tree">
      <button type="button" class="tog" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? '▾' : '▸'} {isArr ? `[${(data as unknown[]).length}]` : `{${Object.keys(data as object).length}}`}</button>
      {isArr && onPick && <button type="button" class="pick-list" onClick={() => onPick(path, data, true)} title="Use this array as the results list">use as results list</button>}
      {open && (
        <ul>
          {entries.map(([k, v]) => (
            <li><span class="k">{String(k)}:</span> <JsonTree data={v} path={childPath(k)} onPick={onPick} depth={depth + 1} selected={p.selected} expand={isArr ? k === 0 : p.expand} /></li>
          ))}
          {isArr && (data as unknown[]).length > 25 && <li class="muted">… {(data as unknown[]).length - 25} more</li>}
        </ul>
      )}
    </div>
  );
}

export function download(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
