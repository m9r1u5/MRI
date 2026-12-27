import numpy as np
from sort_gen import *
from scipy.ndimage import binary_fill_holes,binary_closing,label,gaussian_filter
A=0
for k in('mrh','splt1','ds31','avg'):
    d=canon(k);m=binary_closing(d>.13,iterations=3);l,n=label(m);m=l==np.bincount(l.ravel())[1:].argmax()+1
    for z in range(m.shape[2]): m[:,:,z]=binary_fill_holes(m[:,:,z])
    m=m|m[::-1] if k=='x' else m; A=A+m.astype(np.float32)
A=A/4;A=(A+np.roll(A[::-1],1,0))/2          # same both sides
t=A.reshape(64,2,80,2,80,2).mean((1,3,5));np.save('mask.npy',(t*255).round().astype(np.uint8));print(t.shape)
