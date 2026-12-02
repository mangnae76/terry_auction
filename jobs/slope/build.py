# 공개 지형 타일(terrarium, 키 없음) → 100m 남짓 칸 경사(%) · 내려가는 방향 → z14 타일마다 한 문서
import math, os, json, base64, urllib.request
import numpy as np
from PIL import Image
Z=14; N=16   # z14 타일 하나를 16×16 칸(인천 위도에서 칸 하나 약 121m)
S,W,Nn,E = 37.27, 126.55, 37.62, 126.90   # 인천 내륙 · 부천 · 시흥 · 안산
def tx(lng): return int((lng+180)/360*2**Z)
def ty(lat): r=math.radians(lat); return int((1-math.log(math.tan(r)+1/math.cos(r))/math.pi)/2*2**Z)
x0,x1=tx(W),tx(E); y0,y1=ty(Nn),ty(S)
X0,X1,Y0,Y1=x0-1,x1+1,y0-1,y1+1   # 둘레 한 칸 — 가장자리 칸 기울기 계산용
os.makedirs('tiles',exist_ok=True)
H=(Y1-Y0+1)*256; Wd=(X1-X0+1)*256
mos=np.zeros((H,Wd),dtype=np.float32)
for x in range(X0,X1+1):
    for y in range(Y0,Y1+1):
        f=f'tiles/{x}_{y}.png'
        if not os.path.exists(f):
            urllib.request.urlretrieve(f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{Z}/{x}/{y}.png', f)
        a=np.asarray(Image.open(f).convert('RGB')).astype(np.float32)
        el=a[:,:,0]*256+a[:,:,1]+a[:,:,2]/256-32768
        mos[(y-Y0)*256:(y-Y0+1)*256,(x-X0)*256:(x-X0+1)*256]=el
cp=256//N
cells=mos.reshape(H//cp,cp,Wd//cp,cp).mean(axis=(1,3))   # 칸 평균 높이
R,C=cells.shape
out={}
for x in range(x0,x1+1):
    for y in range(y0,y1+1):
        lat=math.degrees(math.atan(math.sinh(math.pi*(1-2*(y+0.5)/2**Z))))
        d=156543.03392*math.cos(math.radians(lat))/2**Z*cp   # 칸 한 변(m)
        s=bytearray(); asp=bytearray()
        for r in range(N):
            for c in range(N):
                gr=(y-Y0)*N+r; gc=(x-X0)*N+c
                e=cells[gr,gc]
                if e<=0.5: s.append(255); asp.append(255); continue   # 바다 · 물
                dzdx=(cells[gr,gc+1]-cells[gr,gc-1])/(2*d)
                dzdn=(cells[gr-1,gc]-cells[gr+1,gc])/(2*d)   # 북쪽으로
                sl=math.hypot(dzdx,dzdn)*100
                s.append(min(254,int(round(sl*2))))   # 0.5% 단위
                ang=math.degrees(math.atan2(-dzdn,-dzdx))   # 내려가는 쪽(동=0, 북=90)
                asp.append(int(round(((ang%360)/45)))%8)
        out[f'{x}_{y}']={'n':N,'s':base64.b64encode(bytes(s)).decode(),'a':base64.b64encode(bytes(asp)).decode()}
json.dump(out,open('slope_z14.json','w'))
print('타일', len(out), '칸', len(out)*N*N, '크기KB', round(len(json.dumps(out))/1024))
vals=[b for v in out.values() for b in base64.b64decode(v['s']) if b!=255]
import statistics
print('경사% 분포', {k: sum(1 for b in vals if lo<=b/2<hi) for k,(lo,hi) in {'<2':(0,2),'2-4':(2,5),'5-8':(5,9),'9-11':(9,12),'12-15':(12,16),'16+':(16,999)}.items()})
