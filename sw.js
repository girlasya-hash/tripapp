const V='trip-v16';
const FILES=['./','index.html','style.css','app.js','reading.js','manifest.webmanifest','icon-192.png','icon-512.png','apple-touch-icon.png'];
// 설치할 때 브라우저 캐시를 건너뛰고 서버에서 새로 받음 (예전 파일이 섞이지 않게)
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>Promise.all(FILES.map(f=>fetch(new Request(f,{cache:'reload'})).then(r=>{if(r.ok)return c.put(f,r)})))).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==V).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
// 인터넷 되면 항상 최신 파일(최대 3초 기다림), 안 되면 저장된 파일
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.origin!==location.origin)return;
  const req=e.request.mode==='navigate'?'index.html':e.request;
  e.respondWith((async()=>{
    const c=await caches.open(V);
    const net=fetch(e.request,{cache:'no-cache'}).then(r=>{if(r.ok)c.put(req,r.clone());return r});
    const timeout=new Promise(res=>setTimeout(res,3000));
    try{const r=await Promise.race([net,timeout]);if(r)return r;}catch{}
    return (await c.match(req,{ignoreSearch:true}))||net;
  })());
});
