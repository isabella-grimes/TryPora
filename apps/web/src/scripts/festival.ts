/** All time is local to this view. Pausing or hiding the page stops the film clock. */
const duration = 16;
const tau = 2 * Math.PI;
const colors = ['#ffbb58','#ffe9b4','#ff9672','#ffc874','#ffe5a6','#ffd27a'];
const rand = (a: number,b: number) => a + Math.random() * (b-a);

function fireworks(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('2d');
  if (!context) return;
  const g = context;
  let w = 1, h = 1, time = 0;
  const resize = () => {
    w = canvas.clientWidth;
    h = canvas.clientHeight;
    const ratio = Math.min(devicePixelRatio,1.6,2200/Math.max(w,h,1));
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
    g.setTransform(ratio,0,0,ratio,0,0);
  };
  resize();
  new ResizeObserver(resize).observe(canvas);
  // A shared radial sprite makes the tips shimmer without blurring the entire canvas.
  const glow = document.createElement('canvas');
  glow.width = glow.height = 64;
  const p = glow.getContext('2d');
  if (!p) return;
  const halo = p.createRadialGradient(32,32,0,32,32,32);
  halo.addColorStop(0,'#fff9d3'); halo.addColorStop(.16,'#ffca70c4');
  halo.addColorStop(.42,'#ff8c3f38'); halo.addColorStop(1,'#ff8d3800');
  p.fillStyle=halo; p.fillRect(0,0,64,64);
  const lights = Array.from({length:110},()=>({
    x:Math.random(), y:Math.random(), z:rand(.38,1.5), phase:rand(0,tau), speed:rand(.6,1.3)
  }));
  const lanterns=lights.slice(0,14);
  function burst(x:number,y:number,r:number,delay=0) {
    const color=colors[Math.floor(Math.random()*colors.length)];
    const trail=Array.from({length:w<650?72:116},(_,i)=>{
      // Project a spherical chrysanthemum shell. Each spark has its own drag and burn time.
      const angle = i*2.39996, depth = rand(-1,1);
      const speed = Math.sqrt(1-depth*depth) * rand(.82,1.14);
      return {vx:Math.cos(angle)*speed,vy:Math.sin(angle)*speed,depth,life:rand(1.05,2.2),color:i%5?color:'#fff4c8'};
    });
    return {x,y,r,trail,age:delay};
  }
  const shells:ReturnType<typeof burst>[] = [];
  function add(x:number,y:number,r=1,age=0){
    if(shells.length<7) shells.push(burst(x,y,r,age));
  }
  function flourish(){
    add(.51,.19,1.25,-.34);add(.86,.25,.7,-.65); add(.31,.21,.72,-.91);
  }
  let next = 3.5;
  function scene(i:number, startBurst:boolean){
    shells.length=0;
    if (startBurst && i!==1) add(i===0 ? .43 : .5,.208,i===0 ? .92 : 1.2,.47);
    next=time+rand(3.2,4.7);
  }
  function draw(dt:number, index:number, animate:boolean){
    time+=dt;
    g.clearRect(0,0,w,h);
    const small=w<720, sky = small?Math.min(h*.64,600):Math.min(h,w*.68);
    g.globalCompositeOperation='lighter';
    if(animate){
      if(time>next){
        if(index!==1) add(rand(.36,.55),rand(.145,.255),rand(.58,1),-.45);
        next=time+rand(3.3,5.1);
      }
      for(const l of lights){
        const light=l.z*(index===1?4.3:2.45);
        const y=(l.y+1-(time*l.speed*l.z*.017)%1)%1;
        const x=l.x*w+Math.sin(l.phase+time*l.speed*.45)*13;
        g.globalAlpha=(.32+.24*Math.sin(time*1.75+l.phase))*Math.sin(y*Math.PI);
        g.drawImage(glow,x-light,y*sky-light,2*light,2*light);
      }
      // In Hội An a few warm lanterns rise with a slow crosswind above the river.
      if (index===1) {
        for (const [idx,l] of lanterns.entries()) {
          if (small && idx===7) break;
          const rise=(l.y+time*l.speed*.027)%1;
          const x=w*(.12+.72*l.x)+Math.sin(l.phase+time*.48)*10;
          const y=sky*(.58-rise*.56);
          const r=(small ? 2.5 : 3.9)*l.z*(1-.52*rise);
          g.globalAlpha=.78*Math.sin(rise*Math.PI);
          g.drawImage(glow,x-5*r,y-5*r,10*r,10*r);
          g.fillStyle='#ea7533';
          g.beginPath();
          g.ellipse(x,y,r*.78,r,Math.sin(l.phase+time*.75)*.15,0,tau);
          g.fill();
          g.fillStyle='#ffd66d';
          g.fillRect(x-r*.35,y+r*.55,r*.7,r*.42);
        }
      }
    }
    const size=Math.min(small?w*.22:w*.092,sky*.195);
    for(let i=shells.length-1;i>=0;i--){
      const fire=shells[i], t=fire.age+=dt, radius=size*fire.r;
      if(t>2.3){shells.splice(i,1);continue}
      const x=fire.x*w, y=fire.y*sky;
      if(t<0){
        if(t<-.45)continue;
        const y0=y+radius*1.65*t*t/.2025;
        g.globalAlpha=.75;g.drawImage(glow,x-6,y0-6,12,12);
        g.fillStyle='#ffd896';g.fillRect(x-.5,y0+1,1,4-t*9);
        continue;
      }
      const d=(1-Math.exp(-2*t)), prev=Math.max(0,t-.15);
      const start=(1-Math.exp(-2*prev));
      g.globalAlpha=.35*Math.exp(-6*t);g.drawImage(glow,x-radius,y-radius,2*radius,2*radius);
      for(const s of fire.trail){
        if(t>s.life)continue;
        const burn=1-t/s.life;
        const dx=radius*s.vx, dy=radius*s.vy, gravity=radius*.2;
        const endX=x+d*dx+t*2, endY=y+d*dy+gravity*t*t;
        g.strokeStyle=s.color;
        g.lineWidth=.58+s.depth*.22+burn*.42;
        g.globalAlpha=burn*(.84+.14*Math.sin(40*t+dx));
        g.beginPath();g.moveTo(x+start*dx+prev*2,y+start*dy+gravity*prev*prev);
        g.quadraticCurveTo((endX+x+start*dx)/2,(endY+y+start*dy+gravity*prev*prev)/2-.6,endX,endY);
        g.stroke();
        const dot=1+burn*2.9+s.depth*.6;
        g.drawImage(glow,endX-dot,endY-dot,dot*2,dot*2);
      }
    }
    g.globalAlpha=1;
  }
  return {draw,flourish,scene};
}

/** Preserve the full editable selection. Repeat the IATA code above an ellipsized name. */
function watchAirportLabels(form:HTMLFormElement) {
  function refresh(){
    for (const field of form.querySelectorAll<HTMLElement>('[data-ac="place"]')){
      const input=field.querySelector<HTMLInputElement>('[data-ac-input]')!;
      const code=field.querySelector<HTMLInputElement>('[data-ac-code]')!.value;
      const label=field.querySelector('label')!;
      if (input.clientWidth && input.scrollWidth>input.clientWidth && /^[A-Z]{3}$/.test(code)){
        label.dataset.iata=code;
        input.title=input.value;
      } else {
        delete label.dataset.iata;
        input.removeAttribute('title');
      }
    }
  }
  for (const name of ['gl:chosen','input','focusout','click']) form.addEventListener(name,refresh);
  new ResizeObserver(refresh).observe(form);
  document.fonts.ready.then(refresh);
}

export function initFestival() {
  const stage=document.querySelector<HTMLElement>('[data-festival]');
  if(!stage) return;
  const root=stage;
  const get=<T extends HTMLElement=HTMLElement>(s:string)=>root.querySelector<T>(s)!;
  const stops=[...root.querySelectorAll<HTMLButtonElement>('.fest-stop')];
  const images=[...root.querySelectorAll<HTMLImageElement>('.fest-view')];
  const fly=get<HTMLButtonElement>('.fest-fly');
  const controls=get('.fest-reel'), play=get<HTMLButtonElement>('.fest-play');
  const celebrate=get<HTMLButtonElement>('.fest-celebrate');
  const form=get<HTMLFormElement>('[data-search-form]');
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const canHover=matchMedia('(hover: hover)');
  const show=fireworks(get<HTMLCanvasElement>('[data-pyro]'));
  if(!show)celebrate.hidden=true;
  let index=0,elapsed=0,last=0,frame=0,extra=0;
  let paused=reduced.matches,visible=true;
  function select(i:number, manual:boolean){
    const stop=stops[i], meta=stop.dataset;
    const label=stop.getAttribute('aria-label')!;
    images.forEach((image,j)=>image.setAttribute('aria-hidden', String(j!==i)));
    stops.forEach((button,j)=>button.setAttribute('aria-pressed', String(j===i)));
    get('.fest-country span').textContent=meta.country!;
    get('h1').textContent=label;
    get('.fest-caption p').textContent=meta.line!;
    get('.fest-fly span').textContent=meta.fly!;
    if(manual)get('[data-announce]').textContent=label+' · '+meta.country;
    if(!reduced.matches && i!==index)get('.fest-caption').animate(
      [{opacity:.25,transform:'translateY(7px)'},{opacity:1,transform:'translateY(0)'}],{duration:540,easing:'ease-out'});
    elapsed=0; index=i;
    if(manual) last=0;
    syncLanguage();
    stop.style.setProperty('--progress','0');
    show?.scene(i,!paused);
    if(paused)show?.draw(0,i,false);
  }
  function loop(now:number) {
    frame=0;
    if(document.hidden||!visible||(paused&&extra<=0)){last=0;return}
    if(last&&now-last<1000/32){ frame=requestAnimationFrame(loop);return }
    // Count all visible time even in battery saver mode, where frames can be a second apart.
    const dt=last ? (now-last)/1000 : 0;
    last=now;
    const hovering=canHover.matches && (fly.matches(':hover') || controls.matches(':hover'));
    if(!paused && !hovering && !form.contains(document.activeElement) && !fly.matches(':focus-visible') && !controls.querySelector('.fest-stop:focus-visible')){
      elapsed+=dt;
      if(elapsed>=duration) select((index+1)%stops.length,false);
      stops[index].style.setProperty('--progress',String(elapsed/duration));
    }
    extra=Math.max(0,extra-dt);
    show?.draw(dt,index,!paused);
    frame=requestAnimationFrame(loop);
  }
  function wake(){ if(!frame)frame=requestAnimationFrame(loop) }
  function changeMotion(value:boolean){
    paused=value;
    last=0;
    extra=0;
    const name=(paused?play.dataset.play:play.dataset.pause)!;
    play.setAttribute('aria-label',name); play.title=name;
    play.toggleAttribute('data-paused',paused);
    root.toggleAttribute('data-static',paused);
    wake();
  }
  stops.forEach((b,i)=>b.addEventListener('click',()=>select(i,true)));
  play.addEventListener('click',()=>changeMotion(!paused));
  celebrate.addEventListener('click',()=>{
    show?.flourish();
    extra=3.45;
    wake();
  });
  // Allow horizontal swipes on the landscape without capturing vertical scrolling or form gestures.
  const scene=get('.fest-scene');
  let down:Touch|undefined;
  scene.addEventListener('touchstart',e=>{down=e.touches.length===1?e.touches[0]:undefined},{passive:true});
  scene.addEventListener('touchcancel',()=>{down=undefined},{passive:true});
  scene.addEventListener('touchend',e=>{
    const up=e.changedTouches[0];
    if(!down||!up)return;
    const x=up.clientX-down.clientX, y=up.clientY-down.clientY;
    down=undefined;
    if(Math.abs(x)>55 && Math.abs(y)<Math.abs(x)*.6)
      select((index+stops.length+((x<0)!==(document.dir==='rtl')?1:-1))%stops.length,true);
  },{passive:true});
  // Only explicit actions change a search. Keep the existing origin, dates, trip type and passenger details.
  const from=get<HTMLInputElement>('#f-from');
  if(from.value==='JED') from.value=document.dir==='rtl'?'جدة (JED)':'Jeddah (JED)';
  // Seed the first two new legs once. Never replace edits or an itinerary from the URL.
  const legs=get('[data-leg-list]');
  let initialized=!!legs.childElementCount;
  get('[data-trip=multi]').addEventListener('click',()=>{
    if(initialized || legs.children.length<2) return;
    initialized=true;
    const [outbound,inbound]=[...legs.children];
    const copy=(target:Element,kind:string,name:string)=>{
      const code=target.querySelector<HTMLInputElement>('[data-leg-'+kind+']')!;
      code.value=get<HTMLInputElement>('[name='+name+']').value;
      code.parentElement!.querySelector<HTMLInputElement>('[data-ac-input]')!.value=get<HTMLInputElement>('#f-'+name).value;
    };
    copy(outbound,'from','from');
    copy(outbound,'to','to');
    copy(inbound,'from','to');
    outbound.querySelector<HTMLInputElement>('[data-leg-date]')!.value=get<HTMLInputElement>('#f-depart').value;
    inbound.querySelector<HTMLInputElement>('[data-leg-date]')!.value=get<HTMLInputElement>('#f-return').value;
  });
  watchAirportLabels(form);
  fly.addEventListener('click',()=>{
    const {code,airport}=stops[index].dataset;
    get<HTMLButtonElement>('[data-cat=flights]').click();
    const multi=get<HTMLInputElement>('[name=trip]').value==='multi';
    const to=get<HTMLInputElement>(multi?'[data-leg-list] .leg [data-leg-to]':'[name=to]');
    const input=to.parentElement!.querySelector<HTMLInputElement>('[data-ac-input]')!;
    input.value=airport+' ('+code+')';
    to.value=code!;
    if (multi){
      const next=legs.children[1]?.querySelector<HTMLInputElement>('[data-leg-from]');
      const nextName=next?.parentElement?.querySelector<HTMLInputElement>('[data-ac-input]');
      if(next && nextName && !next.value && !nextName.value){
        next.value=code!;
        nextName.value=input.value;
      }
    }
    input.dispatchEvent(new Event('gl:chosen',{bubbles:true}));
    const date=get<HTMLInputElement>(multi?'[data-leg-list] [data-leg-date]':'#f-depart');
    date.focus({preventScroll:true});
    get('#search').scrollIntoView({behavior:reduced.matches?'instant':'smooth',block:'nearest'});
    get('[data-announce]').textContent=input.value;
  });
  reduced.addEventListener('change',e=>changeMotion(e.matches));
  document.addEventListener('visibilitychange',()=>{
    last=0;
    if(!document.hidden) wake();
  });
  new IntersectionObserver(([e])=>{
    if(visible===e.isIntersecting) return;
    visible=e.isIntersecting;
    last=0;
    if(visible) wake();
  }).observe(root);
  // Language switches and direct scene links start on the requested view, without selecting a flight.
  const language=document.querySelector<HTMLAnchorElement>('[data-lang-switch]');
  function syncLanguage(){
    if(!language) return;
    const target=new URL(language.href);
    target.searchParams.set('scene',stops[index].dataset.scene!);
    language.href=target.href;
  }
  const initial=new URLSearchParams(location.search).get('scene');
  select(Math.max(0,stops.findIndex(stop=>stop.dataset.scene===initial)),false);
  document.addEventListener('DOMContentLoaded',syncLanguage,{once:true});
  changeMotion(paused);
}
