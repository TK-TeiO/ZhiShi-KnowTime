// Single-request Qwen3-TTS 0.6B inference. Keep hidden states, reductions and cache in FP32.
__device__ __forceinline__ float reduce(float s){
 #pragma unroll
 for(int d=16;d>0;d/=2)s+=__shfl_xor_sync(0xffffffff,s,d);
 return s;
}
__device__ __forceinline__ float bs(float x,float* stage){
 int i=threadIdx.x;
 float z=reduce(x);
 if((i&31)==0)stage[i/32]=z;
 __syncthreads();
 if(i<32) { z=reduce((i*32<blockDim.x)?stage[i]:0.0f);if(!i)stage[0]=z; }
 __syncthreads();
 return stage[0];
}
extern "C" __global__ void rms(const float* __restrict__ a,const float* __restrict__ w,float *out) {
 int i=threadIdx.x; __shared__ float tmp[32]; float sum=0.0f;
 #pragma unroll
 for(int j=i;j<1024;j+=256)sum+=a[j]*a[j];
 float s=rsqrtf(bs(sum,tmp)*(1.f/1024.f)+1e-6f);
 #pragma unroll
 for(int j=i;j<1024;j+=256)out[j]=a[j]*s*w[j];
}
extern "C" __global__ void swiglu(const float* __restrict__ inp,float* __restrict__ out) {
 int i=blockIdx.x*blockDim.x+threadIdx.x;float x=inp[i];
 out[i]=x/(1.f+expf(-x))*inp[i+3072];
}
// The source weights are BF16: widening them to float requires only a bit shift.
template<int N>
__device__ __forceinline__ void mul(const void* __restrict__ w,const float* __restrict__ scale,const float* __restrict__ x,float* __restrict__ y){
 int tid=threadIdx.x, lane=tid&31, row=blockIdx.x*8+(tid>>5);
 float s=0.f,t=0.f;
 #pragma unroll 4
 for(int base=lane*8;base<N;base+=256) {
  float4 a=*(const float4*)(x+base),b=*(const float4*)(x+base+4);
  {
   uint4 p=*(const uint4*)((const unsigned short*)w+row*N+base);
   s+=a.x*__uint_as_float(p.x<<16);t+=a.y*__uint_as_float(p.x&0xffff0000u);
   s+=a.z*__uint_as_float(p.y<<16);t+=a.w*__uint_as_float(p.y&0xffff0000u);
   s+=b.x*__uint_as_float(p.z<<16);t+=b.y*__uint_as_float(p.z&0xffff0000u);
   s+=b.z*__uint_as_float(p.w<<16);t+=b.w*__uint_as_float(p.w&0xffff0000u);
  }
 }
 float v=reduce(s+t);if(lane==0)y[row]=v;
}
#define MV(NAME,N) extern "C" __global__ void NAME(const void *w,const float *scale,const float *x,float *y){mul<N>(w,scale,x,y);}
MV(b1024,1024)
MV(b2048,2048)
MV(b3072,3072)
extern "C" __global__ void rotate(const float* __restrict__ inp,const float* __restrict__ qn,const float* __restrict__ kn,
    const float* __restrict__ table,const int* __restrict__ pos,float* query,float* keys,float* values,int stride) {
 int h=blockIdx.x,i=threadIdx.x,p=*pos;__shared__ float sh[32];
 float a=inp[h*128+i];float r=rsqrtf(bs(a*a,sh)/128.f+1e-6f);
 const float *wt=h<16?qn:kn;
 float ca=table[p*128+(i&63)],sa=table[p*128+64+(i&63)];
 float b=inp[h*128+(i^64)]*r*wt[i^64];
 float y=a*r*wt[i]*ca+((i<64)?-b:b)*sa;
 if(h<16)query[h*128+i]=y;
 else {
   int index=((h-16)*stride+p)*128+i;
   keys[index]=y;
   values[index]=inp[3072+(h-16)*128+i];
 }
}
extern "C" __global__ void att(const float* __restrict__ query,const float* __restrict__ keys,
    const float* __restrict__ values,const int* pos,float* out,int stride) {
 int h=blockIdx.x,i=threadIdx.x,w=i/32,l=i&31,n=*pos+1;
 __shared__ float logits[512],m[32];
 int offset=(h/2)*stride*128;
 float4 q=*(const float4*)(query+h*128+l*4);
 for(int j=w;j<n;j+=8) {
   float4 k=*(const float4*)(keys+offset+j*128+l*4);
   float s=reduce(q.x*k.x+q.y*k.y+q.z*k.z+q.w*k.w);
   if(!l)logits[j]=s*0.0883883476483f;
 }
 __syncthreads();
 float top=-3.4e38f;
 for(int j=i;j<n;j+=256)top=fmaxf(top,logits[j]);
 #pragma unroll
 for(int d=16;d>0;d/=2)top=fmaxf(top,__shfl_xor_sync(0xffffffff,top,d));
 if(!l)m[w]=top;
 __syncthreads();
 float mx=m[0];
 #pragma unroll
 for(int j=1;j<8;++j)mx=fmaxf(mx,m[j]);
 __syncthreads();
 float sum=0.f;
 for(int j=i;j<n;j+=256){float s=expf(logits[j]-mx);logits[j]=s;sum+=s;}
 float inv=1.f/bs(sum,m);
 __syncthreads();
 float res=0.0f;
 if(i<128){
    for(int j=0;j<n;j++)res+=logits[j]*values[offset+j*128+i];
    out[h*128+i]=res*inv;
 }
}
