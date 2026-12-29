import { expect,it } from 'vitest';
import { initialRoute } from '../src/studio/ui';
import { frame } from '../src/studio/Map';
const now=Date.parse('2026-12-29T12:00:00Z');
it('rejects invalid dates, cabin, count and identical airports from external links',()=>{
 const r=initialRoute(now,new URLSearchParams('from=DXB&to=DXB&depart=2027-02-31&adults=40&cabin=random'));
 expect(r.to).toBe('JED');expect(r.date).toBe('2027-01-12');expect(r.pax).toBe(1);expect(r.cabin).toBe('economy')
});
it('keeps route endpoints inside the default map bounds',()=>{
 const r=initialRoute(now,new URLSearchParams('from=JFK&to=JED'));
 const m=frame(r,false,1);
 expect(m.from.x).toBeGreaterThan(0);expect(m.from.x).toBeLessThan(100);
 expect(m.to.x).toBeGreaterThan(0);expect(m.to.x).toBeLessThan(100)
});
