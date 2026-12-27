import numpy as np,cv2,sys
from scipy.ndimage import affine_transform,gaussian_filter
cv2.setNumThreads(1)
LM=dict(mrh=(57,63,105,118,106,138),splt1=(85,60,81,112,92,137),splt2=(85,60,81,112,92,137),ds31=(55,52,99,104,108,138),avg=(57,62,87,110,87,127),chris=(54,50,57,98,57,135))
NX,NY,NZ=128,160,160;O=np.array([64,80,88.])            # reference voxel (1.5 mm)
def canon(k,rng=None):
    d=np.load(k+'.npy')
    if k in('mrh','ds31'): d=np.clip(d*1.25,0,1)
    mx,sy,sz,gy,gz,L=LM[k];ref=np.array([mx,(sy+gy)/2,(sz+gz)/2.]);a0=np.arctan2(gz-sz,gy-sy);s=L/135.
    j=rng.normal(size=6) if rng is not None else np.zeros(6);p=a0-np.deg2rad(4)+np.deg2rad(6*j[0]);r=np.deg2rad(2.5*j[1]);y=np.deg2rad(2.5*j[2]);sc=s*(1+.035*j[3:6])
    c,n=np.cos,np.sin;P=np.array([[1,0,0],[0,c(p),-n(p)],[0,n(p),c(p)]]);Ro=np.array([[c(r),0,n(r)],[0,1,0],[-n(r),0,c(r)]]);Y=np.array([[c(y),-n(y),0],[n(y),c(y),0],[0,0,1]])
    M=P@Ro@Y@np.diag(sc);return affine_transform(d,M,ref-M@O,(NX,NY,NZ),order=1)
def tissue(k):
    d=canon(k);z=d[34:94,40:120,80:125].ravel();z=z[z>.05];c=np.percentile(z,[8,50,90])
    for _ in range(20): l=np.abs(z[:,None]-c).argmin(1);c=np.array([z[l==i].mean() for i in range(3)])
    return c
def sl(V,cls,p):   # p mm
    q=p/1.5
    def at(ax):
        i=np.clip(O[ax]+q,0,V.shape[ax]-1.01);a=int(i);t=i-a;return np.take(V,a,ax)*(1-t)+np.take(V,a+1,ax)*t
    if cls==0: return at(2)[::-1,::-1].T,(NX-1-O[0],NY-1-O[1])
    if cls==1: return at(1)[::-1,::-1].T,(NX-1-O[0],NZ-1-O[2])
    return at(0)[::-1,::-1].T,(NY-1-O[1],NZ-1-O[2])
RG={0:(-72,98),1:(-100,88),2:(-74,74)}
W,H=96,128;SS=2
def noisebg(r):
    a=r.random((r.integers(6,60),r.integers(6,60))).astype(np.float32);b=cv2.resize(a,(W*SS,H*SS),interpolation=cv2.INTER_CUBIC);return np.clip((b-.5)*r.uniform(.5,2)+r.uniform(.3,.8),0,1)
def sample(r,vols,tis,none=False):
    k,V=vols[r.integers(len(vols))];cls=int(r.integers(3));lo,hi=RG[cls];p=r.uniform(lo,hi);con=int(r.integers(3))
    if k=='splt2': con=1;lut=None
    else:
        c,g,w=tis[k];u=lambda a,b:r.uniform(a,b)
        if con==0: y=[0,u(.02,.08),u(.12,.3),u(.4,.62),u(.62,.9),u(.85,1),1]
        elif con==1: y=[0,u(.02,.08),u(.8,1),u(.45,.62),u(.25,.42),u(.5,.95),u(.7,1)]
        else: y=[0,u(.02,.08),u(.08,.28),u(.6,.85),u(.42,.6),u(.6,1),u(.7,1)]
        x=[0,min(.06,c*.6),max(c,.08),g,w,min(.97,w*1.3),1];x=np.maximum.accumulate(np.array(x)+np.arange(7)*1e-4);lut=lambda a:np.interp(a,x,y).astype(np.float32)
    shade=max(0,r.uniform(-.2,.7));s=np.exp(r.uniform(np.log(.2),np.log(.62)));A=np.deg2rad(r.normal()*4);flip=cls==2 and r.random()<.3
    cx,cy=W*(.5+r.normal()*.1),H*(.51+r.normal()*.1)
    # centre the head, not the reference point
    if cls==2: cy-=r.uniform(-5,25)*s
    if cls==1: cy-=r.uniform(-5,30)*s
    B=np.array([[np.cos(A),-np.sin(A)],[np.sin(A),np.cos(A)]])*s*SS;B=B@(np.eye(2)+r.normal(size=(2,2))*.02);t0=np.array([cx,cy])*SS
    pw,ph={0:(r.uniform(165,270),r.uniform(205,290)),1:(r.uniform(165,260),r.uniform(170,260)),2:(r.uniform(205,280),r.uniform(170,260))}[cls]
    up=r.uniform(102,max(108,ph/2+15));up=min(up,ph-60);sub=np.array([0,up-ph/2])
    txt=np.zeros((H*SS,W*SS),np.uint8);img=np.zeros((H*SS,W*SS),np.float32);dp=r.uniform(4,9)*r.choice([-1,1]);tw=r.integers(1,30);base=r.uniform(0,.05)
    hw=pw/2-r.uniform(0,8);T=up-r.uniform(0,6);Bt=ph-up-r.uniform(0,25)
    for j in(-1,0,1):
        for i in(-1,0,1):
            if none and i==0 and j==0: continue
            q=p+dp*(i+j*r.integers(2,6));
            if q<lo or q>hi: 
                if i or j: continue
            a,o=sl(V,cls,q);a=lut(a) if lut else a.astype(np.float32);a=a*(1+shade*np.clip((np.hypot(*(np.mgrid[0:a.shape[0],0:a.shape[1]]-np.array([o[1],o[0]])[:,None,None]))-35)/30,-.6,1.2))+.004
            y0,y1=max(0,int(o[1]-T/1.5)),min(a.shape[0],int(o[1]+Bt/1.5));x0,x1=max(0,int(o[0]-hw/1.5)),min(a.shape[1],int(o[0]+hw/1.5));a=a[y0:y1,x0:x1];o=(o[0]-x0,o[1]-y0)
            f=-1 if flip else 1;C=B@np.diag([1.5*f,1.5]);tt=t0+B@np.array([i*pw,j*ph])-C@np.array(o)
            m=np.hstack([C,tt[:,None]]);np.maximum(img,cv2.warpAffine(a,m,(W*SS,H*SS),flags=cv2.INTER_AREA if s*SS*1.5<.7 else cv2.INTER_LINEAR),out=img)
            if tw>6:
                for (ex,ey) in((-1,-1),(1,-1),(-1,1),(1,1)):
                    if r.random()<.8:
                        for l in range(r.integers(1,5)):
                            pos=t0+B@np.array([i*pw+ex*pw*.36-14,j*ph+ey*(ph*.42)+l*7]);cv2.putText(txt,'8HXKM0E5'[:r.integers(3,8)],(int(pos[0]),int(pos[1])),0,max(.14,s*SS*r.uniform(.2,.36)),int(r.integers(100,230)),1)
    img=np.maximum(img,txt.astype(np.float32)/255);img=np.clip(img,0,1)
    # film edge, white margin, whatever lies behind
    g=np.mgrid[0:H*SS,0:W*SS].astype(np.float32);inv=np.linalg.inv(B);X=inv[0,0]*(g[1]-t0[0])+inv[0,1]*(g[0]-t0[1]);Y=inv[1,0]*(g[1]-t0[0])+inv[1,1]*(g[0]-t0[1])
    if r.random()<.6:
        bg=noisebg(r)
        for side in r.choice(4,r.integers(1,3),replace=False):
            e=[X-pw/2,-X-pw/2,Y-(ph-up),-Y-up][side]-r.uniform(0,25);wd=r.uniform(0,18);img=np.where(e>wd,bg,np.where(e>0,r.uniform(.8,1),img))
    if none and r.random()<.5: img=noisebg(r)*r.uniform(.3,1)+img*r.uniform(0,.3)
    lift=r.uniform(0,.32);img=lift+(1-lift)*img**r.uniform(.7,1.5)
    if r.random()<.7: img=img+cv2.resize(r.normal(size=(3,3)).astype(np.float32),(W*SS,H*SS),interpolation=cv2.INTER_CUBIC)*r.uniform(0,.12)
    bl=r.uniform(0,2.2);img=cv2.GaussianBlur(img.astype(np.float32),(0,0),bl+.3);img=cv2.resize(img,(W,H),interpolation=cv2.INTER_AREA);img=img*r.uniform(.4,1)+r.normal(size=(H,W))*r.uniform(0,.035)
    y=np.array([3 if none else cls,con,(abs(p) if cls==2 else p)/100,cx/W-.5,cy/H-.5,np.log(s/.35),A*5,float(flip)],np.float32)
    return (np.clip(img,0,1)*255).astype(np.uint8),y
if __name__=='__main__':
    seed,n,out=int(sys.argv[1]),int(sys.argv[2]),sys.argv[3];ks=sys.argv[4].split(',');r=np.random.default_rng(seed);tis={k:tissue(k) for k in ks if k!='splt2'}
    X=np.zeros((n,H,W),np.uint8);Y=np.zeros((n,8),np.float32)
    for i in range(n):
        if i%1500==0: vols=[(k,canon(k,r)) for k in ks]+[(k,canon(k,r)) for k in ks if k!='avg']
        X[i],Y[i]=sample(r,vols,tis,r.random()<.08)
    np.savez(out,X=X,Y=Y)
