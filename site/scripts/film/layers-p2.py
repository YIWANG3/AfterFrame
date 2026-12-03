s=open('work/matte3.py').read()
s=s.replace("mix=np.clip((X-225)/20,0,1)","mix=np.clip((X-258)/16,0,1)")
s=s.replace("F=np.where(A==1,f,np.clip(sol,guide-lim,guide+lim))","""for it in range(2):
    cmp_=np.where(A>0,np.clip(sol,guide-lim,guide+lim)*A+bg*(1-A),bg)
    over=(cmp_-f).max(2)
    lo=np.clip(guide-lim-8,0,255)
    need=((bg-f)/np.maximum(bg-lo,12)).max(2)
    band=ni.binary_dilation(a>.3,iterations=2)&(cw>.02)&(a<1)&(Y<hx[None]-1)
    a=np.where(band&(over>5),np.maximum(a,np.clip(need,0,1)),a); a=np.round(a*255)/255
    A=a[...,None]; lim=10+60*np.clip(A-.4,0,1)/.6
    guide=np.where(A>.75,F0,F0*.5+Fc*.5); sol=(f-(1-A)*bg)/np.maximum(A,1e-3)
l,_=ni.label(a>.02); a=np.where(l==l[1300,1000],a,0); A=a[...,None]
F=np.where(A==1,f,np.clip(sol,guide-lim,guide+lim))""")
s=s.replace("ring=np.clip(f,B+pl-6,B+pl+6)","ring=np.clip(f,B+pl-9,B+pl+9)")
open('work/matte4.py','w').write(s)
