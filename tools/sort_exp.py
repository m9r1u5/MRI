import pickle,json,struct,numpy as np
P,S=pickle.load(open('net.pkl','rb'));from sort_train import Ws
L=[];B=b''
def q(w):   # rows = outputs
    global B
    s=np.abs(w).max(1)/127;B+=np.clip(np.round(w/s[:,None]),-127,127).astype(np.int8).tobytes();return [float('%.5g'%v) for v in s]
for (a,b,f,st),p,(m,v) in zip(Ws,P,S):
    k=p['g']/np.sqrt(v+1e-4);w=(p['w']*k).transpose(3,0,1,2).reshape(b,-1);L.append(dict(conv=[a,b,f,st],n=w.size,scale=q(w),bias=[float('%.5g'%x) for x in p['b']-m*k]))
for i,p in enumerate(P[-2:]): w=p['w'].T;L.append(dict(dense=[w.shape[1],w.shape[0],i==0],n=w.size,scale=q(w),bias=[float('%.5g'%x) for x in p['b']]))
u=np.load('mask.npy');h=json.dumps(dict(layers=L,mask=u.size)).encode();open('sort.bin','wb').write(struct.pack('<I',len(h))+h+B+u.astype(np.uint8).tobytes());print('bytes',len(h)+len(B)+u.size)
