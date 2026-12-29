import { describe, expect, it } from 'vitest';
import { amount, curve, dateKey, DAY, difference, period, reportCsv, scale, total } from '../src/admin/dashboard-data';
import { bookings, overview, sample } from '../src/admin/sample';

const now=Date.now();
const sales=overview(now).sales[0];

describe('TryPora dashboard periods',()=>{
  it.each([7,14,30])('compares adjacent %i-day periods without reusing a day',span=>{
    const p=period(sales,span);
    expect(p.rows).toHaveLength(span);
    expect(p.previous).toHaveLength(span);
    expect(p.previous.concat(p.rows)).toEqual(sales.trend!.slice(-2*span));
    expect(p.sum.flights+p.sum.hotels+p.sum.tours).toBe(p.sum.count);
    expect(amount(p.sum,'average')).toBe(Math.round(p.sum.sales/p.sum.count)/100);
    expect([p.sum.count,p.sum.sales]).toEqual(pairFor(span));
  });
  function pairFor(span:number){
    const confirmed=bookings.filter(b=>b.status==='confirmed'&&dateKey(b.created_at)>=dateKey(now-(span-1)*DAY));
    return [confirmed.length,confirmed.reduce((a,r)=>a+r.sell_minor,0)];
  }
  it('keeps existing 30-day totals when an older API lacks the series',()=>{
    const p=period({...sales,trend:undefined},30);
    expect(p.detailed).toBe(false);
    expect(p.sum.sales).toBe(sales.month[1]);
    expect(p.sum.margin).toBe(sales.margin);
    expect(p.previous).toEqual([]);
  });
  it('handles empty accounts, zero bases and negative margins',()=>{
    expect(amount(period(undefined,30).sum,'average')).toBe(0);
    expect(difference(12,0)).toBeNull();
    expect(difference(-30,-60)).toBe(50);
    expect(difference(103,125)).toBe(-17.6);
    expect(total([]).count).toBe(0);
  });
  it('draws valid curves for flat, negative and empty series',()=>{
    for(const v of [[0,0],[-10,-1,3,-5],[10],[]]){
      const {low,high,ticks}=scale(v);
      expect(high).toBeGreaterThan(low);
      expect(ticks[0]).toBe(high);
      expect(ticks.at(-1)).toBe(low);
      expect(low).toBeLessThanOrEqual(Math.min(...v));
      expect(high).toBeGreaterThanOrEqual(Math.max(...v));
      expect(curve(v,600,200,low,high)).not.toMatch(/NaN|Infinity/);
    }
  });
  it('exports only the requested dates and currency and labels demo sales',()=>{
    const rows=period(sales,7).rows;
    const csv=reportCsv(rows,'SAR',Date.UTC(2027,0,2),'test').trim().split('\r\n');
    expect(csv).toHaveLength(8);
    expect(csv[1]).toMatch(/^2026-12-27,Test,SAR,/);
    expect(csv[7]).toMatch(/^2027-01-02,Test,SAR,/);
    expect(csv[7].split(',')[3]).toBe((rows[6].sales/100).toFixed(2));
    expect(reportCsv(rows,'=1',now,'test')).not.toContain('=1');
  });
});

describe('Isolated admin sample data',()=>{
  it('reconciles each day with confirmed sales, including minor units and service counts',()=>{
    sales.trend!.forEach((p,i)=>{
      const rows=bookings.filter(b=>b.status==='confirmed'&&dateKey(b.created_at)===dateKey(now-(59-i)*DAY));
      expect(rows).toHaveLength(p.count);
      expect(rows.reduce((n,b)=>n+b.sell_minor,0)).toBe(p.sales);
      expect(rows.reduce((n,b)=>n+b.sell_minor-b.supplier_minor,0)).toBe(p.margin);
      for(const k of ['flights','hotels','tours'] as const) expect(rows.filter(b=>b.category===k)).toHaveLength(p[k]);
    });
  });
  it('links the inbox, search and customer lists without supplying operational endpoints',()=>{
    const item=overview(now).todo[0];
    expect(sample(item.href)).toMatchObject({counts:{requested:item.n},more:false});
    expect(sample('/find?q=TP-8731')).toMatchObject({bookings:[{ref:'TP-8731'}]});
    expect(sample('/crm/contacts/guest0')).toMatchObject({contact:{name:bookings[0].lead_name}});
    expect(sample('/sales/modes')).toMatchObject({live:0});
    expect(sample('/login')).toBeNull();
    expect(sample('/settings')).toBeNull();
    expect(sample('/me')).toMatchObject({user:{role:'viewer'}});
  });
});
