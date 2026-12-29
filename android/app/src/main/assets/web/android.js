/* Cầu nối giữa trang và phần Android (MainActivity.java, lớp Bridge).
   Mở index.html trong trình duyệt thường thì window.DocPDFAndroid không có, file này không làm gì. */
(() => {
  'use strict';
  const A = window.DocPDFAndroid;
  if (!A) return;

  /* ----- gửi file từ trang sang Android theo từng khúc, vì cầu nối chỉ nhận chuỗi ----- */
  const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 8190) s += btoa(String.fromCharCode.apply(null, u8.subarray(i, i + 8190))); return s; };   // 8190 chia hết cho 3 nên ghép được
  async function sendFile(blob, name, how) {
    const id = A.fileBegin(name, blob.type || 'application/octet-stream');
    if (!id) throw new Error('máy không tạo được file tạm');
    const STEP = 3 * 256 * 1024;
    for (let o = 0; o < blob.size; o += STEP) {
      const part = new Uint8Array(await blob.slice(o, o + STEP).arrayBuffer());
      if (!A.fileAppend(id, b64(part))) throw new Error('không ghi được file, có thể máy hết dung lượng');
    }
    if (!A.fileEnd(id, how)) throw new Error('không lưu được file');
  }
  const say = (t, ms) => { try { toast(t, ms); } catch {} };

  // nút "Tải xuống" của trang bấm vào thẻ <a download href="blob:…">: lưu vào thư mục Tải về của máy
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (!this.download || !this.href.startsWith('blob:')) return click.call(this);
    const name = this.download;
    fetch(this.href).then(r => r.blob()).then(b => sendFile(b, name, 'save'))
      .then(() => say('Đã lưu "' + name + '" vào thư mục Tải về', 4000), e => say('Chưa lưu được: ' + e.message, 5000));
  };

  // WebView không có navigator.share: dùng bảng chia sẻ của Android
  navigator.canShare = d => !!(d && d.files && d.files.length === 1);
  navigator.share = d => sendFile(d.files[0], d.files[0].name, 'share').catch(e => { say('Chưa chia sẻ được: ' + e.message, 5000); throw e; });

  /* ----- TinyASR, ChunkFormer: bộ nghe tiếng Việt chạy trong máy ----- */
  if (A.hasTinyASR() || A.hasChunkFormer()) {
    const waiting = new Map(); let k = 0;
    window.__chunkformer = (id, d) => { const w = waiting.get(id); if (!w) return; waiting.delete(id); if (d.error) w.no(new Error(d.error)); else w.ok(d.text || ''); };
    const ear = go => ({ transcribe(f, hints) {   // f: âm thanh 16 kHz, Float32 từ -1 đến 1
      const u8 = new Uint8Array(f.length * 2), v = new DataView(u8.buffer);
      for (let i = 0; i < f.length; i++) v.setInt16(i * 2, Math.max(-1, Math.min(1, f[i])) * 32767, true);
      return new Promise((ok, no) => { const id = ++k; waiting.set(id, { ok, no }); go(id, b64(u8), String(hints || '')); });
    } });
    if (A.hasTinyASR()) window.DocPDFTiny = ear((id, s, hints) => A.transcribeTiny(id, s, hints));
    if (A.hasChunkFormer()) window.DocPDFChunk = ear((id, s) => A.transcribe(id, s));
  }

  /* ----- "Bộ nghe của máy": WebView không có SpeechRecognition, dùng bộ nhận giọng nói của Android ----- */
  let seq = 0; const live = new Map();
  class SpeechRecognition extends EventTarget {
    constructor() { super(); this.lang = 'vi-VN'; this.continuous = false; this.interimResults = false; this.maxAlternatives = 1; this._id = 0; }
    start() {
      if (this._id) throw new DOMException('Đang nghe rồi', 'InvalidStateError');
      this._id = ++seq; live.set(this._id, this); A.speechStart(this._id, this.lang);
    }
    stop() { if (this._id) A.speechStop(this._id, false); }
    abort() { if (this._id) A.speechStop(this._id, true); }
    _fire(type, props) { const e = Object.assign(new Event(type), props); const f = this['on' + type]; if (typeof f === 'function') try { f.call(this, e); } catch (x) { console.error(x); } this.dispatchEvent(e); }
  }
  if (A.hasSpeech()) window.SpeechRecognition = window.webkitSpeechRecognition = SpeechRecognition;
  else window.SpeechRecognition = window.webkitSpeechRecognition = undefined;
  window.__nativeSpeech = (id, type, d) => {
    const r = live.get(id); if (!r) return;
    if (type === 'result') {
      if (!d.final && !r.interimResults) return;
      const alts = d.alts.slice(0, Math.max(1, r.maxAlternatives)).map(t => ({ transcript: t, confidence: d.final ? .9 : 0 }));
      if (!alts.length) return;
      alts.isFinal = d.final; r._fire('result', { resultIndex: 0, results: [alts] });
    } else if (type === 'error') r._fire('error', { error: d.error, message: '' });
    else if (type === 'end') { live.delete(id); r._id = 0; r._fire('end'); }
    else r._fire(type);
  };

  /* ----- nút Back của Android: đóng lớp trên cùng. Trả về false khi đã ở màn hình ngoài cùng (app thu nhỏ). ----- */
  window.__docpdfBack = () => {
    const has = (s, c) => document.querySelector(s)?.classList.contains(c);
    if (has('#modal', 'show')) { hidePanel(null); return true; }
    if (has('#voice', 'show')) { Voice.close(); return true; }
    if (has('#chat', 'show')) { document.querySelector('#cclose')?.click(); return true; }
    if (has('#findbar', 'show')) { Find.close(); return true; }
    if (!has('#reader', 'hidden')) { document.querySelector('#backBtn').click(); return true; }
    if (document.body.classList.contains('selecting')) { Select.setOn(false); return true; }
    if (Folders.sel) { const up = Folders.byId(Folders.sel) && Folders.parentOf(Folders.byId(Folders.sel)); Folders.setSel(up ? up.id : ''); return true; }
    return false;
  };
})();
