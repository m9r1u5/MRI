import jax,jax.numpy as jnp,optax,numpy as np,time,pickle,sys
Ws=[(1,12,5,2),(12,24,3,2),(24,32,3,1),(32,56,3,2),(56,56,3,1),(56,80,3,2),(80,80,3,1),(80,24,1,1)]
def init(k):
    P=[]
    for a,b,f,s in Ws: k,q=jax.random.split(k);P.append(dict(w=jax.random.normal(q,(f,f,a,b))*np.sqrt(2/(f*f*a)),g=jnp.ones(b),b=jnp.zeros(b)))
    for a,b in((8*6*24,128),(128,13)): k,q=jax.random.split(k);P.append(dict(w=jax.random.normal(q,(a,b))*np.sqrt((2 if b>13 else .1)/a),b=jnp.zeros(b)))
    return P,[(jnp.zeros(b),jnp.ones(b)) for _,b,_,_ in Ws]
def net(P,S,x,train,key=None):
    N=[]
    for (a,b,f,s),p,(m,v) in zip(Ws,P,S):
        x=jax.lax.conv_general_dilated(x,p['w'],(s,s),[(f//2,f//2)]*2,dimension_numbers=('NHWC','HWIO','NHWC'))
        if train: mm,vv=x.mean((0,1,2)),x.var((0,1,2));N.append((.95*m+.05*mm,.95*v+.05*vv))
        else: mm,vv=m,v
        x=jax.nn.relu((x-mm)/jnp.sqrt(vv+1e-4)*p['g']+p['b'])
    x=x.reshape(x.shape[0],-1)
    if train: x=x*jax.random.bernoulli(key,.8,x.shape)/.8
    x=jax.nn.relu(x@P[-2]['w']+P[-2]['b']);return x@P[-1]['w']+P[-1]['b'],N
# out: 0-3 class, 4-6 contrast, 7 pos, 8 x, 9 y, 10 log scale ; 11 facing, 12 tilt
def loss(P,S,x,y,key):
    o,N=net(P,S,x,True,key);c=y[:,0].astype(int);h=(c<3).astype(jnp.float32);ce=optax.softmax_cross_entropy_with_integer_labels
    hub=lambda d:optax.huber_loss(d,delta=.1)
    l=ce(o[:,:4],c)+h*(.35*ce(o[:,4:7],y[:,1].astype(int))+hub(o[:,7]-y[:,2])*14+hub((o[:,8]-y[:,3])*2)*12+hub((o[:,9]-y[:,4])*2)*12+hub((o[:,10]-y[:,5]))*14)+(h*hub(o[:,12]-y[:,6])*5)+(c==2)*.3*optax.sigmoid_binary_cross_entropy(o[:,11],y[:,7])
    return l.mean(),N
def prep(X): x=X.astype(np.float32);m=x.mean((1,2),keepdims=True);s=x.std((1,2),keepdims=True);return ((x-m)/(s+8))[...,None]
ev=jax.jit(lambda P,S,x:net(P,S,x,False)[0])
def report(P,S,X,Y):
    o=np.concatenate([np.array(ev(P,S,prep(X[i:i+250]))) for i in range(0,len(X),250)]);c=Y[:,0].astype(int);h=c<3;g=o[:,:4].argmax(1);R=dict(cls=(g==c).mean(),con=(o[h,4:7].argmax(1)==Y[h,1]).mean(),flip=((o[c==2,11]>0)==Y[c==2,7]).mean())
    for i in range(3): R[f'mm{i}']=np.median(abs(o[c==i,7]-Y[c==i,2])*100)
    R['xy']=np.median(np.hypot((o[h,8]-Y[h,3])*96,(o[h,9]-Y[h,4])*128)/.0+0) if 0 else np.median(np.hypot((o[h,8]-Y[h,3])*96,(o[h,9]-Y[h,4])*128)/np.exp(Y[h,5])/.35);R['scale%']=np.median(abs(o[h,10]-Y[h,5]))*100;R['deg']=np.median(abs(o[h,12]-Y[h,6]))/5*57.3;return {k:round(float(v),3) for k,v in R.items()}
if __name__=='__main__':
    A=[np.load(f'tr{i}.npz') for i in(1,2)];X=np.concatenate([a['X'] for a in A]);Y=np.concatenate([a['Y'] for a in A]);T=np.load('va.npz');rng=np.random.default_rng(0)
    n=len(X);B=96;E=int(sys.argv[1]);st=n//B*E;P,S=init(jax.random.PRNGKey(0));opt=optax.adamw(optax.cosine_onecycle_schedule(st,4e-3,.2),weight_decay=2e-3);O=opt.init(P);key=jax.random.PRNGKey(1)
    @jax.jit
    def step(P,S,O,x,y,k):
        (l,N),g=jax.value_and_grad(loss,has_aux=True)(P,S,x,y,k);u,O=opt.update(g,O,P);return optax.apply_updates(P,u),N,O,l
    t=time.time()
    for e in range(E):
        ix=rng.permutation(n);L=0
        for i in range(n//B):
            j=np.sort(ix[i*B:i*B+B]);x=X[j].astype(np.float32);m=rng.random(B)<.5
            x=255*(x/255)**np.exp(rng.normal(size=(B,1,1))*.25);y=Y[j].copy();key,k=jax.random.split(key);P,S,O,l=step(P,S,O,prep(x),y,k);L+=float(l) if i%20==0 else 0
        print(e,round(time.time()-t),round(L/(n//B/20),3),report(P,S,T['X'],T['Y']),flush=True);pickle.dump(jax.tree.map(np.array,(P,S)),open('net.pkl','wb'))
