from pathlib import Path
import ctypes as C
import torch
F=torch.nn.functional
D='cuda:0'
i=C.c_int
p=C.c_void_p
cp=C.c_char_p
class Kernels:
 def __init__(self):
    torch.cuda.init()
    torch.empty(1,device=D)
    capability=torch.cuda.get_device_capability()
    if capability not in ((7,5),(8,0),(8,6),(8,9),(9,0)):
        raise RuntimeError("unsupported device")
    arch="sm_%d%d"%capability
    lib=Path(torch.__file__).parent/'lib'
    self.dll=C.WinDLL(str(lib/'nvrtc64_120_0.dll'))
    self.cu=C.WinDLL('nvcuda.dll')
    prog=p()
    def ok(code):
        if code!=0:raise RuntimeError('CUDA status '+str(code))
    src=Path(__file__).with_name('ops.cu').read_bytes()
    ok(self.dll.nvrtcCreateProgram(C.byref(prog),src,b'ops.cu',0,None,None))
    opts=[('--gpu-architecture='+arch).encode('ascii'),b'--std=c++17',b'--use_fast_math']
    r=self.dll.nvrtcCompileProgram(prog,len(opts),(cp*len(opts))(*opts))
    size=C.c_size_t()
    if r:
        self.dll.nvrtcGetProgramLogSize(prog,C.byref(size));log=C.create_string_buffer(size.value)
        self.dll.nvrtcGetProgramLog(prog,log);raise RuntimeError(log.value.decode('utf-8','replace'))
    ok(self.dll.nvrtcGetCUBINSize(prog,C.byref(size)))
    binary=C.create_string_buffer(size.value)
    ok(self.dll.nvrtcGetCUBIN(prog,binary))
    ok(self.dll.nvrtcDestroyProgram(C.byref(prog)))
    self.mod=p()
    ok(self.cu.cuModuleLoadData(C.byref(self.mod),binary))
    self.functions={}
    for name in 'rms swiglu b1024 b2048 b3072 rotate att'.split():
        fn=p()
        ok(self.cu.cuModuleGetFunction(C.byref(fn),self.mod,name.encode()))
        self.functions[name]=fn
 def run(self,name,blocks,threads,*args):
    data=[i(x) if type(x)==int else p(x.data_ptr()) if x is not None else p() for x in args]
    ptrs=(p*len(args))(*(C.addressof(z) for z in data))
    status=self.cu.cuLaunchKernel(self.functions[name],blocks,1,1,threads,1,1,0,p(torch.cuda.current_stream().cuda_stream),ptrs,None)
    if status:raise RuntimeError('CUDA error %d in %s'%(status,name))
 def rms(self,x,w):
    y=torch.empty_like(x);self.run('rms',1,256,x,w,y);return y
 def gated(self,x):
    y=x.new_empty(3072);self.run('swiglu',12,256,x,y);return y
 def attention(self,x,qn,kn,tbl,pos,kv):
    k,v=kv
    q=x.new_empty(2048);z=torch.empty_like(q)
    self.run('rotate',24,128,x,qn,kn,tbl,pos,q,k,v,k.shape[1])
    self.run('att',16,256,q,k,v,pos,z,k.shape[1])
    return z
class Mat:
 def __init__(self,k,z):
    assert z.dim()==2 and z.shape[1] in (1024,2048,3072) and z.shape[0]%8==0
    self.fn='b'+str(z.shape[1]);self.k=k
    self.w=z.bfloat16().contiguous()
 def __call__(self,x):
    y=x.new_empty(self.w.size(0))
    self.k.run(self.fn,y.numel()//8,256,self.w,None,x,y)
    return y

def table(L):
    freqs=1/(1000000**(torch.arange(0,128,2,device=D,dtype=torch.float32)/128))
    a=torch.arange(L,device=D,dtype=torch.float32)[:,None]*freqs
    return torch.cat([a.cos(),a.sin()],1).contiguous()
