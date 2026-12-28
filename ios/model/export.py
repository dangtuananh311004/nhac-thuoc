"""Gộp fbank + encoder + CTC thành một file ONNX: vào là PCM 16 kHz (thang int16), ra là mã chữ từng khung."""
import sys,math,torch,time,os
sys.path.insert(0,'/tmp/cfgh/chunkformer-main')
from chunkformer import ChunkFormerModel
from chunkformer.onnx.wrappers import EncoderFullOnnx
import torchaudio.compliance.kaldi as K
class Fbank(torch.nn.Module):
    def __init__(s,n_mels=80,N=400,H=160,nfft=512):
        super().__init__(); s.N,s.H=N,H
        win=torch.hann_window(N,periodic=False,dtype=torch.float64).pow(0.85)
        eye=torch.eye(N,dtype=torch.float64)
        dc=eye-1.0/N                                  # bỏ thành phần một chiều
        pre=eye.clone(); pre[range(1,N),range(N-1)]=-0.97; pre[0,0]=1-0.97
        n=torch.arange(N,dtype=torch.float64)[None]; k=torch.arange(nfft//2,dtype=torch.float64)[:,None]
        A=torch.cat([torch.cos(2*math.pi*k*n/nfft),-torch.sin(2*math.pi*k*n/nfft)])
        W=A*win[None]@pre@dc                          # mọi bước tuyến tính gộp thành một ma trận
        s.conv=torch.nn.Conv1d(1,nfft,N,stride=H,bias=False); s.conv.weight.data=W.float()[:,None]
        mel,_=K.get_mel_banks(n_mels,nfft,16000.0,20.0,0.0,100.0,-500.0,1.0); s.register_buffer('mel',mel.float().T)
        s.nb=nfft//2
    def forward(s,pcm):
        y=s.conv(pcm[None,None])[0]                   # [512,T]
        p=y[:s.nb]**2+y[s.nb:]**2
        return torch.log(torch.clamp(p.T@s.mel,min=1.1920928955078125e-07))
def conv_full(self,x,mask_pad=None,cache=None,chunk_size=0):
    # nghe trọn câu một lần: không chia khúc, chỉ đệm hai bên (cho ra đúng kết quả của bản gốc, và chạy được mọi độ dài)
    assert self.dynamic_conv and self.lorder>0
    x=torch.nn.functional.glu(self.pointwise_conv1(x.transpose(1,2)),dim=1)
    x=self.depthwise_conv(torch.nn.functional.pad(x,(self.lorder,self.lorder)))
    if self.use_layer_norm: x=self.activation(self.norm(x.transpose(1,2))).transpose(1,2)
    else: x=self.activation(self.norm(x))
    return self.pointwise_conv2(x).transpose(1,2),torch.zeros((0,0,0))
class Net(torch.nn.Module):
    def __init__(s,m): super().__init__(); s.fb=Fbank(); s.enc=EncoderFullOnnx(m.model.encoder).encoder; s.ctc=m.model.ctc.ctc_lo
    def forward(s,pcm):
        x=s.fb(pcm)[None]; e=s.enc
        mask=torch.ones_like(x[:,None,:,0])>0         # một câu, không có phần đệm
        if e.global_cmvn is not None: x=e.global_cmvn(x)
        x,pos,_=e.embed(x,mask,chunk_size=0,left_context_size=0,right_context_size=0)
        no=torch.ones((0,0,0),dtype=torch.bool); h=e.forward_layers(x,no,pos,no,chunk_size=0,left_context_size=0,right_context_size=0)[0]
        if e.normalize_before and e.final_norm: h=e.after_norm(h)
        return s.ctc(h)[0].argmax(-1)
if __name__=='__main__':
    src,out=sys.argv[1:3]; os.makedirs(out,exist_ok=True)
    m=ChunkFormerModel.from_pretrained(src).eval(); net=Net(m).eval()
    import soundfile as sf
    x=torch.tensor(sf.read('/tmp/cfgh/chunkformer-main/samples/audios/audio_1.wav',dtype='int16')[0]).float()
    ref=K.fbank(x[None],num_mel_bins=80,frame_length=25,frame_shift=10,dither=0.0,energy_floor=0.0,sample_frequency=16000)
    f=net.fb(x); print('fbank lệch tối đa',(f-ref).abs().max().item(),f.shape,ref.shape)
    import glob,soundfile,types
    G={}
    for p in sorted(glob.glob('/tmp/cfgh/chunkformer-main/samples/audios/*.wav')):   # kết quả của bản gốc, trước khi thay lớp conv
        w=soundfile.read(p,dtype='int16')[0].astype('float32')
        with torch.no_grad(): ff=K.fbank(torch.tensor(w)[None],num_mel_bins=80,dither=0.0,energy_floor=0.0)[None]; G[p]=m.model.ctc.ctc_lo(EncoderFullOnnx(m.model.encoder)(ff,torch.tensor([ff.shape[1]]))[0])[0].argmax(-1).numpy()
    for b in m.model.encoder.encoders: b.conv_module.forward=types.MethodType(conv_full,b.conv_module)
    with torch.no_grad(): torch.onnx.export(net,(x,),out+'/f32.onnx',input_names=['pcm'],output_names=['ids'],dynamic_axes={'pcm':{0:'n'},'ids':{0:'t'}},opset_version=17,dynamo=False)
    from onnxruntime.quantization import quantize_dynamic,QuantType
    quantize_dynamic(out+'/f32.onnx',out+'/int8.onnx',weight_type=QuantType.QInt8,op_types_to_quantize=['MatMul','Gemm'],per_channel=True)
    import onnxruntime as ort
    ss=ort.InferenceSession(out+'/f32.onnx'); s8=ort.InferenceSession(out+'/int8.onnx')
    for p,g in G.items():
        w=soundfile.read(p,dtype='int16')[0].astype('float32')
        o=ss.run(None,{'pcm':w})[0]; q=s8.run(None,{'pcm':w})[0]; print('khớp bản gốc: f32',(o==g).mean(),'int8',(q==g).mean(),len(g))
    print({k:os.path.getsize(out+'/'+k)//2**20 for k in os.listdir(out)})
    torch.save(net.state_dict(),out+'/x') if 0 else None
