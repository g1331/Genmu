/* Genmu Fast-Boot Bank Loader, Progress HUD, Offline SW & Tauri v2 Desktop Bridge */
(function(){
 'use strict';
 var bootConfig=/*GENMU_BOOT_CONFIG*/null;
 var curScript=document.currentScript;
 var appSrc=(curScript&&curScript.dataset.app)||(bootConfig&&bootConfig.appSrc)||'./assets/app.js';
 var manifestUrl=(curScript&&curScript.dataset.manifest)||(bootConfig&&bootConfig.manifestUrl)||'./banks/manifest.json';
 var isTauri=Boolean(window.__TAURI_INTERNALS__||window.__TAURI__);
 var isFileProto=location.protocol==='file:';
 var t0=performance.now();

 window.bank=window.bank||{};
 window.__GENMU_SCORES__=window.__GENMU_SCORES__||[];
 window.__GENMU_WORKER_URLS__=(bootConfig&&bootConfig.workers)||{
  resonance:'./assets/resonance-worker.js',
  playbackClock:'./assets/playback-clock-worker.js',
  firstString:'./assets/first-string-worker.js'
 };

 function fillSteelAliases(b){
  var own=Object.prototype.hasOwnProperty,enm=Object.prototype.propertyIsEnumerable;
  for(var s=0;s<6;s++){
   for(var f=0;f<=20;f++){
    if(s===5&&f===7)continue;
    for(var l=1;l<=3;l++){
     var k=s+'_'+f+'_'+l;
     if(own.call(b,k))continue;
     var src=null,srcKey=null,cf=f;
     for(var d=0;d<=20&&!src;d++){
      var offs=d?[d,-d]:[0];
      for(var oi=0;oi<offs.length&&!src;oi++){
       var nf=f+offs[oi];
       if(nf<0||nf>20||(s===5&&nf===7))continue;
       var ls=[l,2,3,1];
       for(var li=0;li<ls.length;li++){
        var nk=s+'_'+nf+'_'+ls[li];
        if(enm.call(b,nk)&&b[nk]){src=b[nk];srcKey=nk;cf=nf;break;}
       }
      }
     }
     if(src){
      var e=src.slice();
      e[3]=+(Number(src[3]||0)+(cf-f)*100).toFixed(2);
      Object.defineProperty(e,'_aliasTarget',{value:srcKey,enumerable:false,configurable:true});
      Object.defineProperty(b,k,{value:e,enumerable:false,configurable:true});
     }
    }
   }
  }
 }

 function isEnUI(){
  var lang=document.documentElement.dataset.lang;
  if(lang)return lang==='en';
  return !/^zh\b/i.test(navigator.language||'en');
 }

 async function verifyBankIntegrity(bytes,expectedHash,fileName){
  var expected=typeof expectedHash==='string'?expectedHash.trim().toLowerCase():'';
  if(!expected||!/^[0-9a-f]{16,64}$/.test(expected))return true;
  var subtle=window.crypto&&window.crypto.subtle;
  if(!subtle||typeof subtle.digest!=='function')return true;
  var digestBuf=await subtle.digest('SHA-256',bytes);
  var digestBytes=new Uint8Array(digestBuf);
  var hex='';
  for(var i=0;i<digestBytes.length;i++){
   hex+=digestBytes[i].toString(16).padStart(2,'0');
  }
  var actual=expected.length<64?hex.slice(0,expected.length):hex;
  if(actual!==expected){
   throw new Error('Bank integrity mismatch for '+fileName+' (expected '+expected+', got '+actual+')');
  }
  return true;
 }

 var resolveReady,rejectReady;
 var readyPromise=new Promise(function(res,rej){resolveReady=res;rejectReady=rej;});

 var state={
  ready:readyPromise,
  readyState:false,
  loadedBytes:0,
  totalBytes:0,
  loadedFiles:0,
  totalFiles:0,
  progress:0,
  manifest:null,
  error:null,
  isReady:function(){return state.readyState;},
  whenReady:function(){return readyPromise;},
  verifyBankIntegrity:verifyBankIntegrity,
  bankItemUrl:bankItemUrl
 };
 window.GenmuBanks=state;

 /* ---- Sleek non-blocking progress HUD ---- */
 var hud=null,barFill=null,labelEl=null,metaEl=null,dotEl=null,hideTimer=null;
 function ensureHud(){
  if(hud)return hud;
  var style=document.createElement('style');
  style.id='genmu-loader-style';
  style.textContent=
   '#genmu-bank-hud{position:fixed;right:16px;bottom:16px;z-index:9999;min-width:252px;max-width:min(380px,calc(100vw - 32px));'+
   'padding:11px 14px;border-radius:11px;background:rgba(24,27,31,.94);color:#eef1f4;'+
   'border:1px solid rgba(255,190,109,.32);box-shadow:0 12px 34px rgba(0,0,0,.42);'+
   'backdrop-filter:blur(10px);font:12.5px/1.45 "Segoe UI","Microsoft YaHei UI",sans-serif;'+
   'transition:opacity .32s ease,transform .32s ease;pointer-events:auto}'+
   'html[data-ui-theme="light"] #genmu-bank-hud{background:rgba(255,255,255,.95);color:#1b2026;border-color:rgba(180,83,9,.28);box-shadow:0 10px 28px rgba(15,23,42,.16)}'+
   '#genmu-bank-hud.done{border-color:rgba(79,209,165,.45)}'+
   '#genmu-bank-hud.err{border-color:rgba(239,68,68,.55)}'+
   '#genmu-bank-hud.hide{opacity:0;transform:translateY(8px);pointer-events:none}'+
   '#genmu-bank-hud .gh-row{display:flex;align-items:center;gap:8px;justify-content:space-between}'+
   '#genmu-bank-hud .gh-left{display:flex;align-items:center;gap:7px;font-weight:600;white-space:normal}'+
   '#genmu-bank-hud .gh-dot{width:8px;height:8px;border-radius:50%;background:#ffbe6d;flex:none;box-shadow:0 0 8px rgba(255,190,109,.75)}'+
   '#genmu-bank-hud.done .gh-dot{background:#4fd1a5;box-shadow:0 0 8px rgba(79,209,165,.75)}'+
   '#genmu-bank-hud.err .gh-dot{background:#ef4444;box-shadow:none}'+
   '#genmu-bank-hud .gh-meta{font:11.5px Consolas,monospace;color:#a5aeb7;font-variant-numeric:tabular-nums;white-space:nowrap}'+
   'html[data-ui-theme="light"] #genmu-bank-hud .gh-meta{color:#5c6672}'+
   '#genmu-bank-hud .gh-track{margin-top:8px;height:4px;border-radius:99px;background:rgba(255,255,255,.11);overflow:hidden}'+
   'html[data-ui-theme="light"] #genmu-bank-hud .gh-track{background:rgba(15,23,42,.1)}'+
   '#genmu-bank-hud .gh-fill{height:100%;width:0%;border-radius:99px;background:linear-gradient(90deg,#e79c43,#ffd293);transition:width .14s linear}'+
   '#genmu-bank-hud.done .gh-fill{background:linear-gradient(90deg,#34b38a,#6ee7b7)}';
  document.head.appendChild(style);
  hud=document.createElement('div');
  hud.id='genmu-bank-hud';
  hud.setAttribute('role','status');
  hud.setAttribute('aria-live','polite');
  var initLbl=isEnUI()?'Loading acoustic sample banks…':'正在载入原声采样库…';
  hud.innerHTML=
   '<div class="gh-row"><span class="gh-left"><i class="gh-dot"></i><span class="gh-label">'+initLbl+'</span></span>'+
   '<span class="gh-meta">0%</span></div>'+
   '<div class="gh-track"><div class="gh-fill"></div></div>';
  (document.body||document.documentElement).appendChild(hud);
  dotEl=hud.querySelector('.gh-dot');
  labelEl=hud.querySelector('.gh-label');
  metaEl=hud.querySelector('.gh-meta');
  barFill=hud.querySelector('.gh-fill');
  return hud;
 }

 function fmtMB(bytes){return (bytes/(1024*1024)).toFixed(1);}

 function updateHud(customLabel){
  if(!hud)ensureHud();
  var pct=state.totalBytes>0?Math.min(100,Math.round(state.loadedBytes*100/state.totalBytes)):0;
  state.progress=pct/100;
  if(customLabel)labelEl.textContent=customLabel;
  else labelEl.textContent=(isEnUI()?'Loading acoustic banks (':'正在载入原声采样库 (')+state.loadedFiles+'/'+state.totalFiles+')';
  metaEl.textContent=pct+'% · '+fmtMB(state.loadedBytes)+'/'+fmtMB(state.totalBytes)+' MB';
  barFill.style.width=pct+'%';
 }

 function finishHud(){
  if(!hud)return;
  var sec=((performance.now()-t0)/1000).toFixed(2);
  hud.classList.add('done');
  labelEl.textContent=isEnUI()?'Acoustic banks ready':'原声采样库已就绪';
  metaEl.textContent='100% · '+sec+'s';
  barFill.style.width='100%';
  clearTimeout(hideTimer);
  hideTimer=setTimeout(function(){
   if(hud)hud.classList.add('hide');
   setTimeout(function(){if(hud&&hud.parentNode)hud.parentNode.removeChild(hud);},380);
  },1350);
 }

 function failHud(msg){
  ensureHud();
  hud.classList.add('err');
  labelEl.textContent=msg;
  metaEl.textContent='';
 }

 /* ---- Guard audio interactions during the brief initial bank stream ---- */
 var AUDIO_SELECTORS='#play,#audition,#export,#exportMore,#playPart,#playRange,#neck,#showcaseBtn,#showcaseTab,#testRoll,#plain,#soloSlide';
 var pendingReplay=null;

 function guardClick(ev){
  if(state.readyState)return;
  var target=ev.target&&ev.target.closest?ev.target.closest(AUDIO_SELECTORS):null;
  if(!target)return;
  ev.preventDefault();
  ev.stopImmediatePropagation();
  ensureHud();
  labelEl.textContent=isEnUI()?'Sample banks almost ready, resuming shortly…':'采样库即将就绪，完成后自动响应…';
  if(!pendingReplay){
   pendingReplay=target;
   readyPromise.then(function(){
    var el=pendingReplay;
    pendingReplay=null;
    if(el&&el.isConnected)el.click();
   }).catch(function(){pendingReplay=null;});
  }
 }

 function guardKeydown(ev){
  if(state.readyState)return;
  if(ev.target&&ev.target.matches&&ev.target.matches('input:not([type=range]),textarea,select'))return;
  if(ev.key===' '||ev.key==='Enter'){
   if(ev.key==='Enter'&&!(ev.target&&ev.target.closest&&ev.target.closest('#grid')))return;
   ev.preventDefault();
   ev.stopImmediatePropagation();
   ensureHud();
   labelEl.textContent=isEnUI()?'Sample banks loading, please wait…':'采样库即将就绪，请稍候…';
  }
 }

 document.addEventListener('click',guardClick,true);
 document.addEventListener('keydown',guardKeydown,true);

 function detachGuards(){
  document.removeEventListener('click',guardClick,true);
  document.removeEventListener('keydown',guardKeydown,true);
 }

 /* ---- Scoped Cache Storage helper (avoids double-downloading banks on visit #1) ---- */
 function openBankCache(cacheName){
  if(isTauri||!cacheName||!/^genmu-banks-[A-Za-z0-9._-]+$/.test(String(cacheName))||!('caches' in window))return Promise.resolve(null);
  return caches.open(cacheName).catch(function(){return null;});
 }

 async function readResponseBytes(resp,onBytes,fallbackSize){
  if(resp.body&&typeof resp.body.getReader==='function'){
   var reader=resp.body.getReader();
   var chunks=[],total=0;
   while(true){
    var part=await reader.read();
    if(part.done)break;
    if(part.value&&part.value.byteLength){
     chunks.push(part.value);
     total+=part.value.byteLength;
     onBytes(part.value.byteLength);
    }
   }
   var merged=new Uint8Array(total),offset=0;
   for(var i=0;i<chunks.length;i++){
    merged.set(chunks[i],offset);
    offset+=chunks[i].byteLength;
   }
   return merged;
  }
  var buf=new Uint8Array(await resp.arrayBuffer());
  onBytes(fallbackSize||buf.byteLength);
  return buf;
 }

 function bankItemUrl(item){
  var base='./'+item.file;
  var sha=typeof item.sha256==='string'?item.sha256.trim().toLowerCase():'';
  if(/^[0-9a-f]{16,64}$/.test(sha)){
   var sep=base.indexOf('?')>=0?'&':'?';
   return base+sep+'v='+sha.slice(0,16);
  }
  return base;
 }

 function appendNoCacheParam(url){
  var sep=url.indexOf('?')>=0?'&':'?';
  return url+sep+'__nocache=1';
 }

 async function evictBankCacheEntries(cacheHandle,urls){
  if(cacheHandle){
   for(var i=0;i<urls.length;i++){
    try{await cacheHandle.delete(urls[i]);}catch(_){}
   }
  }
  if(!isTauri&&'caches' in window){
   try{
    var keys=await caches.keys();
    for(var k=0;k<keys.length;k++){
     if(!/^genmu-banks-/.test(keys[k]))continue;
     try{
      var c=await caches.open(keys[k]);
      for(var j=0;j<urls.length;j++){
       try{await c.delete(urls[j]);}catch(_){}
      }
     }catch(_){}
    }
   }catch(_){}
  }
 }

 async function fetchBankItem(item,cacheHandle,onBytes){
  var rawUrl='./'+item.file;
  var url=bankItemUrl(item);
  var bytes=null;
  var fromCache=false;
  if(cacheHandle){
   try{
    var cachedResp=await cacheHandle.match(url);
    if(cachedResp&&cachedResp.ok){
     var cachedBytes=new Uint8Array(await cachedResp.arrayBuffer());
     try{
      await verifyBankIntegrity(cachedBytes,item.sha256,item.file);
      bytes=cachedBytes;
      fromCache=true;
      onBytes(item.size||bytes.byteLength);
     }catch(_){
      await evictBankCacheEntries(cacheHandle,[url,rawUrl]);
     }
    }
   }catch(_){}
  }
  if(!fromCache){
   var resp=await fetch(url,{cache:'default'});
   if(!resp.ok)throw new Error('Failed to load '+item.file+' ('+resp.status+')');
   bytes=await readResponseBytes(resp,onBytes,item.size);
   try{
    await verifyBankIntegrity(bytes,item.sha256,item.file);
   }catch(integrityErr){
    await evictBankCacheEntries(cacheHandle,[url,rawUrl]);
    var recoveryUrl=appendNoCacheParam(url);
    var retryResp=await fetch(recoveryUrl,{cache:'no-store'});
    if(!retryResp.ok)throw new Error('Failed to load '+item.file+' ('+retryResp.status+')');
    bytes=await readResponseBytes(retryResp,function(){},item.size);
    await verifyBankIntegrity(bytes,item.sha256,item.file);
   }
   if(cacheHandle){
    try{
     var cacheResp=new Response(bytes,{
      status:200,
      headers:{'Content-Type':'application/json; charset=utf-8'}
     });
     cacheHandle.put(url,cacheResp).catch(function(){});
    }catch(_){}
   }
  }
  var text=new TextDecoder('utf-8').decode(bytes);
  var parsed=JSON.parse(text);
  Object.assign(window.bank,parsed);
  state.loadedFiles++;
  updateHud();
 }

 async function loadBanksFromManifest(manifest){
  var items=Array.isArray(manifest.banks)?manifest.banks.slice():[];
  state.totalFiles=items.length;
  state.totalBytes=manifest.totalBankBytes||items.reduce(function(acc,it){return acc+(it.size||0);},0);
  if(!items.length){
   state.readyState=true;
   document.documentElement.dataset.banksReady='true';
   detachGuards();
   resolveReady(window.bank);
   window.dispatchEvent(new CustomEvent('genmu:banks-ready',{detail:{count:0,bytes:0,elapsedMs:0}}));
   return;
  }
  ensureHud();
  updateHud();
  var cacheHandle=await openBankCache(manifest.banksCache);
  var queue=items.slice();
  var concurrency=Math.min(4,queue.length);
  var workers=[];
  for(var w=0;w<concurrency;w++){
   workers.push((async function(){
    while(queue.length){
     var item=queue.shift();
     if(!item)break;
     var itemReported=0;
     var itemCap=item.size||0;
     await fetchBankItem(item,cacheHandle,function(delta){
      var next=itemReported+delta;
      var effective=itemCap?Math.min(next,itemCap)-itemReported:delta;
      itemReported=itemCap?Math.min(next,itemCap):next;
      if(effective>0){
       state.loadedBytes+=effective;
       updateHud();
      }
     });
     if(itemCap&&itemReported<itemCap){
      state.loadedBytes+=(itemCap-itemReported);
      updateHud();
     }
    }
   })());
  }
  await Promise.all(workers);
  fillSteelAliases(window.bank);
  state.loadedBytes=state.totalBytes;
  state.progress=1;
  state.readyState=true;
  document.documentElement.dataset.banksReady='true';
  detachGuards();
  finishHud();
  var elapsed=Math.round(performance.now()-t0);
  resolveReady(window.bank);
  window.dispatchEvent(new CustomEvent('genmu:banks-ready',{
   detail:{count:Object.keys(window.bank).length,bytes:state.totalBytes,elapsedMs:elapsed}
  }));
 }

 async function loadBuiltinScores(manifest){
  var scores=Array.isArray(manifest.scores)?manifest.scores:[];
  if(!scores.length)return;
  var results=await Promise.all(scores.map(async function(s){
   var r=await fetch('./'+s.file,{cache:'default'});
   if(!r.ok)throw new Error('Failed to load '+s.file);
   return r.json();
  }));
  window.__GENMU_SCORES__=results;
 }

 function injectAppScript(){
  return new Promise(function(resolve,reject){
   var sc=document.createElement('script');
   sc.src=appSrc;
   sc.onload=function(){resolve();};
   sc.onerror=function(){reject(new Error('Failed to load '+appSrc));};
   document.body.appendChild(sc);
  });
 }

 /* ---- Offline PWA Service Worker registration (browser only; Tauri is already local) ---- */
 function registerServiceWorker(){
  if(isTauri||isFileProto||!('serviceWorker' in navigator))return;
  if(location.protocol!=='https:'&&location.hostname!=='localhost'&&location.hostname!=='127.0.0.1')return;
  window.addEventListener('load',function(){
   navigator.serviceWorker.register('./sw.js',{scope:'./'}).catch(function(){});
  });
 }

 /* ---- Tauri v2 Native Desktop Bridge ---- */
 function tauriInvoke(cmd,args){
  if(window.__TAURI__&&window.__TAURI__.core&&typeof window.__TAURI__.core.invoke==='function'){
   return window.__TAURI__.core.invoke(cmd,args||{});
  }
  if(window.__TAURI_INTERNALS__&&typeof window.__TAURI_INTERNALS__.invoke==='function'){
   return window.__TAURI_INTERNALS__.invoke(cmd,args||{});
  }
  return Promise.reject(new Error('Tauri runtime not available'));
 }

 function b64ToBytes(b64){
  var bin=atob(b64);
  var out=new Uint8Array(bin.length);
  for(var i=0;i<bin.length;i++)out[i]=bin.charCodeAt(i);
  return out;
 }

 async function blobToB64(blob){
  var buf=blob instanceof Uint8Array?blob:new Uint8Array(await blob.arrayBuffer());
  var chunk=0x8000,parts=[];
  for(var i=0;i<buf.length;i+=chunk){
   parts.push(String.fromCharCode.apply(null,buf.subarray(i,i+chunk)));
  }
  return btoa(parts.join(''));
 }

 function basenameOf(p){
  var parts=String(p||'').split(/[\\/]/);
  return parts[parts.length-1]||'score';
 }

 var projectPaths=new WeakMap();
 var desktopProjectQueues=new WeakMap();
 var desktopPathQueues=new Map();
 var launchFileConsumed=false;
 var framelessInitialized=false;

 function normalizeDesktopPathKey(rawPath){
  var s=String(rawPath||'').trim().replace(/\\/g,'/');
  if(!s)return '__default__';
  return /^[a-zA-Z]:\//.test(s)?s.toLowerCase():s;
 }

 function enqueueDesktopMap(map,key,task){
  var k=normalizeDesktopPathKey(key);
  var prev=map.get(k)||Promise.resolve();
  var next=prev.catch(function(){}).then(task);
  var tail=next.then(function(){},function(){});
  map.set(k,tail);
  tail.finally(function(){if(map.get(k)===tail)map.delete(k);});
  return next;
 }

 function enqueueDesktopWeak(weakMap,obj,task){
  if(!obj||(typeof obj!=='object'&&typeof obj!=='function')){
   return Promise.resolve().then(task);
  }
  var prev=weakMap.get(obj)||Promise.resolve();
  var next=prev.catch(function(){}).then(task);
  var tail=next.then(function(){},function(){});
  weakMap.set(obj,tail);
  tail.finally(function(){if(weakMap.get(obj)===tail)weakMap.delete(obj);});
  return next;
 }

 function libraryQueueKey(fileName,content){
  try{
   var parsed=JSON.parse(String(content||''));
   if(parsed&&typeof parsed.scoreId==='string'&&parsed.scoreId.trim()){
    return 'library_score:'+parsed.scoreId.trim();
   }
  }catch(_){}
  return 'library_file:'+String(fileName||'untitled.genmu.json').trim().toLowerCase();
 }

 var WIN_MAX_SVG='<svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.2"><rect x="2.2" y="2.2" width="7.6" height="7.6" rx="1"/></svg>';
 var WIN_RESTORE_SVG='<svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"><rect x="1.8" y="3.4" width="6.6" height="6.6" rx="0.9"/><path d="M3.8 3.4V2.5a.9.9 0 0 1 .9-.9h4.6a.9.9 0 0 1 .9.9v4.6a.9.9 0 0 1-.9.9h-.9"/></svg>';
 var INTERACTIVE_HEADER_SELECTOR='button, a, input, select, textarea, summary, details, [role="button"], .menu, .menuBar, .viewSwitch, #panelToggles, #winControls';

 function getTauriWindow(){
  try{
   if(window.__TAURI__&&window.__TAURI__.window&&typeof window.__TAURI__.window.getCurrentWindow==='function'){
    return window.__TAURI__.window.getCurrentWindow();
   }
   if(window.__TAURI__&&window.__TAURI__.webviewWindow&&typeof window.__TAURI__.webviewWindow.getCurrentWebviewWindow==='function'){
    return window.__TAURI__.webviewWindow.getCurrentWebviewWindow();
   }
  }catch(_){}
  return null;
 }

 function initFramelessWindow(){
  if(framelessInitialized)return;
  var winControls=document.getElementById('winControls');
  if(!winControls)return;
  framelessInitialized=true;

  document.documentElement.dataset.desktopApp='tauri';
  document.documentElement.dataset.desktopFrameless='1';
  winControls.hidden=false;

  var appWindow=getTauriWindow();
  var btnMin=document.getElementById('winMin');
  var btnMax=document.getElementById('winMax');
  var btnClose=document.getElementById('winClose');
  var lastMaximized=false;

  function applyWindowControlUI(isMax){
   lastMaximized=Boolean(isMax);
   var isEn=document.documentElement.dataset.lang==='en';
   document.documentElement.dataset.desktopMaximized=lastMaximized?'1':'0';
   winControls.setAttribute('aria-label',isEn?'Window controls':'窗口控制');
   if(btnMin){
    var minLbl=isEn?'Minimize':'最小化';
    btnMin.title=minLbl;
    btnMin.setAttribute('aria-label',minLbl);
   }
   if(btnMax){
    var maxLbl=lastMaximized?(isEn?'Restore':'还原'):(isEn?'Maximize':'最大化');
    btnMax.title=maxLbl;
    btnMax.setAttribute('aria-label',maxLbl);
    btnMax.innerHTML=lastMaximized?WIN_RESTORE_SVG:WIN_MAX_SVG;
   }
   if(btnClose){
    var closeLbl=isEn?'Close':'关闭';
    btnClose.title=closeLbl;
    btnClose.setAttribute('aria-label',closeLbl);
   }
  }

  function syncMaximizedState(){
   var win=appWindow||getTauriWindow();
   if(!win||typeof win.isMaximized!=='function'){
    applyWindowControlUI(lastMaximized);
    return Promise.resolve(lastMaximized);
   }
   return Promise.resolve(win.isMaximized()).then(function(isMax){
    applyWindowControlUI(Boolean(isMax));
    return Boolean(isMax);
   }).catch(function(){return lastMaximized;});
  }

  applyWindowControlUI(false);
  syncMaximizedState();

  if(typeof MutationObserver==='function'){
   try{
    new MutationObserver(function(){applyWindowControlUI(lastMaximized);}).observe(
     document.documentElement,
     {attributes:true,attributeFilter:['data-lang']}
    );
   }catch(_){}
  }

  if(btnMin){
   btnMin.addEventListener('click',function(){
    var win=appWindow||getTauriWindow();
    if(win&&typeof win.minimize==='function')Promise.resolve(win.minimize()).catch(function(){});
   });
  }

  if(btnMax){
   btnMax.addEventListener('click',function(){
    var win=appWindow||getTauriWindow();
    if(win&&typeof win.toggleMaximize==='function'){
     Promise.resolve(win.toggleMaximize()).then(syncMaximizedState).catch(function(){});
    }
   });
  }

  if(btnClose){
   btnClose.addEventListener('click',function(){
    var win=appWindow||getTauriWindow();
    if(win&&typeof win.close==='function')Promise.resolve(win.close()).catch(function(){});
   });
  }

  if(appWindow&&typeof appWindow.onResized==='function'){
   var resizeRaf=0;
   Promise.resolve(appWindow.onResized(function(){
    if(resizeRaf)return;
    resizeRaf=requestAnimationFrame(function(){
     resizeRaf=0;
     syncMaximizedState();
    });
   })).catch(function(){});
  }

  var header=document.querySelector('header');
  if(header){
   header.setAttribute('data-tauri-drag-region','deep');
   var nav=header.querySelector('nav');
   if(nav)nav.setAttribute('data-tauri-drag-region','deep');
   var dragTargets=header.querySelectorAll('.spacer, .brand, .headerCenter');
   for(var i=0;i<dragTargets.length;i++){
    dragTargets[i].setAttribute('data-tauri-drag-region','deep');
   }
   var noDragTargets=header.querySelectorAll('.menuBar, .viewSwitch, #panelToggles, #winControls, #title, details.menu');
   for(var m=0;m<noDragTargets.length;m++){
    noDragTargets[m].setAttribute('data-tauri-drag-region','false');
   }

   header.addEventListener('mousedown',function(ev){
    if(ev.button!==0)return;
    if(ev.target&&ev.target.closest&&ev.target.closest(INTERACTIVE_HEADER_SELECTOR))return;
    var hasNativeDrag=Boolean(window.__TAURI_INTERNALS__&&typeof window.__TAURI_INTERNALS__.invoke==='function');
    if(hasNativeDrag)return;
    var win=appWindow||getTauriWindow();
    if(!win)return;
    ev.preventDefault();
    if(ev.detail===2){
     if(typeof win.toggleMaximize==='function'){
      Promise.resolve(win.toggleMaximize()).then(syncMaximizedState).catch(function(){});
     }
    }else if(ev.detail===1){
     if(typeof win.startDragging==='function'){
      Promise.resolve(win.startDragging()).catch(function(){});
     }
    }
   });
  }
 }

 function resolveActiveProject(proj){
  if(proj&&typeof proj==='object')return proj;
  if(window.__gtpHost&&typeof window.__gtpHost.getProject==='function'){
   try{
    var hp=window.__gtpHost.getProject();
    if(hp&&typeof hp==='object')return hp;
   }catch(_){}
  }
  if(window.project&&typeof window.project==='object')return window.project;
  try{
   if(typeof project!=='undefined'&&project&&typeof project==='object')return project;
  }catch(_){}
  return null;
 }

 function serializeProjectText(proj,content){
  if(content!=null)return String(content);
  if(!proj)return '';
  if(typeof window.syncActiveTrack==='function'&&Array.isArray(proj.tracks)){
   try{window.syncActiveTrack(proj);}catch(_){}
  }
  return JSON.stringify(proj);
 }

 function defaultScoreFileName(defaultName,proj){
  var raw=String(defaultName||(proj&&proj.title)||'untitled').trim()||'untitled';
  return /\.genmu\.json$/i.test(raw)?raw:(raw.replace(/\.json$/i,'')+'.genmu.json');
 }

 async function waitForAlphaTab(timeoutMs){
  var deadline=Date.now()+(timeoutMs||8000);
  while(typeof window.alphaTab==='undefined'&&Date.now()<deadline){
   await new Promise(function(r){setTimeout(r,25);});
  }
 }

 async function waitForValidate(timeoutMs){
  var deadline=Date.now()+(timeoutMs||8000);
  while(typeof window.validate!=='function'&&Date.now()<deadline){
   await new Promise(function(r){setTimeout(r,25);});
  }
  if(typeof window.validate!=='function'){
   throw new Error('Score validator unavailable; refusing to open unvalidated project.');
  }
 }

 function openValidatedProject(proj,path){
  if(typeof window.validate!=='function'){
   throw new Error('Score validator unavailable; refusing to open unvalidated project.');
  }
  var validProj=window.validate(proj);
  if(path)projectPaths.set(validProj,path);
  if(window.__gtpHost&&typeof window.__gtpHost.openProject==='function'){
   window.__gtpHost.openProject(validProj);
   return validProj;
  }
  if(window.scoreTabs&&typeof window.scoreTabs.open==='function'){
   window.scoreTabs.open(validProj);
   return validProj;
  }
  try{
   if(typeof scoreTabs!=='undefined'&&scoreTabs&&typeof scoreTabs.open==='function'){
    scoreTabs.open(validProj);
    return validProj;
   }
  }catch(_){}
  return null;
 }

 var DesktopBridge={
  isDesktop:isTauri,
  isFrameless:isTauri,
  invoke:tauriInvoke,
  getCurrentWindow:getTauriWindow,
  initFramelessWindow:initFramelessWindow,
  validateAndOpenProject:openValidatedProject,
  minimize:function(){
   var win=getTauriWindow();
   return win&&typeof win.minimize==='function'?Promise.resolve(win.minimize()):Promise.resolve();
  },
  toggleMaximize:function(){
   var win=getTauriWindow();
   return win&&typeof win.toggleMaximize==='function'?Promise.resolve(win.toggleMaximize()):Promise.resolve();
  },
  isMaximized:function(){
   var win=getTauriWindow();
   return win&&typeof win.isMaximized==='function'?Promise.resolve(win.isMaximized()):Promise.resolve(false);
  },
  closeWindow:function(){
   var win=getTauriWindow();
   return win&&typeof win.close==='function'?Promise.resolve(win.close()):Promise.resolve();
  },
  startDragging:function(){
   var win=getTauriWindow();
   return win&&typeof win.startDragging==='function'?Promise.resolve(win.startDragging()):Promise.resolve();
  },
  getLaunchFile:function(){return isTauri?tauriInvoke('get_launch_file'):Promise.resolve(null);},
  readLocalFileB64:function(path){return tauriInvoke('read_local_file_b64',{path:path});},
  writeLocalFileText:function(path,content){
   var targetPath=String(path||'');
   var payload=String(content==null?'':content);
   return enqueueDesktopMap(desktopPathQueues,targetPath,function(){
    return tauriInvoke('write_local_file_text',{path:targetPath,content:payload});
   });
  },
  getLibraryDir:function(){return isTauri?tauriInvoke('get_library_dir'):Promise.resolve(null);},
  listLibraryScores:function(){return isTauri?tauriInvoke('list_library_scores'):Promise.resolve([]);},
  saveLibraryScore:function(fileName,content){
   var safeName=String(fileName||'untitled.genmu.json');
   var payload=String(content==null?'':content);
   var key=libraryQueueKey(safeName,payload);
   return enqueueDesktopMap(desktopPathQueues,key,function(){
    return tauriInvoke('save_library_score',{
     fileName:safeName,
     content:payload
    });
   });
  },
  deleteLibraryScore:function(path){return tauriInvoke('delete_library_score',{path:String(path||'')});},
  openLibraryDir:function(){
   if(!isTauri)return Promise.resolve(false);
   return tauriInvoke('open_library_dir').then(function(){return true;});
  },
  getProjectPath:function(proj){
   var target=arguments.length>0?proj:resolveActiveProject(null);
   return target&&typeof target==='object'?(projectPaths.get(target)||null):null;
  },
  setProjectPath:function(proj,path){
   if(!proj||typeof proj!=='object')return;
   if(path)projectPaths.set(proj,String(path));
   else projectPaths.delete(proj);
  },
  saveInPlace:function(defaultName,content,proj){
   if(!isTauri)return Promise.resolve({saved:false,unsupported:true,path:'',fileName:''});
   var targetProj=resolveActiveProject(proj);
   var payload=serializeProjectText(targetProj,content);
   var safeName=defaultScoreFileName(defaultName,targetProj);
   return enqueueDesktopWeak(desktopProjectQueues,targetProj,async function(){
    var localPath=targetProj?projectPaths.get(targetProj):null;
    if(localPath){
     await DesktopBridge.writeLocalFileText(localPath,payload);
     return {
      saved:true,
      path:localPath,
      fileName:basenameOf(localPath),
      location:'inplace'
     };
    }
    var res=await DesktopBridge.saveLibraryScore(safeName,payload);
    if(res&&res.saved&&res.path){
     if(targetProj)projectPaths.set(targetProj,res.path);
     return {
      saved:true,
      path:res.path,
      fileName:res.fileName||basenameOf(res.path),
      location:'library'
     };
    }
    return {saved:false,path:'',fileName:'',location:'library'};
   });
  },
  saveAs:function(defaultName,content,proj){
   if(!isTauri)return Promise.resolve({saved:false,cancelled:false,unsupported:true,path:'',fileName:''});
   var targetProj=resolveActiveProject(proj);
   var payload=serializeProjectText(targetProj,content);
   var suggested=defaultScoreFileName(defaultName,targetProj);
   return enqueueDesktopWeak(desktopProjectQueues,targetProj,async function(){
    var res=await tauriInvoke('save_score_as_dialog',{defaultName:suggested,content:payload});
    if(res&&res.saved&&res.path){
     if(targetProj)projectPaths.set(targetProj,res.path);
     return {
      saved:true,
      cancelled:false,
      path:res.path,
      fileName:res.fileName||basenameOf(res.path)
     };
    }
    return {
     saved:false,
     cancelled:res?Boolean(res.cancelled!==false):true,
     path:'',
     fileName:''
    };
   });
  },
  exportFileDialog:async function(blob,defaultName,opts){
   if(!isTauri)return {saved:false,cancelled:false,unsupported:true,path:'',fileName:''};
   var dataB64=await blobToB64(blob);
   var res=await tauriInvoke('export_file_as_dialog',{
    defaultName:String(defaultName||'export.wav'),
    dataB64:dataB64,
    filterName:(opts&&opts.filterName)||null,
    extensions:Array.isArray(opts&&opts.extensions)?opts.extensions:null
   });
   if(res&&res.saved&&res.path){
    return {
     saved:true,
     cancelled:false,
     path:res.path,
     fileName:res.fileName||basenameOf(res.path)
    };
   }
   return {
    saved:false,
    cancelled:res?Boolean(res.cancelled!==false):true,
    path:'',
    fileName:''
   };
  },
  pickExportDir:async function(defaultDir){
   if(!isTauri)return null;
   return tauriInvoke('pick_export_dir_dialog',{defaultDir:defaultDir||null});
  },
  writeExportFileInDir:async function(dirPath,fileName,blob){
   if(!isTauri)return {saved:false,unsupported:true,path:'',fileName:''};
   var dataB64=await blobToB64(blob);
   var res=await tauriInvoke('write_export_file_in_dir',{
    dirPath:String(dirPath||''),
    fileName:String(fileName||'export.wav'),
    dataB64:dataB64
   });
   return {
    saved:Boolean(res&&res.saved),
    path:(res&&res.path)||'',
    fileName:(res&&res.fileName)||basenameOf((res&&res.path)||fileName)
   };
  },
  openExportDir:async function(dirPath){
   if(!isTauri||!dirPath)return false;
   await tauriInvoke('open_export_dir',{dirPath:String(dirPath)});
   return true;
  },
  importToLibrary:function(proj,opts){
   if(!isTauri)return Promise.resolve({saved:false,unsupported:true,path:'',fileName:''});
   var targetProj=resolveActiveProject(proj);
   if(!targetProj)return Promise.resolve({saved:false,path:'',fileName:''});
   var payload=serializeProjectText(targetProj,opts&&opts.content!=null?opts.content:null);
   var fileName=defaultScoreFileName(opts&&opts.fileName,targetProj);
   return enqueueDesktopWeak(desktopProjectQueues,targetProj,async function(){
    var res=await DesktopBridge.saveLibraryScore(fileName,payload);
    if(res&&res.saved&&res.path){
     projectPaths.set(targetProj,res.path);
     return {
      saved:true,
      path:res.path,
      fileName:res.fileName||basenameOf(res.path),
      location:'library'
     };
    }
    return {saved:false,path:'',fileName:''};
   });
  },
  openLocalPath:async function(path){
   if(!isTauri||!path)return false;
   var name=basenameOf(path);
   var b64=await DesktopBridge.readLocalFileB64(path);
   var bytes=b64ToBytes(b64);
   if(/\.json$/i.test(name)){
    await waitForValidate(8000);
    var text=new TextDecoder('utf-8').decode(bytes);
    var parsed=JSON.parse(text);
    if(openValidatedProject(parsed,path)){
     if(typeof window.notify==='function')window.notify(isEnUI()?'Opened local project: '+name:'已打开本地工程：'+name);
     return true;
    }
    throw new Error('Unable to open validated project in studio host.');
   }
   await waitForAlphaTab(8000);
   var fileObj=new File([bytes],name,{type:'application/octet-stream'});
   if(typeof window.importScoreFile==='function'){
    await window.importScoreFile(fileObj);
    return true;
   }
   var input=document.getElementById('file');
   if(input&&typeof DataTransfer!=='undefined'){
    var dt=new DataTransfer();
    dt.items.add(fileObj);
    input.files=dt.files;
    input.dispatchEvent(new Event('change',{bubbles:true}));
    return true;
   }
   return false;
  },
  consumeLaunchFile:async function(handler){
   if(!isTauri||launchFileConsumed)return false;
   launchFileConsumed=true;
   var path=await DesktopBridge.getLaunchFile();
   if(!path)return false;
   if(/\.json$/i.test(path)){
    return DesktopBridge.openLocalPath(path);
   }
   var name=basenameOf(path);
   var b64=await DesktopBridge.readLocalFileB64(path);
   var bytes=b64ToBytes(b64);
   await waitForAlphaTab(8000);
   if(typeof handler==='function'){
    await handler(new File([bytes],name,{type:'application/octet-stream'}),path);
    return true;
   }
   return DesktopBridge.openLocalPath(path);
  }
 };
 window.GenmuDesktop=DesktopBridge;

 function wireDesktopDragDrop(){
  if(!isTauri)return;
  var evApi=window.__TAURI__&&window.__TAURI__.event;
  if(!evApi||typeof evApi.listen!=='function')return;
  var SCORE_EXT=/\.(gp|gp3|gp4|gp5|gpx|gp7|gp8|musicxml|xml|mxl|json)$/i;
  function setDropVisual(show){
   var ov=document.getElementById('dropOverlay')||document.querySelector('.pk-drop-overlay');
   if(ov){
    ov.hidden=!show;
    ov.classList.toggle('show',!!show);
    ov.classList.toggle('visible',!!show);
   }
  }
  evApi.listen('tauri://drag-enter',function(ev){
   var paths=(ev&&ev.payload&&Array.isArray(ev.payload.paths))?ev.payload.paths:[];
   if(!paths.length||paths.some(function(p){return SCORE_EXT.test(p);})){
    setDropVisual(true);
   }
  }).catch(function(){});
  evApi.listen('tauri://drag-leave',function(){
   setDropVisual(false);
  }).catch(function(){});
  evApi.listen('tauri://drag-drop',function(ev){
   setDropVisual(false);
   var paths=(ev&&ev.payload&&Array.isArray(ev.payload.paths))?ev.payload.paths:[];
   if(!paths.length)return;
   var target=paths.find(function(p){return SCORE_EXT.test(p);});
   if(!target){
    if(typeof window.notify==='function'){
     window.notify(isEnUI()?'Unsupported format. Drop a .gp, .musicxml, or .genmu.json score file.':'不支持的文件格式，请拖入 .gp / .musicxml / .genmu.json 曲谱文件。');
    }
    return;
   }
   DesktopBridge.openLocalPath(target).catch(function(err){
    if(typeof window.notify==='function'){
     window.notify((isEnUI()?'Drag-drop import failed: ':'拖入导入失败：')+String(err&&err.message||err));
    }
   });
  }).catch(function(){});
 }

 function wireDesktopIntegration(){
  if(!isTauri)return;
  document.documentElement.dataset.desktopApp='tauri';
  initFramelessWindow();
  wireDesktopDragDrop();
  if(typeof window.__v2Save!=='function'){
   document.addEventListener('click',function(ev){
    var saveBtn=ev.target&&ev.target.closest?ev.target.closest('#save'):null;
    if(!saveBtn)return;
    var proj=resolveActiveProject(null);
    if(!proj)return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    DesktopBridge.saveInPlace(defaultScoreFileName(null,proj),null,proj).then(function(res){
     if(res&&res.saved){
      if(window.__gtpHost&&typeof window.__gtpHost.markSaved==='function')window.__gtpHost.markSaved();
      if(typeof window.notify==='function'){
       window.notify((isEnUI()?'Saved: ':'已保存：')+(res.fileName||basenameOf(res.path)));
      }
     }
    }).catch(function(err){
     if(typeof window.notify==='function'){
      window.notify((isEnUI()?'Save failed: ':'保存失败：')+String(err));
     }
    });
   },true);
  }

  if(!launchFileConsumed){
   DesktopBridge.consumeLaunchFile(window.importScoreFile).catch(function(){});
  }
 }

 /* ---- Main fast-boot sequence ---- */
 if(isTauri){
  if(document.readyState==='loading'){
   document.addEventListener('DOMContentLoaded',initFramelessWindow,{once:true});
  }else{
   initFramelessWindow();
  }
 }
 registerServiceWorker();

 (async function boot(){
  if(isFileProto){
   failHud(
    'Split-asset app requires HTTP / PWA / Desktop. For offline double-click, open dist/genmu-standalone.html ' +
    '(分包版需通过 HTTP / PWA / 桌面端打开；离线双击请打开 dist/genmu-standalone.html)'
   );
   rejectReady(new Error('file:// protocol blocks fetch() for split sample banks'));
   return;
  }
  try{
   var mResp=await fetch(manifestUrl,{cache:'no-cache'});
   if(!mResp.ok)throw new Error('Manifest HTTP '+mResp.status);
   var manifest=await mResp.json();
   state.manifest=manifest;

   /* Start loading sample banks in parallel immediately */
   var bankJob=loadBanksFromManifest(manifest);

   /* Load small builtin scores (if configured) before executing app.js */
   await loadBuiltinScores(manifest);

   var waitAll=new URLSearchParams(location.search).get('waitBanks')==='1';
   if(waitAll)await bankJob;

   /* Boot app.js so score/UI is interactive in < 0.3s while banks finish streaming */
   await injectAppScript();
   wireDesktopIntegration();

   if(!waitAll)await bankJob;
  }catch(err){
   state.error=err;
   detachGuards();
   failHud((isEnUI()?'Failed to load sample banks: ':'采样库载入失败：')+(err&&err.message?err.message:String(err)));
   rejectReady(err);
  }
 })();
})();
