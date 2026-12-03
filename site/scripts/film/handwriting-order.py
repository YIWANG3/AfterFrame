from assets1 import *
import cv2,json
S=[ # (char, polyline)
(1,"118,43 138,58 142,75 140,110 138,150 136,190 135,232"),
(1,"132,212 118,200 100,180 85,163 72,159 62,170 55,190 48,215 38,240 36,254 60,248 100,232 135,217 165,209 188,204 190,190 193,165 201,147 212,145 228,160 224,190 214,225 200,252 185,276"),
(2,"312,63 309,85 311,110 318,132 329,146 325,120 325,96"),
(2,"340,70 360,64 385,53 402,51 417,62 411,85 402,105 390,128 384,137"),
(2,"330,113 350,104 370,97 383,95 370,112 355,128 338,148 337,156 360,146 386,134"),
(2,"355,77 364,90 364,130 363,160 363,190 358,215"),
(2,"329,198 334,188 360,175 381,169 372,188 363,203 358,215"),
(2,"329,200 345,202 356,208 347,220 336,235 333,250 352,238 372,220 388,196 400,177"),
(2,"439,55 452,61 470,56 482,52 489,57 475,75 458,93 445,103 460,102 478,104 465,112 440,128 420,146 404,160 403,172 430,157 460,143 490,130 515,124 526,130 518,146 500,158 470,172"),
(2,"452,150 463,160 464,200 465,250 462,275 450,298 430,315 400,336 370,358 340,381 330,388"),
(3,"583,114 578,140 577,170 579,200 584,210"),
(3,"588,156 594,135 605,112 622,97 632,102 631,140 631,180 631,215 628,232 616,221 606,206"),
(3,"589,159 600,155 615,153 607,175 599,190 592,202"),
(3,"567,227 578,231 595,218 608,195 622,172 634,148 645,120 660,90 674,64"),
(3,"687,31 696,25 700,38 692,62 680,80 677,90 695,78 715,67 732,68 722,85 705,103 685,121 668,134"),
(3,"659,131 661,155 667,175 676,186"),
(3,"668,158 680,145 705,127 735,116 750,122 742,138 728,152 712,158"),
(3,"699,134 712,146 724,153"),
(3,"660,190 668,192 690,182 715,170 736,161"),
(3,"700,138 703,155 697,175 680,205 660,235 640,258 622,275 618,262"),
(3,"706,192 716,198 708,220 706,240 715,258 740,263 775,254 803,239 812,222 806,195 800,165 792,138"),
(4,"874,83 886,95 888,130 883,170 875,205 860,232 850,240 846,235 842,205 847,180 858,150 880,122"),
(4,"897,103 920,85 950,68 980,50 1006,37 1020,47 1008,75 996,115 991,160 996,195 1010,225 1040,252 1075,268 1108,272 1103,250 1085,220 1058,198 1018,166"),
(4,"931,114 946,111 956,120 945,145 930,170 912,190 897,200 895,185 895,170"),
(4,"900,148 915,146 935,155 955,167 960,176 945,195 936,215 938,235 962,234 966,242 955,262 930,282 905,307 885,320"),
]
A=np.asarray(Image.open(O+'assets/hw-windFlow.webp').getchannel('A'));h,w=A.shape
dt=cv2.distanceTransform((A>90).astype(np.uint8),cv2.DIST_L2,5)
t=0;pts=[];last=None;char=None;marks={}
for si,(c,s) in enumerate(S):
    P=np.array([[float(v) for v in p.split(',')] for p in s.split()])
    # Catmull-Rom smoothing
    Q=[];n=len(P)
    for i in range(n-1):
        p0,p1,p2,p3=P[max(i-1,0)],P[i],P[i+1],P[min(i+2,n-1)]
        for u in np.linspace(0,1,14,endpoint=False): Q.append(.5*((2*p1)+(-p0+p2)*u+(2*p0-5*p1+4*p2-p3)*u*u+(-p0+3*p1-3*p2+p3)*u**3))
    Q.append(P[-1]);Q=np.array(Q)
    seg=np.r_[0,np.cumsum(np.hypot(*np.diff(Q,axis=0).T))]
    m=int(seg[-1]);d=np.arange(0,m+1);X=np.interp(d,seg,Q[:,0]);Y=np.interp(d,seg,Q[:,1])
    if last is not None: t+= 70 if c!=char else 26
    marks.setdefault(c,[t,0]);
    r=dt[np.clip(Y.round().astype(int),0,h-1),np.clip(X.round().astype(int),0,w-1)]
    cap=np.median(r)*1.6+3
    r=np.minimum(r,cap)+3.5
    for k in range(len(d)): pts.append((X[k],Y[k],r[k],t+d[k],si))
    t+=m;marks[c][1]=t;last=P[-1];char=c
T=t;pts=np.array(pts);print('len',T,len(pts))
ys,xs=np.where(A>0);ordv=np.zeros(len(xs))
for i in range(0,len(xs),4000):
    dx=xs[i:i+4000,None]-pts[None,:,0];dy=ys[i:i+4000,None]-pts[None,:,1];D=np.hypot(dx,dy)
    near=D.argmin(1);o=pts[near,3].copy()
    inside=D<=pts[None,:,2]
    # earliest stroke that owns the pixel; inside it, the nearest sample of that stroke
    first=np.where(inside.any(1),inside.argmax(1),-1)
    sid=pts[:,4]
    for j in np.where(first>=0)[0]:
        s=sid[first[j]];idx=np.where(sid==s)[0];cand=idx[inside[j,idx]]
        # first contiguous run of samples covering the pixel
        br=np.where(np.diff(cand)>40)[0];run=cand[:br[0]+1] if len(br) else cand
        o[j]=pts[run[D[j,run].argmin()],3]
    ordv[i:i+4000]=o
M=np.zeros((h,w));M[ys,xs]=ordv/T
v=np.clip((M*65535).round(),0,65535).astype(int)
rgb=np.dstack([A,(v>>8),(v&255)]).astype(np.uint8);rgb[A==0]=0
Image.fromarray(rgb).save(O+'assets/hw-windFlow-order.webp',lossless=True,quality=100,method=6,exact=True)
print(os.path.getsize(O+'assets/hw-windFlow-order.webp'))
marks={k:[round(a/T,4),round(b/T,4)] for k,(a,b) in marks.items()}
json.dump({'chars':marks,'strokes':[[c,s] for c,s in S],'lengthPx':T},open(O+'work/order.json','w'));print(marks)
np.save(O+'work/order.npy',M)
base=srgb(R+'sample-photos/sample-06.jpg').resize((1000,750))
sh=Image.new('RGB',(1640,1240))
for k,p in enumerate([.08,.18,.3,.4,.5,.6,.72,.8,.88,.95,1,1.02]):
    a=(A*np.clip((p-M)/.006+.0,0,1)).astype(np.uint8) if p<1.01 else A
    b=Image.new('RGB',(w,h),(60,70,110));b.paste((255,255,255),(0,0),Image.fromarray(a));b.thumbnail((540,300))
    sh.paste(b,((k%3)*546,(k//3)*300))
sh.save(O+'work/order.png')
