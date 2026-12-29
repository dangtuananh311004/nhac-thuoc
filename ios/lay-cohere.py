"""Tải Cohere Transcribe 2.0 Nano bản ONNX nén 4 bit, kiểm tra mã băm, giải nén, tạo bảng chữ. Dùng: python lay-cohere.py <thư mục ra>"""
import gzip, hashlib, json, sys, urllib.request
from pathlib import Path

REPO = 'https://huggingface.co/whisperian/cohere-transcribe-2.0-nano-onnx/resolve/0f160e8363f4febc59b4d8524a12239995f25b5f/'
CONFIG = '116dbc63cec3d0e1b0400ae0cc97e834b6e8367229179e69c83798c566786a4f'
out = Path(sys.argv[1])


def get(name, sha=None):
    for i in range(4):
        try:
            data = urllib.request.urlopen(REPO + name, timeout=120).read()
            break
        except OSError:
            if i == 3: raise
    if sha and hashlib.sha256(data).hexdigest() != sha: sys.exit('Sai mã băm: ' + name)
    return data


config = json.loads(get('config.json', CONFIG))['onnx_bundle']
for name, e in config['files'].items():      # mã băm từng file nằm trong config.json đã kiểm tra ở trên
    if name.startswith('/') or '..' in name: sys.exit('Tên file lạ: ' + name)
    data = get(e['asset'], e['asset_sha256'])
    if e['encoding'] == 'byte-shuffle-gzip-v1':
        packed, data, step = gzip.decompress(data), bytearray(), config['storage_block_bytes']
        for i in range(0, len(packed), step):
            block = packed[i:i + step]
            n = len(block) // 4
            plain = bytearray(len(block))
            for k in range(4): plain[k:4 * n:4] = block[k * n:(k + 1) * n]
            plain[4 * n:] = block[4 * n:]
            data += plain
    if hashlib.sha256(data).hexdigest() != e['sha256']: sys.exit('Giải nén sai: ' + name)
    if name == 'tokenizer.json':             # app chỉ cần chữ của từng mã; mã đặc biệt để trống
        t = json.loads(data.decode())
        words = [''] * (max([*t['model']['vocab'].values(), *(a['id'] for a in t['added_tokens'])]) + 1)
        for w, i in t['model']['vocab'].items(): words[i] = w
        for a in t['added_tokens']: words[a['id']] = '' if a['special'] else a['content']
        if any('\n' in w for w in words): sys.exit('Bảng chữ có dấu xuống dòng')
        name, data = 'vocab.txt', ('\n'.join(words) + '\n').encode()
    (out / name).parent.mkdir(parents=True, exist_ok=True)
    (out / name).write_bytes(data)
    print(name, len(data))
for name in ('LICENSE', 'NOTICE.md'): (out / name).write_bytes(get(name))
