import type {Locale} from '@trypora/core/schema';

type Recognition = {
  lang:string; interimResults:boolean; continuous:boolean; maxAlternatives:number;
  start():void; abort():void; stop():void;
  onresult:(event:{results:ArrayLike<{isFinal:boolean;0:{transcript:string}}>})=>void;
  onerror:(event:{error:string})=>void;
  onend:()=>void;
};
type Engine = new () => Recognition;
type SpeechWindow = Window & {SpeechRecognition?:Engine; webkitSpeechRecognition?:Engine};

export const recognizer = (w:SpeechWindow=window) => w.SpeechRecognition||w.webkitSpeechRecognition;
const language = (locale:Locale)=>locale==='ar'?'ar-SA':'en-US';

export function listen(Engine:Engine, lang:Locale, partial:(s:string)=>void, finish:(s:string,error?:string)=>void) {
  const mic=new Engine();
  mic.lang=language(lang);
  mic.continuous=false;
  mic.maxAlternatives=1;
  mic.interimResults=true;
  let active=true;
  const done=(s:string,error?:string)=>{
    if(!active)return;
    active=false;
    clearTimeout(timeout);
    finish(s,error);
  };
  // No auto-restart. Closing, navigating, hiding the tab or hitting Stop discards partial speech.
  const cancel=()=>{
    if(!active)return;
    active=false;
    clearTimeout(timeout);
    try{mic.abort()}catch{/* already stopped */}
  };
  const timeout=setTimeout(()=>{cancel();finish('','no-speech')},25000);
  mic.onerror=e=>done('',e.error);
  mic.onend=()=>done('','no-speech');
  mic.onresult=e=>{
    if(!active)return;
    const items=Array.from(e.results);
    const text=items.map(r=>r[0].transcript).join(' ').trim().slice(0,320);
    if(items.length && items.every(r=>r.isFinal)){
      done(text,text?'':'no-speech');
      try{mic.stop()}catch{/* completed */}
    } else partial(text);
  };
  try { mic.start() } catch { cancel(); throw Error('Microphone unavailable') }
  return cancel;
}

export function say(text:string, lang:Locale, onError:()=>void) {
  const synth=window.speechSynthesis;
  synth.cancel();
  const message=new SpeechSynthesisUtterance(text);
  message.lang=language(lang);
  // Prefer a local voice with the right accent. The system chooses if none is loaded yet.
  const voices=synth.getVoices().filter(v=>v.lang.toLowerCase().startsWith(lang));
  const score=(v:SpeechSynthesisVoice)=>Number(v.localService)*4+Number(v.lang===message.lang)*2+Number(v.default);
  const voice=voices.sort((a,b)=>score(b)-score(a))[0];
  if(voice)message.voice=voice;
  message.rate=0.98;
  message.onerror=e=>{if(e.error!=='canceled'&&e.error!=='interrupted')onError()};
  synth.speak(message);
}
