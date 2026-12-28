/** The connected APIs of one kind (direct selling, or partners): state, speed, on/off switch, check, export, delete. */
import { can, del, get, post, type User } from './api';
import { Badge, ButtonsTh, HealthBadge, Toggle, download, fmtDate, type useAsync } from './ui';
import { CATEGORY_NAMES } from './partner-list';

const speed = (ms: number | null) => (!ms ? '—' : ms < 100 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
const missingKeys = (c: any): boolean => (c.kind === 'builtin' ? !c.secrets.length : (c.definition.secrets || []).some((s: string) => !c.secrets.some((x: any) => x.name === s)));

export default function ConnectionTable({ list, user, a, reload }: { list: any[]; user: User; a: ReturnType<typeof useAsync<void>>; reload: () => Promise<void> }) {
  const manager = can(user, 'manager');
  const toggle = (c: any, on: boolean) => a.run(async () => { await post(`/connectors/${c.id}/enabled`, { enabled: on }); await reload(); });
  const check = (c: any) => a.run(async () => { await post(`/connectors/${c.id}/health`); await reload(); });
  const exportOne = (c: any) => a.run(async () => download(`${c.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.connector.json`, await get(`/connectors/${c.id}/export`)));
  const remove = (c: any) => { if (confirm(`Delete "${c.name}"? Its keys and version history are removed. Click, booking and commission records are kept.`)) a.run(async () => { await del(`/connectors/${c.id}`); await reload(); }); };
  return (
    <div class="card flush">
      <table class="t connections">
        <thead><tr><th>API</th><th>On the site</th><th>State</th><th class="n">Calls 24h</th><th class="n">Errors</th><th class="n">Answers in</th><ButtonsTh /></tr></thead>
        <tbody>
          {list.map((c) => {
            const noKey = missingKeys(c);
            return (
              <tr key={c.id}>
                <td>
                  <a href={`#/connectors/${c.id}`}><strong>{c.name}</strong></a>
                  <div class="muted small">{CATEGORY_NAMES[c.category] ?? c.category}{c.kind !== 'builtin' && <> <Badge>{c.definition.protocol?.toUpperCase()} · {c.definition.environment}</Badge></>}</div>
                </td>
                <td><Toggle checked={c.enabled} disabled={!manager || a.busy || (noKey && !c.enabled)} onChange={(v) => toggle(c, v)} label={c.enabled ? 'On' : 'Off'} /></td>
                <td class="state">{noKey ? <Badge tone="warn">Key missing</Badge> : <><HealthBadge status={c.health.status} />{typeof c.test === 'boolean' && <> <Badge tone={c.test ? 'warn' : 'ok'}>{c.test ? 'Test key' : 'Live key'}</Badge></>}</>}{!noKey && c.health.message && <div class="muted small">{c.health.message}</div>}{!noKey && c.health.checkedAt && <div class="muted small">{fmtDate(c.health.checkedAt)}</div>}</td>
                <td class="n" data-l="Calls 24h">{c.stats24h.calls}</td>
                <td class="n" data-l="Errors">{c.stats24h.errors}</td>
                <td class="n" data-l="Answers in">{speed(c.stats24h.avg_ms)}</td>
                <td class="actions">
                  <a class={'b sm ' + (noKey ? 'primary' : 'ghost')} href={`#/connectors/${c.id}${noKey && c.kind !== 'builtin' ? '/auth' : ''}`}>{noKey && manager ? 'Add key' : 'Settings'}</a>
                  {manager && !noKey && <button class="b ghost sm" onClick={() => check(c)} disabled={a.busy}>Check</button>}
                  {c.kind !== 'builtin' && <button class="b ghost sm" onClick={() => exportOne(c)}>Export</button>}
                  {can(user, 'super_admin') && c.kind !== 'builtin' && <button class="b ghost sm danger" onClick={() => remove(c)}>Delete</button>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
