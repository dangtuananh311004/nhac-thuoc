"""Tạo ios/Qwen/qwen-tokens.bin: bảng chữ, luật ghép chữ và bộ lọc âm của Qwen3-ASR 1.7B. Model nặng thì app tự tải về máy.
Dùng: python lay-qwen.py <thư mục ra>"""
import hashlib, json, math, struct, sys, urllib.request
from pathlib import Path

URL = 'https://huggingface.co/craigandrews/qwen3-asr-1.7b-onnx-int4-merged/resolve/53a0e329002df640ef95e069ac1d21c877bd02d7/tokenizer.json'
SHA = 'bd2a97b55c8f7f9c328c73ee9b9178771037e9f566dfca8e238a063d41cbac92'
N = 151936

data = urllib.request.urlopen(URL, timeout=120).read()
if hashlib.sha256(data).hexdigest() != SHA: sys.exit('Sai mã băm tokenizer.json')
t = json.loads(data)
vocab, merges = t['model']['vocab'], t['model']['merges']

# cách GPT-2 viết mỗi byte thành một ký tự
keep = [*range(33, 127), *range(161, 173), *range(174, 256)]
char, k = {b: chr(b) for b in keep}, 0
for b in range(256):
    if b not in char: char[b] = chr(256 + k); k += 1
byte = {c: b for b, c in char.items()}

words = [b''] * N
for w, i in vocab.items(): words[i] = bytes(byte[c] for c in w)
for a in t['added_tokens']: words[a['id']] = b'' if a['special'] else a['content'].encode()
offsets = [0]
for w in words: offsets.append(offsets[-1] + len(w))
rules = []
for m in merges:
    a, b = m.split(' ') if isinstance(m, str) else m
    rules += [vocab[a], vocab[b], vocab[a + b]]

mel = lambda h: h * 3 / 200 if h < 1000 else 15 + math.log(h / 1000) * 27 / math.log(6.4)
hz = lambda m: m * 200 / 3 if m < 15 else 1000 * math.exp((m - 15) * math.log(6.4) / 27)
p = [hz(mel(8000) * i / 129) for i in range(130)]
bank = [max(0, min((40 * f - p[m]) / (p[m + 1] - p[m]), (p[m + 2] - 40 * f) / (p[m + 2] - p[m + 1]))) * 2 / (p[m + 2] - p[m])
        for m in range(128) for f in range(201)]

out = Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
with open(out / 'qwen-tokens.bin', 'wb') as f:
    f.write(struct.pack('<4sIII', b'QWT1', N, len(rules) // 3, offsets[-1]))
    f.write(struct.pack(f'<{N + 1}I', *offsets))
    f.write(struct.pack('<256i', *(vocab[char[b]] for b in range(256))))
    f.write(struct.pack(f'<{len(rules)}i', *rules))
    f.write(struct.pack(f'<{len(bank)}f', *bank))
    f.write(b''.join(words))
print('qwen-tokens.bin', (out / 'qwen-tokens.bin').stat().st_size)
