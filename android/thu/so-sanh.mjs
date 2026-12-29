// So độ mượt hai bản debug trên máy giả lập: node thu/so-sanh.mjs <bản cũ.apk> <bản mới.apk>
// Máy giả lập vẽ bằng CPU nên con số thấp hơn máy thật nhiều; chỉ dùng để so hai bản với nhau.
import { execFileSync as run } from 'node:child_process';
import { connect, run as measure, runPan } from './do-muot.mjs';
const PK = 'com.docpdf.reader', adb = (...a) => run('adb', a, { maxBuffer: 1 << 28 }).toString(), sleep = ms => new Promise(r => setTimeout(r, ms));
const all = [];
try { adb('uninstall', PK); } catch {}
for (const [k, apk] of [['cu', process.argv[2]], ['moi', process.argv[3]]]) {
  adb('install', '-r', '-d', '-g', apk);   // bản mới cài đè lên bản cũ, thư viện phải còn nguyên
  adb('shell', `am start -W -n ${PK}/.MainActivity`); await sleep(9000);
  let p; for (let i = 0; i < 20 && !p; i++) try {
    const pid = adb('shell', 'pidof ' + PK).trim(); adb('forward', 'tcp:9444', 'localabstract:webview_devtools_remote_' + pid); p = await connect('http://127.0.0.1:9444');
  } catch { await sleep(1500); }
  console.log('DO: ===== bản', k, await p.js('return library.length + " file có sẵn, " + devicePixelRatio + " dpr"'));
  all.push({ ...await measure(p), ...await runPan(p) });
  if (k === 'moi') { console.log('DO: ===== bản moi, luồng riêng vẽ bằng GPU'); await p.js('paintHWA=true'); all.push({ ...await measure(p), ...await runPan(p) }); }
  p.close();
}
console.log('SO: hình/giây, cũ -> mới -> mới có GPU');
for (const n of Object.keys(all[0])) if (all[0][n]?.fps) console.log(`SO: ${n.padEnd(20)} ${all[0][n].fps} -> ${all[1][n].fps} -> ${all[2][n].fps}   khựng lâu nhất ${all[0][n].max} -> ${all[1][n].max} -> ${all[2][n].max} ms`);
else console.log('SO:', n, all[0][n], '->', all[1][n], '->', all[2][n]);
