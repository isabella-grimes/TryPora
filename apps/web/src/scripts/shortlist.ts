/** Customer-side trip board. Only public fare summaries are retained, no traveller details or supplier IDs. */
import type { NormalizedOffer } from '@gracelink/core/schema';
import { esc, money, duration, locale } from './common';
export interface Shortlisted { key:string; category:string; name:string; route:string; price:number; currency:string; detail:string; search:string; at:number }
const KEY = 'trypora-shortlist-v1';
const ar = () => locale() === 'ar';
const l = (en:string, arabic:string) => ar() ? arabic : en;
export function saved(): Shortlisted[] {
  try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v.filter(x => x && typeof x.key === 'string' && typeof x.price === 'number' && /^\/(ar\/)?search\/\?/.test(x.search)).slice(0,30) : []; } catch { return []; }
}
function store(v:Shortlisted[]) { try { localStorage.setItem(KEY,JSON.stringify(v.slice(0,30))); return true; } catch { return false; } }
export function remove(key:string) { return store(saved().filter(x=>x.key!==key)); }
function summary(o:NormalizedOffer):Shortlisted {
  const search = location.pathname + location.search;
  return {key:search+'|'+o.id,category:o.category,name:o.hotel_name||o.airline_name||o.title||o.provider_name,route:[o.origin,o.destination].filter(Boolean).join(' → ')||o.city||o.location||'',price:o.display_price??o.price,currency:o.display_currency??o.currency,detail:o.category==='flights'?[duration(o.duration),o.stops===0?l('Nonstop','مباشر'):o.stops!=null?l(o.stops+(o.stops===1?' stop':' stops'),o.stops+' توقف'): '',o.baggage].filter(Boolean).join(' · '):[o.room_name,o.rating?o.rating+'/10':'',o.board].filter(Boolean).join(' · '),search,at:Date.now()};
}
export function initShortlist(box:HTMLElement, list:()=>NormalizedOffer[]) {
  const stage = document.querySelector<HTMLElement>('[data-trip-actions]'); if (!stage) return;
  const chosen = new Set<string>();
  stage.innerHTML = '<button type="button" data-compare-show></button><a href="'+(ar()?'/ar':'')+'/saved/">'+l('Saved trips','الرحلات المحفوظة')+'</a><span role="status" data-trip-status></span>';
  const show = stage.querySelector<HTMLButtonElement>('[data-compare-show]')!, status=stage.querySelector<HTMLElement>('[data-trip-status]')!;
  const dialog=document.createElement('dialog'); dialog.className='compare-dialog'; document.body.append(dialog);
  function sync() {
    const offers=list(); for(const id of chosen) if(!offers.some(o=>o.id===id)) chosen.delete(id);
    const keys=new Set(saved().map(x=>x.key));
    for(const card of box.querySelectorAll<HTMLElement>('[data-id]')) {
      const o=offers.find(o=>o.id===card.dataset.id); if(!o)continue;
      if(!card.querySelector('[data-save-trip]')) { const bar=document.createElement('div');bar.className='trip-tools';bar.innerHTML='<button type="button" data-save-trip></button><button type="button" data-compare-trip></button>';card.append(bar); }
      const isSaved=keys.has(summary(o).key), isChosen=chosen.has(o.id);
      const saveBtn=card.querySelector<HTMLButtonElement>('[data-save-trip]')!,compareBtn=card.querySelector<HTMLButtonElement>('[data-compare-trip]')!;
      saveBtn.textContent=isSaved?l('Saved ✓','تم الحفظ ✓'):l('Save trip','احفظ الرحلة');saveBtn.setAttribute('aria-pressed',String(isSaved));
      compareBtn.textContent=isChosen?l('Selected ✓','تم الاختيار ✓'):l('Compare','قارن');compareBtn.setAttribute('aria-pressed',String(isChosen));
    }
    show.textContent=l('Compare selected','قارن المختارة')+' ('+chosen.size+'/3)';show.disabled=chosen.size<2;
  }
  box.addEventListener('click',e=>{
    const b=(e.target as HTMLElement).closest<HTMLButtonElement>('[data-save-trip],[data-compare-trip]'); if(!b)return;
    const o=list().find(o=>o.id===b.closest<HTMLElement>('[data-id]')?.dataset.id); if(!o)return;
    if(b.hasAttribute('data-save-trip')){const item=summary(o),all=saved(),exists=all.some(x=>x.key===item.key);const ok=exists?remove(item.key):store([item,...all]);status.textContent=ok?(exists?l('Removed from saved trips','تمت الإزالة'):l('Saved to your trip board','تم الحفظ')):l('Browser storage unavailable','التخزين غير متاح');}
    else if(chosen.has(o.id))chosen.delete(o.id);else if(chosen.size<3)chosen.add(o.id);else status.textContent=l('Choose up to three offers','اختر ثلاثة عروض كحد أقصى');
    sync();
  });
  show.addEventListener('click',()=>{const items=list().filter(o=>chosen.has(o.id)).map(summary);dialog.innerHTML='<div class="section-title"><h2>'+l('Compare your options','قارن خياراتك')+'</h2></div><div class="compare-grid">'+items.map(x=>'<article><h3>'+esc(x.name)+'</h3><p>'+esc(x.route)+'</p><dl><dt>'+l('Total price','السعر الإجمالي')+'</dt><dd>'+esc(money(x.price,x.currency))+'</dd><dt>'+l('Details','التفاصيل')+'</dt><dd>'+esc(x.detail||'—')+'</dd></dl></article>').join('')+'</div><form method="dialog"><button class="btn btn-gold" style="margin-top:18px">'+l('Close','إغلاق')+'</button></form>';dialog.showModal();});
  // Only react to result list insertion/removal; our own per-card decorations don't trigger this observer.
  new MutationObserver(sync).observe(box,{childList:true});
  sync();
}
export function initSaved() {
  const where=document.querySelector<HTMLElement>('[data-saved-trips]');if(!where)return;
  function render(){where!.innerHTML=saved().map(x=>'<article class="destination"><div><h3>'+esc(x.name)+'</h3><p>'+esc(x.route)+' · '+esc(x.detail)+'</p><strong>'+esc(money(x.price,x.currency))+'</strong><p>'+l('Saved price snapshot. Search again for current availability.','السعر المحفوظ تقديري. ابحث مجدداً للتوفر الحالي.')+'</p></div><div class="trip-tools"><a href="'+esc(x.search)+'">'+l('Search again','ابحث مجدداً')+'</a><button type="button" data-remove="'+esc(x.key)+'">'+l('Remove','إزالة')+'</button></div></article>').join('')||'<p class="notice">'+l('No saved trips yet. Search and save the offers you like.','لا توجد رحلات محفوظة. ابحث واحفظ العروض التي تعجبك.')+'</p>';}
  where.addEventListener('click',e=>{const b=(e.target as HTMLElement).closest<HTMLButtonElement>('[data-remove]');if(b){remove(b.dataset.remove!);render();}});render();
}
