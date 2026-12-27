// Trạm trung chuyển cho app Đọc PDF (Cloudflare Worker, miễn phí).
// Trang web trên GitHub không được trình duyệt cho gọi thẳng tới máy chủ người bán (lỗi CORS).
// Trạm này nhận yêu cầu từ app, chuyển nguyên tới máy chủ người bán, rồi gửi kết quả về kèm quyền CORS.
// Trạm không lưu key hay nội dung gì, và chỉ nhận yêu cầu từ trang app của bạn.

const TARGET = 'https://api.vutuanhung.vn/v1';            // địa chỉ máy chủ người bán (có /v1)
const ALLOW = 'https://dangtuananh311004.github.io';       // chỉ trang app của bạn được dùng trạm này

const CORS = {
  'Access-Control-Allow-Origin': ALLOW,
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, content-type, x-api-key, anthropic-version, anthropic-beta, anthropic-dangerous-direct-browser-access',
  'Access-Control-Max-Age': '86400',
  'Vary': 'Origin'
};

export default {
  async fetch(req) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (req.headers.get('Origin') !== ALLOW) return new Response('Không được phép', { status: 403 });
    const url = new URL(req.url);
    const path = url.pathname.replace(/^\/v1(?=\/|$)/, '');   // app có thể gọi /chat/completions hoặc /v1/chat/completions
    const headers = new Headers(req.headers);
    for (const h of ['origin', 'referer', 'host', 'cf-connecting-ip', 'x-forwarded-for']) headers.delete(h);
    const res = await fetch(TARGET + path + url.search, {
      method: req.method,
      headers,
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : req.body
    });
    const out = new Response(res.body, res);       // giữ nguyên dạng trả lời, kể cả trả lời chạy dần
    for (const [k, v] of Object.entries(CORS)) out.headers.set(k, v);
    return out;
  }
};
