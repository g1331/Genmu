// One folded pair of travelling waves. Units: millimetres, 48 kHz.
constexpr int N=1024;
float rail[N],initial[N],out[128],shape[129];
int size,head;
float pressure,preload,detension,base,last,loss,smooth,dc,lp,attack,body,contact,release,early,relax;
struct Allpass {
 float a,prev,z;
 float tick(float x){
  z=prev+a*(x-z);prev=x;return z;
 }
};
Allpass fractional,dispersion;
struct Mode {float a,b,s,c,g,x,y;};
Mode modes[32];
extern "C" {
__attribute__((export_name("output"))) float* output(){return out;}
__attribute__((export_name("initial"))) float* excitation(){return initial;}
__attribute__((export_name("snapshot"))) float* snapshot(){
 for(int i=0;i<=128;i++){
  int j=(size*i+128)/256;
  shape[i]=rail[(head+j)%size]-rail[(head+size-j)%size];
 }
 shape[128]=0;
 return shape;
}
__attribute__((export_name("mode"))) void mode(int i,float a,float b,float s,float c,float g){
 if(i>=0&&i<32)modes[i]={a,b,s,c,g,0,0};
}
__attribute__((export_name("reset"))) void reset(){
 pressure=1;preload=0;head=0;size=128;base=detension=0;dc=lp=attack=last=contact=early=0;
 loss=.98f;smooth=.1f;body=0;
 fractional={};dispersion={};
 for(auto &v:rail)v=0;
 for(auto &m:modes)m={0,0,0,1,0,0,0};
}
__attribute__((export_name("pluck"))) void pluck(int next,float f,float d,float g,float damping,float box,float speed,float fast,float load,int smoothReturn){
 if(next<16||next+32>N)return;
 // Preserve the portion of the outgoing wave still inside both filters.
 bool same=next==size;
 float retained=same?.43f:.055f;
 auto oldD=dispersion,oldF=fractional;
 float prevLast=last;
 // At re-pluck, the last sample written to the rail includes contact
 // pressure. The filter state is upstream of that loss. Release the old
 // component over one round trip so the first new reflection joins it.
 float carry=smoothReturn?pressure:1.f;
 for(int i=0;i<next;i++)
 {
  // When changing the stop, taper the remapped wave to zero at both ends.
  float u=float(i)/next;
  float blend=carry+(1.f-carry)*u*u*(3.f-2.f*u);
  initial[i]+=rail[(head+i*size/next)%size]*retained*(same?blend:4*u*(1-u));
 }
 size=next;head=0;
 for(int i=0;i<size;i++)rail[i]=initial[i];
 last=initial[size+31];loss=g;smooth=damping;body=box;attack=contact=0;
 base=f;detension=.067f*speed*450;fractional={f,last,last};dispersion={d,last,last};
 // Precondition the two filter states with the analytic pre-roll, including the delay inside the allpass.
 for(int i=0;i<32;i++)fractional.tick(dispersion.tick(initial[size+i]));
 if(same){
  retained*=carry;
  last+=retained*prevLast;
  dispersion.z+=retained*oldD.z;dispersion.prev+=retained*oldD.prev;
  fractional.z+=retained*oldF.z;fractional.prev+=retained*oldF.prev;
 }
 // Release of bridge preload. Low modes respond most strongly to the
 // displacement, which has already accumulated before the free vibration.
 for(auto &m:modes)if(m.s>0){
  float z=1-m.a;
  float drive=load*m.s/(z*z+m.b*m.b);
  m.x+=drive*z;
  m.y+=drive*m.b;
 }
 pressure=1;preload=0;release=speed;early=fast;relax=.99978f;
}
__attribute__((export_name("block"))) void block(int n,float touch){
 for(int i=0;i<n&&i<128;i++){
  int h=head,j=(h+1)%size;
  float v=rail[h],r=rail[j];
  // A small excess of tension relaxes over the first ~20 ms.
  fractional.a=base+detension*(1+base)*(1+base)*.5f;
  if(fractional.a>.998f)fractional.a=.998f;
  detension*=.9989f;
  float low=v+smooth*(last+r-2*v);
  pressure+=.019f*(touch-pressure);
  float wave=fractional.tick(dispersion.tick(low))*loss*pressure*(1-early);
  // Lossy quadrature resonators. Pairwise orthogonal scattering conserves
  // wave^2 + x^2 at each bridge port. The next reflection carries the return.
  float sound=0;
  for(auto &m:modes){
   float x=m.a*m.x-m.b*m.y;
   m.y=m.b*m.x+m.a*m.y;
   float struck=m.c*x+m.s*wave;
   wave=m.c*wave-m.s*x;
   sound+=m.g*(struck-m.x);
   m.x=struck;
  }
  rail[h]=wave;
  early*=relax;
  last=v;head=j;
  float force=(r-v)*size*.5f;
  dc+=.012f*(force-dc);
  lp+=.69f*(force-dc-lp);
  attack+=release*(1-attack);
  contact+=.016f*(attack-contact);
  preload+=.045f*(1-preload);
  out[i]=.04f*(contact*lp+body*preload*sound*size*.5f);
 }
}
}
