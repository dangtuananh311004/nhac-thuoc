// Bộ nghe trên thiết bị. Chỉ tải mô hình, dữ liệu micro ở lại trong worker.
const runtime = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/';
const revision = '27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c';
let engine;

async function load() {
  const { pipeline, env } = await import(runtime + 'transformers.min.js');
  env.allowLocalModels = false;
  env.useBrowserCache = typeof caches !== 'undefined';
  env.backends.onnx.wasm.numThreads = 1;
  env.backends.onnx.wasm.wasmPaths = runtime;
  return pipeline('automatic-speech-recognition', 'onnx-community/whisper-base', {
    revision, device: 'wasm', dtype: 'q8',
    progress_callback: item => {
      if (item.status === 'progress' && item.total) {
        self.postMessage({ progress: { file: item.file, loaded: item.loaded, total: item.total } });
      }
    }
  });
}

// Transformers.js mặc định chọn tiếng Anh nếu bỏ trống language.
// Để Whisper chọn vi/en bằng chính âm thanh, sau đó giữ chế độ chép lời.
function bilingualPrefix(config, offset) {
  const vi = config.lang_to_id['<|vi|>'], en = config.lang_to_id['<|en|>'];
  return (ids, scores) => {
    const step = ids[0].length - offset;
    if (step > 3) return scores;
    const logits = scores.data;
    const token = step === 1 ? (logits[vi] > logits[en] ? vi : en)
      : step === 2 ? config.task_to_id.transcribe : config.no_timestamps_token_id;
    logits.fill(-Infinity);
    logits[token] = 0;
    return scores;
  };
}

async function transcribe(asr, pcm) {
  const config = asr.model.generation_config;
  const context = asr.tokenizer.encode(' Các thuật ngữ tiếng Anh và tiếng Việt trong tài liệu PDF, bản vẽ, pump list, valve, P&ID, drawing, zoom, page.', { add_special_tokens: false });
  const prefix = [asr.tokenizer.model.convert_tokens_to_ids(['<|startofprev|>'])[0], ...context];
  const result = await asr(pcm, {
    decoder_input_ids: [...prefix, config.decoder_start_token_id],
    logits_processor: [bilingualPrefix(config, prefix.length)],
    chunk_length_s: 25, stride_length_s: 3,
    max_new_tokens: 240, no_repeat_ngram_size: 5
  });
  // Pipeline trả lại cả phần gợi ý. Chỉ giữ phần được chép từ âm thanh.
  const hint = asr.tokenizer.decode(context).trim();
  return result.text.split(hint).join(' ').replace(/\s+/g, ' ').trim();
}

let queue = Promise.resolve();
self.onmessage = ({ data }) => {
  const { id, pcm } = data;
  queue = queue.then(async () => {
    try {
      engine ||= load();
      const asr = await engine;
      if (!pcm) self.postMessage({ id, ready: true });
      else self.postMessage({ id, text: await transcribe(asr, pcm) });
    } catch (error) {
      engine = null;
      self.postMessage({ id, error: String(error.message || error) });
    }
  });
};
