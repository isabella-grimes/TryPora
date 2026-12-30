// Orthographic projection of the bundled Earth maps. Rasterize the surface
// only on resize. Each animation frame draws the cached sphere and route.
(() => {
 const host = document.querySelector('.tp-atlas');
 if (!host) return;
 const ar = document.documentElement.lang === 'ar';
 const l = (en,arabic)=>ar?arabic:en;
 const routes = [
   ['DAC',23.84,90.40,'Dhaka','دكا'],['LHR',51.47,-.45,'London','لندن'],
   ['DXB',25.25,55.36,'Dubai','دبي'],['IST',41.26,28.74,'Istanbul','إسطنبول'],
   ['BKK',13.69,100.75,'Bangkok','بانكوك']
 ];
 const canvas = document.createElement('canvas');
 canvas.setAttribute('aria-hidden','true');
 const ctx = canvas.getContext('2d');
 if (!ctx) return;
 const plane = new Path2D('M14 0Q13 -2 4 -2L-3 -12H-6L-3 -2L-9 -1.5L-12 -5H-14L-13 0L-14 5H-12L-9 1.5L-3 2L-6 12H-3L4 2Q13 2 14 0');
 const m = matchMedia('(prefers-reduced-motion: reduce)');
 const icons = ['M15 5 8 12l7 7','M9 5l7 7-7 7','M8 5v14M16 5v14','M7 4l12 8-12 8Z','M5 12h14m-6-6 6 6-6 6'];
 const icon = i => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+icons[i]+'"/></svg>';
 const controls = document.createElement('div');
 controls.className='tp-controls';
 controls.innerHTML='<button type="button">'+icon(0)+'</button><a aria-live="polite"></a><button type="button">'+icon(1)+'</button><button type="button" data-pause></button>';
 const [prev,next,pause]=controls.querySelectorAll('button'), link=controls.querySelector('a');
 prev.setAttribute('aria-label',l('Previous destination','الوجهة السابقة'));
 next.setAttribute('aria-label',l('Next destination','الوجهة التالية'));
 let index=Math.max(0,routes.findIndex(r=>r[0]===new URLSearchParams(location.search).get('to')));
 let paused=m.matches, visible=false, frame=0, last=0, phase=.38;
 const rad=Math.PI/180, lat=28*rad, lon=50*rad;
 const sin=Math.sin, cos=Math.cos;
 const surface=document.createElement('canvas'), bg=surface.getContext('2d');
 let w,h,cx,cy,R,scale,day,night;
 const layer=document.createElement('canvas');
 function project(a,b) {
   const phi=a*rad, d=b*rad-lon;
   return [cx+R*cos(phi)*sin(d),cy-R*(sin(phi)*cos(lat)-cos(phi)*cos(d)*sin(lat))];
 }
 async function texture(kind) {
   const image = new Image();
   image.src='/space/v2/earth-'+kind+'-2k.webp';
   await image.decode();
   const c = document.createElement('canvas'); c.width=2048;c.height=1024;
   const g=c.getContext('2d');g.drawImage(image,0,0);
   return g.getImageData(0,0,c.width,c.height).data;
 }
 function raster() {
   const dim = Math.min(1100,Math.ceil(2*R*scale)), half=dim/2;
   surface.width=surface.height=dim;
   const pixels=bg.createImageData(dim,dim), data=pixels.data;
   const sl=sin(lat),cl=cos(lat);
   for(let j=0;j<dim;j++) for(let i=0;i<dim;i++){
     const x=(i+.5-half)/half,y=(half-j-.5)/half,z2=1-x*x-y*y;
     if(z2<=0)continue;
     const z=Math.sqrt(z2),a=Math.asin(y*cl+z*sl),b=lon+Math.atan2(x,z*cl-y*sl);
     const k=4*((Math.floor((b/Math.PI+1)*1024)&2047)+2048*Math.min(1023,Math.floor((.5-a/Math.PI)*1024)));
     const pos=(j*dim+i)*4,light=Math.max(.08,.33+.44*y-.38*x),rim=(1-z)**3;
     const land=day?Math.max(0,day[k+1]-.65*day[k+2]+.3*day[k]):0;
     const city=night?Math.max(0,night[k]-12):0;
     data[pos]=4+light*land*.44+city*1.7+rim*58;
     data[pos+1]=24+light*land*1.08+city*1.06+rim*165+z*10;
     data[pos+2]=45+light*land*1.03+city*.52+rim*200+z*14;
     data[pos+3]=255;
   }
   bg.putImageData(pixels,0,0);
 }
 function resize(){
   w=host.clientWidth; h=host.clientHeight;
   if(!w||!h)return;
   scale=Math.min(2,devicePixelRatio||1);canvas.width=w*scale;canvas.height=h*scale;
   ctx.setTransform(scale,0,0,scale,0,0);
   R=Math.min(w*.427,h*.675,(h-87)*.85);cx=w/2;cy=R+Math.max(12,(h-R*1.55)*.45);
   raster();
   paintBackground();
   layer.width=canvas.width;layer.height=canvas.height;
   layer.getContext('2d').drawImage(canvas,0,0);
   draw();
 }
 function circle(x,y,r,fill){
   ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fillStyle=fill;ctx.fill();
 }
 function paintBackground(){
   ctx.clearRect(0,0,w,h);
   ctx.save();
   ctx.shadowColor='#3ae8ef91';ctx.shadowBlur=23*scale;
   ctx.drawImage(surface,cx-R,cy-R,2*R,2*R);
   ctx.restore();
   const shade=ctx.createLinearGradient(0,h*.64,0,h);
   shade.addColorStop(0,'#06162700');shade.addColorStop(1,'#061627ee');
   ctx.save();ctx.globalCompositeOperation='source-atop';
   ctx.fillStyle=shade;ctx.fillRect(0,0,w,h);ctx.restore();
 }
 function draw(){
   if(!w||!h)return;
   ctx.clearRect(0,0,w,h);
   ctx.drawImage(layer,0,0,w,h);
   const [code,a,b]=routes[index], [x,y]=project(21.68,39.16), [u,v]=project(a,b);
   const lift=Math.max(44,Math.hypot(u-x,v-y)*.65);
   const mx=(x+u)/2,my=Math.max(0,Math.min(y,v)-lift);
   const point=t=>[(1-t)*(1-t)*x+2*t*(1-t)*mx+t*t*u,(1-t)*(1-t)*y+2*t*(1-t)*my+t*t*v];
   ctx.beginPath();ctx.moveTo(x,y);ctx.quadraticCurveTo(mx,my,u,v);
   ctx.strokeStyle='#edffff9e';ctx.lineWidth=1.3;ctx.setLineDash([3,4]);ctx.stroke();ctx.setLineDash([]);
   const t=phase, [px,py]=point(t), [qx,qy]=point(t+.001);
   ctx.beginPath();ctx.moveTo(x,y);ctx.quadraticCurveTo(x+(mx-x)*t,y+(my-y)*t,px,py);
   ctx.strokeStyle='#94fff7';ctx.lineWidth=2;ctx.stroke();
   for(const [dx,dy,label,side] of [[x,y,'JED',u>x?-1:1],[u,v,code,u>x?1:-1]]){
     circle(dx,dy,10,'#83fff836');circle(dx,dy,4,'#acfff4');
     ctx.font='700 12px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';
     const lx=Math.max(25,Math.min(w-25,dx+side*36));
     ctx.fillStyle='#041727e6';ctx.beginPath();ctx.roundRect(lx-23,dy-12,46,24,7);ctx.fill();
     ctx.fillStyle='white';ctx.fillText(label,lx,dy);
   }
   ctx.save();ctx.translate(px,py);ctx.rotate(Math.atan2(qy-py,qx-px));
   ctx.shadowColor='#05314c';ctx.shadowBlur=5;ctx.fillStyle='#fff';
   ctx.fill(plane);
   ctx.restore();
 }
 function tick(now){
   if(!last)last=now;
   if(now-last>=33){phase=(phase+Math.min(80,now-last)/5500)%1;last=now;draw()}
   frame=requestAnimationFrame(tick);
 }
 function sync(){
   cancelAnimationFrame(frame);last=0;
   if(visible&&!paused&&!document.hidden)frame=requestAnimationFrame(tick);
   pause.innerHTML=icon(paused?3:2);
   pause.setAttribute('aria-label',paused?l('Play flight animation','تشغيل الحركة'):l('Pause flight animation','إيقاف الحركة'));
 }
 function show(delta){
   index=(index+delta+routes.length)%routes.length;
   const [code,,,en,arabic]=routes[index];
   link.href=(ar?'/ar/':'/')+'?category=flights&from=JED&to='+code+'#flight-form';
   link.dir=ar?'rtl':'ltr';link.textContent=l('Fly to '+en,'سافر إلى '+arabic);
   link.insertAdjacentHTML('beforeend',icon(4));
   phase=.38;draw();
 }
 prev.onclick=()=>show(-1);next.onclick=()=>show(1);
 pause.onclick=()=>{paused=!paused;sync()};
 host.append(canvas,controls);show(0);sync();
 m.addEventListener('change',()=>{paused=m.matches;sync()});
 document.addEventListener('visibilitychange',sync);
 new ResizeObserver(resize).observe(host);
 new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;sync()}).observe(host);
 Promise.all([texture('day'),texture('night')]).then(maps=>{[day,night]=maps;resize()}).catch(()=>{});
})();
