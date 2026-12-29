// Đo độ mượt của trang đọc qua cổng gỡ lỗi (CDP): node thu/do-muot.mjs <http://127.0.0.1:cổng> [tên]
// Dùng được cho WebView trong app bản debug (adb forward) và cho Chrome trên máy tính.
import { pathToFileURL } from 'node:url';
const sleep = ms => new Promise(r => setTimeout(r, ms));
export async function connect(base) {
  const t = (await (await fetch(base + '/json')).json()).find(x => x.type === 'page' && !x.url.startsWith('devtools'));
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((a, b) => { ws.onopen = a; ws.onerror = b; });
  let k = 0; const wait = new Map(), on = new Map();
  ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) { wait.get(d.id)?.(d); wait.delete(d.id); } else on.get(d.method)?.(d.params); };
  const send = (method, params = {}) => new Promise((ok, no) => { const id = ++k; wait.set(id, d => d.error ? no(new Error(method + ': ' + d.error.message)) : ok(d.result)); ws.send(JSON.stringify({ id, method, params })); });
  const js = async e => { const r = await send('Runtime.evaluate', { expression: `(async()=>{${e}})()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'lỗi js'); return r.result.value; };
  return { send, js, on: (m, f) => on.set(m, f), close: () => ws.close() };
}
// khoảng cách giữa các khung hình của luồng giao diện, và các việc chiếm luồng quá 50 ms
const REC = `window.__do={t:[],s:[],long:[]};__do.po=new PerformanceObserver(l=>l.getEntries().forEach(e=>__do.long.push(Math.round(e.duration))));__do.po.observe({entryTypes:['longtask']});(function f(t){__do.t.push(t);__do.s.push(viewer.scrollTop+viewer.scrollLeft);if(window.__do)__do.r=requestAnimationFrame(f)})(performance.now())`;
const END = `const o=__do;cancelAnimationFrame(o.r);o.po.disconnect();window.__do={t:[],s:[],long:[]};let mt=0,mf=0,di=0;for(let i=2;i<o.t.length;i++){const c=Math.abs(o.s[i]-o.s[i-1]);if(c>.5){mt+=o.t[i]-o.t[i-1];mf++;di+=c}}const d=o.t.slice(1).map((x,i)=>x-o.t[i]).slice(1).sort((a,b)=>a-b);const s=d.reduce((a,b)=>a+b,0);
return {troi:mf?+(mf/mt*1000).toFixed(1):0,xa:Math.round(di),giay:+(s/1000).toFixed(1),fps:+(d.length/s*1000).toFixed(1),p95:+d[Math.floor(d.length*.95)].toFixed(1),max:+d[d.length-1].toFixed(1),cham:+(100*d.filter(x=>x>25).reduce((a,b)=>a+b,0)/s).toFixed(1),long:o.long.length,longMs:o.long.reduce((a,b)=>a+b,0)}`;
export async function measure(p, name, act) {
  let tr = null;
  if (process.env.TRACE) try { tr = []; p.on('Tracing.dataCollected', d => tr.push(...d.value)); await p.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['disabled-by-default-devtools.timeline.frame', 'devtools.timeline.frame'], excludedCategories: ['*'] } }); } catch { tr = null; }
  await p.js(REC); await act(); const r = await p.js(END);
  if (tr) { const end = new Promise(ok => p.on('Tracing.tracingComplete', ok)); await p.send('Tracing.end'); await end;
    const n = x => tr.filter(e => e.name === x).length; r.ve = n('DrawFrame'); r.rot = n('DroppedFrame'); }
  console.log(`DO: ${name.padEnd(26)} ${JSON.stringify(r)}`); return r;
}
export const PDFS = `await needPdfLib(); const L=PDFLib, mk=async(ten,fn)=>{const d=await L.PDFDocument.create();await fn(d,await d.embedFont('Helvetica'));return new File([await d.save()],ten,{type:'application/pdf'})};
let s=5;const R=()=>(s=s*16807%2147483647)/2147483647;
const chu=await mk('Do chu.pdf',(d,f)=>{for(let i=1;i<=60;i++){const p=d.addPage([595,842]);p.drawText('Trang '+i,{x:50,y:790,size:20,font:f});for(let y=760;y>50;y-=13){let t='';while(t.length<88)t+=Math.floor(R()*1e6).toString(36)+' ';p.drawText(t,{x:50,y,size:10,font:f})}}});
const ve=await mk('Do ban ve.pdf',(d,f)=>{for(let i=1;i<=6;i++){const p=d.addPage([1190,842]);let o='0.3 w\\n';for(let k=0;k<20000;k++){const x=R()*1150+20,y=R()*800+20;o+=x.toFixed(1)+' '+y.toFixed(1)+' m '+(x+R()*40-20).toFixed(1)+' '+(y+R()*40-20).toFixed(1)+' l S\\n'}p.node.addContentStream(d.context.register(d.context.stream(o)));for(let k=0;k<300;k++)p.drawText('QEV-'+k,{x:R()*1100+20,y:R()*800+20,size:6,font:f})}});
await importFiles([chu]);await new Promise(r=>setTimeout(r,2500));await importFiles([ve]);await new Promise(r=>setTimeout(r,2500));`;
const open = (p, n) => p.js(`const t=performance.now();const r=library.find(r=>r.name===${JSON.stringify(n)});await openReader(r,null);const lim=t+30000;while(performance.now()<lim&&!els[0]?.querySelector('canvas.pdf'))await new Promise(r=>setTimeout(r,20));const ms=Math.round(performance.now()-t);await new Promise(r=>setTimeout(r,2500));return ms`);
const back = p => p.js(`document.querySelector('#backBtn').click();await new Promise(r=>setTimeout(r,1500))`);
// đo kỹ riêng việc kéo trang và chụm, lặp 3 lượt lấy số giữa. "troi" là hình/giây chỉ tính lúc trang đang trôi
export async function runPan(p, n = 3) {
  const all = [];
  for (let i = 0; i < n; i++) all.push(await run(p, "keo"));
  const mid = f => all.map(f).sort((a, b) => a - b)[n >> 1], o = {};
  for (const k of ['chu', 'ban-ve']) { o[k + '-keo-400% (lúc trôi)'] = mid(a => a[k + '-keo-400%'].troi); o[k + '-quãng trôi px'] = mid(a => a[k + '-keo-400%'].xa); o[k + '-keo khựng lâu nhất ms'] = mid(a => a[k + '-keo-400%'].max); o[k + '-chum'] = mid(a => a[k + '-chum'].fps); }
  return o;
}
export async function run(p, only = '') {
  const out = {}, m = async (n, f) => (out[n] = await measure(p, n, f));
  await p.js(`if(!library.some(r=>r.name==='Do chu')){${PDFS}} if(cur)document.querySelector('#backBtn').click();await new Promise(r=>setTimeout(r,2500))`);
  const { w, h } = await p.js('return {w:innerWidth,h:innerHeight}');
  const x = Math.round(w / 2), y = Math.round(h * .45);
  // ngón tay giả, 60 lần chạm mỗi giây như máy thật; không chờ trang trả lời, để trang chậm thì lộ ra là chậm
  const fingers = async (ms, at) => {
    const n = Math.round(ms / 16), pts = k => at(k).map(([X, Y], id) => ({ x: X, y: Y, id })), T = (type, k) => p.send('Input.dispatchTouchEvent', { type, touchPoints: k === null ? [] : pts(k) }).catch(() => {});
    T('touchStart', 0); const t0 = performance.now(); let last;
    for (let i = 1; i <= n; i++) { await sleep(Math.max(0, t0 + i * 16 - performance.now())); last = T('touchMove', i / n); }
    await last; await T('touchEnd', null);
  };
  const pan = (dx, dy, ms = 260) => fingers(ms, k => [[x + dx * (k - .5), y + dy * (k - .5)]]);
  const scroll = async n => { for (let i = 0; i < n; i++) { await pan(0, -h * .5, 200); await sleep(250); } };
  const pinch = s => fingers(500, k => { const r0 = s > 1 ? 45 : 45 / s, r = r0 * (1 + (s - 1) * k); return [[x - r * .7, y - r * .7], [x + r * .7, y + r * .7]]; });
  if (!['chu', 'ban-ve', 'keo'].includes(only)) {
  await m('thu-vien-dung-yen', () => sleep(2500));
  await m('thu-vien-keo', async () => { for (let i = 0; i < 4; i++) await pan(i % 2 ? -140 : 140, i % 2 ? 100 : -100); });
  }
  for (const [k, n] of [['chu', 'Do chu'], ['ban-ve', 'Do ban ve']]) {
    if (only && only !== k && only !== 'keo') continue;
    console.log(`DO: mở ${n}: ${out['mo-' + k] = await open(p, n)} ms`);
    if (only !== 'keo') { await m(k + '-cuon', () => scroll(8)); console.log('DO: đã cuộn', await p.js('return Math.round(viewer.scrollTop)'), 'px'); }
    await p.js('goTo(2,false);await new Promise(r=>setTimeout(r,1500))');
    await m(k + '-chum', async () => { await pinch(2.6); await sleep(600); await pinch(1.5); await sleep(600); await pinch(.4); await sleep(600); }); console.log('DO: zoom', await p.js('return zoom.toFixed(2)'));
    await p.js('setZoom(4);await new Promise(r=>setTimeout(r,3000))');
    await m(k + '-keo-400%', async () => { for (const [a, b] of [[-150, -250], [-150, -250], [150, -250], [150, 250], [-150, 250]]) { await pan(a, b); await sleep(150); } });
    await p.js('setZoom(1);await new Promise(r=>setTimeout(r,1200))');
    await back(p);
  }
  if (only && only !== 'but') return out;
  await open(p, 'Do chu');
  await p.js(`setEdit(true);setTool('pen');await new Promise(r=>setTimeout(r,800))`);
  await m('but-ve', async () => {
    for (let k = 0; k < 6; k++) { await fingers(560, u => [[60 + u * (w - 120), 200 + k * 40 + Math.sin(u * 14) * 40]]); await sleep(100); }
  });
  out.net = await p.js(`setEdit(false);const o=[];for(const z of [2,10,60]){setZoom(z,80,200);let d,c;for(let i=0;i<20&&!c;i++){await new Promise(r=>setTimeout(r,i?1000:4000));d=els[curPage-1];c=d.querySelector('canvas.hi')||d.querySelector('canvas.pdf')}o.push(+(c.width/c.getBoundingClientRect().width/devicePixelRatio).toFixed(2))}setZoom(1);await new Promise(r=>setTimeout(r,800));return o`);
  console.log('DO: độ nét ở 200%, 1000%, 6000%:', out.net.join(', ')); await back(p);
  return out;
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) { const p = await connect(process.argv[2]); await run(p); p.close(); }
