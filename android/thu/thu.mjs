// Chạy thử bản debug trên máy giả lập: node thu/thu.mjs <app-debug.apk> [câu thử.wav 16 kHz]
import { execFileSync as run } from 'node:child_process';
import fs from 'node:fs';
const [apk, wav] = process.argv.slice(2), PK = 'com.docpdf.reader';
const adb = (...a) => run('adb', a, { maxBuffer: 1 << 28 }), sh = c => adb('shell', c).toString(), sleep = ms => new Promise(r => setTimeout(r, ms));
let bad = 0; const ok = (n, v, x = '') => { console.log(`THU: ${v ? 'OK ' : 'SAI'} ${n} ${x}`); if (!v) bad++; };
// ảnh in thẳng ra nhật ký dạng base64
const shot = n => { fs.writeFileSync('a.png', adb('exec-out', 'screencap', '-p')); run('convert', ['a.png', '-resize', '400x', '-quality', '60', 'a.jpg']); for (const l of fs.readFileSync('a.jpg').toString('base64').match(/.{1,200}/g)) console.log(`ANH-${n}:${l}`); };
async function page() {   // nối vào trang trong app
  for (let i = 0; i < 40; i++) {
    try {
      const s = sh('cat /proc/net/unix').match(/webview_devtools_remote_\d+/g); const pid = sh('pidof ' + PK).trim();
      const name = s && s.find(x => x.endsWith('_' + pid)); if (!name) throw 0;
      adb('forward', 'tcp:9333', 'localabstract:' + name);
      const t = (await (await fetch('http://127.0.0.1:9333/json')).json()).find(x => x.type === 'page'); if (!t) throw 0;
      const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((a, b) => { ws.onopen = a; ws.onerror = b; });
      let k = 0; const wait = new Map(); ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) wait.get(d.id)(d); };
      const js = async e => { const id = ++k; ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: `(async()=>{${e}})()`, awaitPromise: true, returnByValue: true } }));
        const d = await Promise.race([new Promise(r => wait.set(id, r)), sleep(90000).then(() => ({ error: 'quá giờ' }))]); return d.result?.exceptionDetails ? 'LỖI ' + d.result.exceptionDetails.exception?.description : d.error ? 'LỖI ' + JSON.stringify(d.error) : d.result.result.value; };
      return { js, close: () => ws.close() };
    } catch { await sleep(1500); }
  }
  throw new Error('không thấy trang trong app');
}
// bỏ màn chào lần đầu của Chrome, để trang mở thẳng
sh(`echo 'chrome --disable-fre --no-first-run --no-default-browser-check' > /data/local/tmp/chrome-command-line; am set-debug-app --persistent com.android.chrome`);
adb('install', '-r', '-g', apk);
sh(`am start -W -n ${PK}/.MainActivity`); await sleep(6000);
let p = await page();
ok('trang mở', await p.js('return typeof Sync==="object" && !!document.querySelector("#addBtn")'), await p.js('return navigator.userAgent.match(/Chrome\\S+/)[0]+" "+innerWidth+"x"+innerHeight'));
shot('thu-vien');
ok('phông chữ trong app', await p.js('await document.fonts.load("700 16px \\"Be Vietnam Pro\\"","ệ"); return document.fonts.check("700 16px \\"Be Vietnam Pro\\"","ệ")'));
const name = await p.js(`await needPdfLib(); const d=await PDFLib.PDFDocument.create(), f=await d.embedFont('Helvetica');
  for(let i=1;i<6;i++) d.addPage([400,560]).drawText('Trang '+i,{x:60,y:440,size:44,font:f});
  await importFiles([new File([await d.save()],'Tài liệu thử.pdf',{type:'application/pdf'})]); await new Promise(r=>setTimeout(r,4000)); return library.map(r=>r.name+' '+r.pages).join()+' '+(document.querySelector('#reader').classList.contains('hidden')?'':'đang đọc')`);
ok('thêm và đọc PDF (không cần mạng)', name === 'Tài liệu thử 5 đang đọc', name); shot('doc');
const net = await p.js(`const o=[]; for (const z of [2,10,60]) { setZoom(z,80,200); await new Promise(r=>setTimeout(r,3500)); const d=els[curPage-1], c=d.querySelector('canvas.hi')||d.querySelector('canvas.pdf'); o.push(z*100+'%: '+(c.width/c.getBoundingClientRect().width/devicePixelRatio).toFixed(2)); } return o.join(', ')`);
ok('chữ nét khi phóng to (1 = đúng độ nét màn hình)', !net.startsWith('LỖI') && net.match(/: [\d.]+/g).every(x => +x.slice(2) > 0.97), net); shot('phong-to'); await p.js('setZoom(1); await new Promise(r=>setTimeout(r,1500))');
ok('vẽ PDF ở luồng riêng', await p.js('return offMain && !!els[0].querySelector("canvas.pdf")._direct'));
const save = await p.js(`library[0].edits.rot={0:90}; const b=await buildPdf(library[0]); const a=document.createElement('a'); a.href=URL.createObjectURL(new Blob([b],{type:'application/pdf'})); a.download='Bản đã sửa.pdf'; a.click(); await new Promise(r=>setTimeout(r,3000)); return b.length`);
const ls = sh('ls -l /sdcard/Download'); ok('lưu vào Tải về', ls.includes('Bản đã sửa.pdf') && ls.includes(' ' + save + ' '), ls.trim().split('\n').pop());
sh('input keyevent 4'); await sleep(2500); ok('nút Back đóng trình đọc', await p.js('return document.querySelector("#reader").classList.contains("hidden")'));
if (wav && fs.existsSync(wav)) {
  const b = fs.readFileSync(wav), i = b.indexOf('data') + 8;
  for (const [ten, tai] of [['TinyASR', 'DocPDFTiny'], ['ChunkFormer', 'DocPDFChunk']]) {
    const r = await p.js(`const u=Uint8Array.from(atob(${JSON.stringify(b.subarray(i, i + 32000 * 15).toString('base64'))}),c=>c.charCodeAt(0)); const f=Float32Array.from(new Int16Array(u.buffer,0,u.length>>1),v=>v/32768); const t=performance.now(); return await ${tai}.transcribe(f, 'pump list')+' · '+Math.round(performance.now()-t)+' ms'`);
    ok('bộ nghe ' + ten, /\p{L}{2,}.* · /u.test(r) && !String(r).startsWith('LỖI'), r);
  }
  ok('TinyASR là bộ nghe mặc định', await p.js('return Ask.voiceSource()') === 'TinyASR');
}
ok('thu âm', /^\d/.test(await p.js('const R=pcmRec(); await R.ready; await new Promise(r=>setTimeout(r,1500)); const s=R.seconds(); R.close(); return s>0.8?s.toFixed(2)+"s":"không có tiếng "+s')));
// bấm đăng nhập: app phải bật trình duyệt, không mở trang Google trong app
await p.js('setTimeout(()=>Sync.tap(),50)'); await sleep(7000); shot('dang-nhap');
const top = sh('dumpsys activity activities').match(/(?:topResumedActivity|ResumedActivity)[^\n]*/)?.[0] || ''; ok('đăng nhập mở trình duyệt', top.includes('com.android.chrome/'), top);
// kết quả đăng nhập quay về app; state sai thì phải bị bỏ
const st = (await p.js('return localStorage.getItem("pdfr:gstate")')); p.close();
sh(`am start -a android.intent.action.VIEW -d 'docpdf://oauth#access_token=gia\\&expires_in=3600\\&state=app-SAI'`); await sleep(5000); p = await page();
ok('state lạ bị bỏ', await p.js('return !localStorage.getItem("pdfr:gtok")')); p.close();
sh(`am start -a android.intent.action.VIEW -d 'docpdf://oauth#error=access_denied\\&state=app-${st}'`); await sleep(5000); p = await page();
const back = await p.js('return document.querySelector("#sync").textContent+" | "+location.hash'); ok('kết quả đăng nhập về đúng app', /\| $/.test(back) && await p.js('return library.length')===1, back); p.close();
// chặng thật: trang web trên GitHub Pages tự chuyển về app khi thấy state=app-
sh(`am start -a android.intent.action.VIEW -d 'https://dangtuananh311004.github.io/nhac-thuoc/pdf-reader/#error=thu\\&state=app-thu'`); await sleep(12000); shot('chuyen-ve');
const top2 = sh('dumpsys activity activities').match(/(?:topResumedActivity|ResumedActivity)[^\n]*/)?.[0] || ''; ok('trình duyệt tự chuyển về app', top2.includes(PK + '/'), top2);
const log = adb('logcat', '-d', '-s', 'AndroidRuntime:E', 'DocPDF:E').toString().split('\n').filter(l => /DocPDF|docpdf|FATAL|Exception/.test(l)); console.log('LOG:', log.slice(0, 30).join('\nLOG: '));
ok('không văng', !log.some(l => /FATAL/.test(l)));
console.log(bad ? `THU: ${bad} mục chưa đạt` : 'THU: đạt hết'); process.exitCode = bad ? 1 : 0;
