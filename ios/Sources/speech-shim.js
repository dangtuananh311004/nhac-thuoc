/* Thay window.SpeechRecognition của WebKit (hay treo trên iOS 27, lỗi WebKit 321436)
   bằng bộ nhận giọng nói gốc của Apple, qua cầu nối "speech" của app. */
(() => {
  'use strict';
  const port = window.webkit && webkit.messageHandlers && webkit.messageHandlers.speech;
  if (!port) return;
  window.__docpdfApp = true;

  // Bản 1.0 tắt việc nhờ máy chủ AI chép chữ. Từ 1.1 bật lại một lần (máy chủ hiểu câu trộn Việt – Anh);
  // sau đó người dùng tự bật tắt trong nút chìa khoá.
  try {
    if (localStorage.getItem('pdfr:nativeSpeech') !== '2') {
      localStorage.setItem('pdfr:nativeSpeech', '2');
      localStorage.removeItem('pdfr:vsrv');
    }
  } catch {}

  let seq = 0, fingers = 0;
  const live = new Map();

  // Tên file, thư mục đang có, để bộ nghe viết đúng mã như "KM-MD-ELE"
  function hints() {
    const out = [];
    try { if (typeof Folders !== 'undefined') for (const f of Folders.list) out.push(f.name); } catch {}
    try { if (typeof library !== 'undefined') for (const r of library) out.push(r.name.replace(/\.pdf$/i, '')); } catch {}
    return out.filter(Boolean).map(s => String(s).slice(0, 80)).slice(0, 100);
  }

  class SpeechRecognition extends EventTarget {
    constructor() {
      super();
      this.lang = 'vi-VN'; this.continuous = false; this.interimResults = false; this.maxAlternatives = 1;
      for (const t of ['start', 'audiostart', 'speechstart', 'result', 'nomatch', 'error', 'end']) this['on' + t] = null;
      this._id = 0;
    }
    start() {
      if (this._id) throw new DOMException('Đang nghe rồi', 'InvalidStateError');
      this._id = ++seq; this._held = fingers > 0;
      live.set(this._id, this);
      port.postMessage({ cmd: 'start', id: this._id, lang: this.lang, continuous: !!this.continuous || this._held, hints: hints() });
    }
    stop() { if (this._id) port.postMessage({ cmd: 'stop', id: this._id }); }
    abort() { if (this._id) port.postMessage({ cmd: 'abort', id: this._id }); }
    _fire(type, props) {
      const e = Object.assign(new Event(type), props);
      try { if (typeof this['on' + type] === 'function') this['on' + type](e); } catch (err) { console.error(err); }
      this.dispatchEvent(e);
    }
  }

  window.__nativeSpeech = (id, type, data) => {
    const r = live.get(id);
    if (!r) return;
    if (r._native) return r._native(type, data);
    if (type === 'result') {
      if (!data.final && !r.interimResults) return;
      const alts = data.alts.slice(0, Math.max(1, r.maxAlternatives)).map(t => ({ transcript: t, confidence: data.final ? 0.9 : 0 }));
      alts.isFinal = data.final;
      alts.item = i => alts[i];
      const results = [alts];
      results.item = i => results[i];
      r._fire('result', { resultIndex: 0, results });
    } else if (type === 'error') r._fire('error', { error: data.error, message: data.message || '' });
    else if (type === 'end') { live.delete(id); r._id = 0; r._fire('end'); }
    else r._fire(type);
  };

  /* Trang web trên iPhone không gọi stop() khi nhả tay (để tránh lỗi của Safari) mà chờ phiên tự kết thúc.
     Bộ nghe gốc không có lỗi đó, nên nhả tay là chốt câu và tắt micro ngay. */
  const down = () => { fingers++; };
  const up = e => {
    fingers = Math.max(0, fingers - 1);
    // Thao tác bị hệ thống ngắt: trang nghe tiếp như chế độ chạm, để bộ nghe tự dừng khi ngừng nói
    for (const r of live.values()) if (r._held) {   // chỉ phiên SpeechRecognition; phiên thu âm do trang tự dừng
      r._held = false;
      port.postMessage({ cmd: e.type === 'pointerup' ? 'stop' : 'auto', id: r._id });
    }
  };
  addEventListener('pointerdown', down, true);
  addEventListener('pointerup', up, true);
  addEventListener('pointercancel', up, true);

  window.SpeechRecognition = window.webkitSpeechRecognition = SpeechRecognition;

  /* ===== Thu âm rồi nhờ máy chủ AI chép chữ =====
     Thay pcmRec và liveStt của trang: app thu âm bằng micro gốc, bộ nghe của Apple cho chữ nháp ngay lúc đang nói,
     máy chủ AI chép lại cho đúng câu trộn Việt – Anh. Máy chủ lỗi hay quá chậm thì dùng chữ nháp. */
  const RATE = 16000;
  let serverDeaf = false;   // model của người bán không nhận âm thanh

  // duplex: thu âm trong lúc app đang đọc to, đã khử tiếng loa (live chat)
  function nativeRec(opts) {
    const id = ++seq;
    let chunks = [], n = 0, last = new Float32Array(0), text = '', onText = null, closed = false;
    let ok, bad, over;
    const ready = new Promise((a, b) => { ok = a; bad = b; });
    const ended = new Promise(a => { over = a; });
    live.set(id, { _native(type, d) {
      if (type === 'audiostart') ok();
      else if (type === 'pcm') {
        const raw = atob(d.b64), len = raw.length >> 1, f = new Float32Array(len);
        for (let i = 0; i < len; i++) { const v = raw.charCodeAt(2 * i) | (raw.charCodeAt(2 * i + 1) << 8); f[i] = (v > 32767 ? v - 65536 : v) / 32768; }
        chunks.push(f); n += len; last = f;
      } else if (type === 'result') { if (d.alts[0]) { text = d.alts[0]; if (onText) onText(text); } }
      else if (type === 'error') bad(new Error(d.message || d.error));
      else if (type === 'end') { live.delete(id); bad(new Error('aborted')); over(); }
    } });
    port.postMessage({ cmd: 'start', id, lang: 'vi-VN', continuous: true, record: true, duplex: !!(opts && opts.duplex), hints: hints() });
    const an = { fftSize: 1024, getByteTimeDomainData(buf) {
      const o = Math.max(0, last.length - buf.length);
      for (let i = 0; i < buf.length; i++) buf[i] = Math.max(0, Math.min(255, 128 + (last[o + i] || 0) * 384));
    } };
    return {
      ready, an, ended,
      stream: { getTracks: () => [], getAudioTracks: () => [{}] },
      seconds: () => n / RATE,
      snap() { const all = new Float32Array(n); let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; } return all; },
      close() { if (closed) return; closed = true; port.postMessage({ cmd: 'stop', id }); },
      get draft() { return text; }, set onText(f) { onText = f; }
    };
  }

  /* ===== Bộ nghe tiếng Việt chạy ngay trong máy: TinyASR, ChunkFormer, Cohere và Qwen =====
     Trang gọi DocPDFTiny.transcribe(âm thanh 16 kHz, từ gợi ý) hoặc DocPDFChunk, DocPDFCohere .transcribe(âm thanh 16 kHz)
     và nhận về chữ; cách dùng do trang quyết định. */
  if (window.__docpdfChunk || window.__docpdfTiny || window.__docpdfCohere || window.__docpdfQwen) {
    const waiting = new Map(); let k = 0;
    window.__chunkformer = (id, d) => { const w = waiting.get(id); if (!w) return; waiting.delete(id); if (d.error) w.no(new Error(d.error)); else w.ok(d.text || ''); };
    const ear = engine => ({ warm() { port.postMessage({ cmd: 'warm', id: 0, engine }); }, transcribe(f, hints) {
      const b = new Uint8Array(f.length * 2), v = new DataView(b.buffer);
      for (let i = 0; i < f.length; i++) v.setInt16(i * 2, Math.max(-1, Math.min(1, f[i])) * 32767, true);
      let s = ''; for (let i = 0; i < b.length; i += 8190) s += btoa(String.fromCharCode.apply(null, b.subarray(i, i + 8190)));   // 8190 chia hết cho 3 nên ghép được
      return new Promise((ok, no) => { const id = ++k; waiting.set(id, { ok, no }); port.postMessage({ cmd: 'transcribe', id, b64: s, engine, hints: String(hints || '') }); });
    } });
    if (window.__docpdfChunk) window.DocPDFChunk = ear('chunk');
    if (window.__docpdfTiny) window.DocPDFTiny = ear('tiny');
    if (window.__docpdfCohere) {
      window.DocPDFCohere = ear('cohere');
      try { if (localStorage.getItem('pdfr:ear') === 'co') window.DocPDFCohere.warm(); } catch {}
    }
    // Qwen 1,8 GB nên không nằm sẵn trong app: get() hỏi rồi tải về máy một lần, tải xong app gọi __qwenReady
    if (window.__docpdfQwen) {
      const q = window.DocPDFQwen = Object.assign(ear('qwen'), {
        heavy: true, ready: window.__docpdfQwen === 'ready',
        get() { port.postMessage({ cmd: 'getQwen', id: 0 }); },
        remove() { port.postMessage({ cmd: 'removeQwen', id: 0 }); }
      });
      window.__qwenReady = (ready, chosen) => {
        q.ready = ready;
        try { if (ready && chosen) { localStorage.setItem('pdfr:ear', 'qw'); q.warm(); } } catch {}
        dispatchEvent(new Event('docpdf-ear'));
      };
      try { if (q.ready && localStorage.getItem('pdfr:ear') === 'qw') q.warm(); } catch {}
    }
  }

  /* ===== Đọc to câu trả lời (live chat) =====
     say() xong khi đọc hết câu hoặc bị ngắt; true là đã đọc hết. */
  const talking = new Map(); let said = 0;
  window.__spoken = (id, ok) => { const f = talking.get(id); talking.delete(id); if (f) f(ok); };
  window.DocPDFSpeak = {
    duplex: true,   // app cho thu âm cùng lúc với đọc to: pcmRec({ duplex: true })
    say(text, lang) { return new Promise(ok => { const id = ++said; talking.set(id, ok); port.postMessage({ cmd: 'speak', id, text: String(text), lang: lang || 'vi-VN' }); }); },
    stop() { port.postMessage({ cmd: 'hush', id: 0 }); }
  };

  /* ===== Live chat trên Dynamic Island =====
     Trang gọi start, state, end theo trạng thái micro; bấm Dừng trên đảo thì app gọi onstop.
     Lúc app ở nền, iOS làm chậm setTimeout và dừng requestAnimationFrame, nên hai hàm này chạy theo nhịp app gõ. */
  if (window.__docpdfIsland) {
    const post = (cmd, d) => port.postMessage({ cmd, id: 0, ...d });
    let on = false, last = '';
    const later = window.setTimeout.bind(window), drop = window.clearTimeout.bind(window);
    const paint = window.requestAnimationFrame.bind(window), unpaint = window.cancelAnimationFrame.bind(window);
    const due = new Map(); let n = 0;
    const away = () => on && document.hidden;
    const add = (f, at) => { due.set(--n, { f, at }); return n; };   // số âm, không trùng với số của trình duyệt
    window.setTimeout = (f, ms, ...a) => away() && typeof f === 'function' ? add(() => f(...a), performance.now() + (+ms || 0)) : later(f, ms, ...a);
    window.clearTimeout = id => { if (id < 0) due.delete(id); else drop(id); };
    window.requestAnimationFrame = f => away() ? add(() => f(performance.now()), 0) : paint(f);
    window.cancelAnimationFrame = id => { if (id < 0) due.delete(id); else unpaint(id); };
    window.__docpdfTick = () => {
      const now = performance.now();
      for (const [id, e] of [...due]) if (e.at <= now && due.delete(id)) try { e.f(); } catch (err) { console.error(err); }
    };
    // về lại app hoặc tắt live chat: trả các việc còn chờ cho đồng hồ của trình duyệt
    const giveBack = () => { const now = performance.now(); for (const [id, e] of [...due]) later(() => { if (due.delete(id)) e.f(); }, Math.max(0, e.at - now)); };
    document.addEventListener('visibilitychange', () => { if (!document.hidden) giveBack(); });
    const isle = window.DocPDFIsland = {
      onstop: null,
      get on() { return on; },
      start(doc) { on = true; last = ''; post('live', { on: true, doc: String(doc || '') }); },
      state(phase, line) { const k = phase + '|' + (line || ''); if (!on || k === last) return; last = k; post('state', { phase, line: String(line || '') }); },
      bar(show) { post('bar', { on: !!show }); },   // ẩn giờ và pin lúc khung micro nở hai bên đảo
      end() { if (!on) return; on = false; giveBack(); post('live', { on: false }); }
    };
    window.__islandStop = msg => { if (!on) return; on = false; giveBack(); if (isle.onstop) isle.onstop(msg); };
    post('bar', { on: true });
    post('live', { on: false });   // trang vừa tải lại: tắt micro và đảo của lần trước
  }

  const words = t => t.split(/\s+/).filter(Boolean);
  const peak = (a, from = 0) => { let p = 0; for (let i = from; i < a.length; i++) p = Math.max(p, Math.abs(a[i])); return p; };
  const deaf = e => {
    if (![400, 404, 405, 415, 422].includes(e && e.status)) return;
    if (!serverDeaf && typeof toast === 'function') toast('Model của người bán không nhận âm thanh. App đang dùng chữ của bộ nghe iPhone.', 5000);
    serverDeaf = true;
  };

  function nativeLive(R, hint, show) {
    let stopped = false, busy = null, busyLen = 0, doneLen = 0, doneText = '', doneWords = 0;
    // chữ máy chủ đã chép, nối thêm phần nháp nói sau đó
    const paint = () => { if (stopped || document.querySelector('#ptt.far')) return;   // đang trượt ra để huỷ: giữ dòng nhắc
      const t = doneText ? [doneText, ...words(R.draft).slice(doneWords)].join(' ') : R.draft; if (t) show(t); };
    R.onText = paint;
    const ask = pcm => Ask.transcribeWav(wav16(pcm), hint);
    const tick = () => {
      if (stopped) return;
      const sec = R.seconds();
      if (!busy && !serverDeaf && R.draft && sec > 0.9 && sec - doneLen > Math.max(0.6, sec * 0.12) && sec < 45) {
        const len = busyLen = sec, w = words(R.draft).length;
        busy = ask(R.snap()).then(t => { if (t) { doneText = t; doneLen = len; doneWords = w; paint(); } }).catch(deaf).finally(() => { busy = null; });
      }
      setTimeout(tick, 200);
    };
    setTimeout(tick, 600);
    return {
      stop() { stopped = true; },
      last: () => doneText,
      async reuse() {
        await R.ended;                      // nhận nốt chữ và âm thanh cuối
        const pcm = R.snap(), total = pcm.length / RATE, loud = peak(pcm);
        if (loud < 0.004 && !R.draft) return '';
        const covers = len => len > 0 && (len >= total - 0.3 || peak(pcm, Math.floor(len * RATE)) < Math.max(0.006, loud * 0.1));
        if (busy && covers(busyLen)) await Promise.race([busy, new Promise(r => setTimeout(r, 8000))]);
        if (doneText && covers(doneLen)) return doneText;
        if (!serverDeaf) {
          const t = await Promise.race([ask(pcm).catch(e => { deaf(e); return ''; }), new Promise(r => setTimeout(r, R.draft ? 8000 : 15000, ''))]);
          if (t) return t;
        }
        return R.draft;
      }
    };
  }

  document.addEventListener('DOMContentLoaded', () => {
    if (typeof pcmRec !== 'function' || typeof liveStt !== 'function' || typeof wav16 !== 'function') return console.warn('Trang đã đổi phần thu âm, dùng cách của trang');
    window.pcmRec = nativeRec;
    window.liveStt = nativeLive;
  });
})();
