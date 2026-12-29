if ('serviceWorker' in navigator && isSecureContext) {
  navigator.serviceWorker.register('/studio-sw.js',{scope:'/'}).catch(()=>{});
}
addEventListener('beforeinstallprompt',e=>{
  e.preventDefault();window.studioInstallEvent=e;
  dispatchEvent(new Event('studio-install-ready'));
});
