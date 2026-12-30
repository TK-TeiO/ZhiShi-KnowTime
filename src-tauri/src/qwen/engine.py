"""Single prompt inference for the official CustomVoice 0.6B, using local weights only."""
from pathlib import Path
import json,sys
from gpu import D,torch,F,table,Kernels,Mat
from safetensors import safe_open
MODEL=Path(sys.argv[2])
END=2150
L=512
RATE=24000
SAMPLES=1920
class Stack:
    def __init__(self,k,fetch,path,count,full):
        self.k=k
        self.layers=[]
        length=L if full else 16
        self.angles=table(length)
        self.pos=torch.zeros(1,dtype=torch.int32,device=D)
        self.norm=fetch(path+'norm').float()
        for j in range(count):
            base=path+'layers.'+str(j)+'.'
            def wt(n):return fetch(base+n)
            def lin(*keys):return Mat(k,torch.cat([wt(n) for n in keys]))
            att='self_attn.'
            self.layers.append((wt('input_layernorm').float(),
                lin(att+'q_proj',att+'k_proj',att+'v_proj'),wt(att+'q_norm').float(),wt(att+'k_norm').float(),
                torch.empty((2,8,length,128),device=D),lin(att+'o_proj'),
                wt('post_attention_layernorm').float(),lin('mlp.gate_proj','mlp.up_proj'),lin('mlp.down_proj')))
    def __call__(self,x):
        k=self.k
        for inp,proj,qn,kn,kv,out,mid,ff,back in self.layers:
            qkv=proj(k.rms(x,inp))
            y=k.attention(qkv,qn,kn,self.angles,self.pos,kv)
            h=x+out(y)
            x=h+back(k.gated(ff(k.rms(h,mid))))
        self.pos.add_(1)
        return k.rms(x,self.norm)

class Engine:
    def __init__(self,k):
        self.k=k
        self.cfg=json.loads((MODEL/'config.json').read_text(encoding='utf8'))
        self.speakers=self.cfg['talker_config']['spk_id']
        with safe_open(str(MODEL/'model.safetensors'),framework='pt',device='cpu') as weights:
            def fetch(name,suffix='.weight'):
                return weights.get_tensor('talker.'+name+suffix).to(D)
            self.project=[(fetch('text_projection.linear_fc'+n).float(),fetch('text_projection.linear_fc'+n,'.bias').float()) for n in ('1','2')]
            self.ce=fetch('model.codec_embedding').float()
            self.emb=[fetch('code_predictor.model.codec_embedding.'+str(j)).float() for j in range(15)]
            self.head=Mat(k,fetch('codec_head'))
            self.heads=[Mat(k,fetch('code_predictor.lm_head.'+str(j))) for j in range(15)]
            self.talker=Stack(k,fetch,'model.',28,True)
            self.sub=Stack(k,fetch,'code_predictor.model.',5,False)
        self.x=torch.zeros(1024,device=D)
        self.last=torch.zeros_like(self.x);self.pad=torch.zeros_like(self.x)
        self.used=torch.zeros(3072,dtype=torch.bool,device=D)
        self.out=torch.zeros(16,dtype=torch.long,device=D)
        self.step=torch.zeros(1,dtype=torch.int32,device=D)
        self.talker_graph=None;self.predict_graph=None
        torch.cuda.synchronize()
    def prefill(self,tokenizer,s,voice,lang='Auto'):
        c=self.cfg;cfg=c['talker_config'];voice=voice.lower()
        ids=tokenizer.encode('<|im_start|>assistant\n'+s+'<|im_end|>\n<|im_start|>assistant\n',add_special_tokens=False)
        assert ids[:2]==[151644,77091] and ids[-5]==151645,ids
        if not 8<len(ids)<160:raise ValueError('Use a short nonempty phrase.')
        specials=[c['tts_bos_token_id'],c['tts_eos_token_id'],c['tts_pad_token_id']]
        with safe_open(str(MODEL/'model.safetensors'),framework='pt') as f:
            rows=f.get_tensor('talker.model.text_embedding.weight')
            x=rows[torch.tensor(ids[:-5]+specials,dtype=torch.long)].to(device=D,dtype=torch.float32)
        x=F.linear(F.silu(F.linear(x,*self.project[0])),*self.project[1])
        bos,eos,pad=x[-3:]
        self.pad.copy_(pad)
        language=lang.lower()
        if self.speakers.get(voice) is None:raise ValueError('Unsupported voice')
        dialect=cfg['spk_is_dialect'][voice]
        if dialect and language in ('chinese','auto'):language=dialect
        spec=[2155,2156,2157] if language=='auto' else [2154,2156,cfg['codec_language_id'][language],2157]
        seq=spec+[self.speakers[voice],2148]
        first=torch.cat([pad.expand(len(seq)-1,-1),bos[None]],dim=0)+self.ce[seq]
        words=torch.cat([x[3:-3],eos[None]],dim=0)+self.ce[2148]
        first=torch.cat([x[:3],first,words,(pad+self.ce[2149])[None]],0)
        return first
    def advance(self):
        self.last.copy_(self.talker(self.x))
    def sample(self,l):
        scores=l/0.9
        threshold=scores.topk(50).values[-1]
        probs=scores.masked_fill(scores<threshold,-float('inf')).softmax(-1)
        noise=torch.empty_like(probs).exponential_()
        return (probs/noise).argmax().view(1)
    def predict(self):
        logits=self.head(self.last)
        logits=torch.where(self.used,torch.where(logits<0,logits*1.05,logits/1.05),logits)
        end=logits[END:END+1].clone()
        logits[2048:].fill_(-float('inf'))
        logits[END:END+1].copy_(end.masked_fill(self.step<2,-float('inf')))
        idx=self.sample(logits)
        self.out[:1].copy_(idx);self.used.scatter_(0,idx,True);self.step.add_(1)
        self.sub.pos.zero_()
        self.sub(self.last)
        x=self.ce.index_select(0,idx).view(-1)
        total=x.clone()
        for j in range(15):
            h=self.sub(x)
            idx=self.sample(self.heads[j](h))
            self.out[j+1:j+2].copy_(idx)
            x=self.emb[j].index_select(0,idx).view(-1)
            total.add_(x)
        self.x.copy_(total+self.pad)
    def build(self):
        stream=torch.cuda.Stream()
        stream.wait_stream(torch.cuda.current_stream())
        with torch.cuda.stream(stream):
            for _ in range(2):
                self.advance()
                self.predict()
            self.talker_graph=torch.cuda.CUDAGraph()
            self.predict_graph=torch.cuda.CUDAGraph()
            with torch.cuda.graph(self.talker_graph,stream=stream):self.advance()
            with torch.cuda.graph(self.predict_graph,stream=stream):self.predict()
        torch.cuda.current_stream().wait_stream(stream)
        torch.cuda.synchronize()
    def generate(self,prompt,seed=36,limit=210):
        assert prompt.shape[0]+limit<L and prompt.shape[1]==1024
        torch.cuda.manual_seed(seed)
        self.step.zero_();self.used.zero_();self.talker.pos.zero_()
        for row in prompt.unbind(0):
            self.x.copy_(row)
            self.talker_graph.replay()
        for j in range(limit):
            self.predict_graph.replay()
            ix=int(self.out[0].item())
            if ix==END:return
            if ix>=2048:raise ValueError('invalid code')
            yield self.out.clone()
            self.talker_graph.replay()
        raise RuntimeError('No end of speech within limit')
    def close(self):
        for g in (self.talker_graph,self.predict_graph):
            if g:g.reset()

def get_text():
    from transformers import Qwen2Tokenizer
    return Qwen2Tokenizer.from_pretrained(str(MODEL),local_files_only=True)
def get_decoder():
    from tokenizer_12hz.modeling_qwen3_tts_tokenizer_v2 import Qwen3TTSTokenizerV2Model
    model=Qwen3TTSTokenizerV2Model.from_pretrained(str(MODEL/'speech_tokenizer'),local_files_only=True,attn_implementation='sdpa',dtype=torch.float32,device_map='cuda:0')
    return model.decoder.eval()
