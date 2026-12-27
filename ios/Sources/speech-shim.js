/* Thay window.SpeechRecognition của WebKit (hay treo trên iOS 27, lỗi WebKit 321436)
   bằng bộ nhận giọng nói gốc của Apple, qua cầu nối "speech" của app. */
(() => {
  'use strict';
  const port = window.webkit && webkit.messageHandlers && webkit.messageHandlers.speech;
  if (!port) return;
  window.__docpdfApp = true;

  // Lần đầu mở bản cài: dùng bộ nghe của Apple thay vì gửi âm thanh cho máy chủ. Người dùng vẫn bật lại được.
  try {
    if (!localStorage.getItem('pdfr:nativeSpeech')) {
      localStorage.setItem('pdfr:nativeSpeech', '1');
      localStorage.setItem('pdfr:vsrv', JSON.stringify({ on: false, model: 'whisper-1' }));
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
    for (const r of live.values()) if (r._held) {
      r._held = false;
      port.postMessage({ cmd: e.type === 'pointerup' ? 'stop' : 'auto', id: r._id });
    }
  };
  addEventListener('pointerdown', down, true);
  addEventListener('pointerup', up, true);
  addEventListener('pointercancel', up, true);

  window.SpeechRecognition = window.webkitSpeechRecognition = SpeechRecognition;
})();
