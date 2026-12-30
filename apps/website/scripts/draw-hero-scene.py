"""Draws the pixel-art scene behind the website's first section, for night and for day.

    python3 scripts/draw-hero-scene.py     (needs Pillow; writes public/hero/)

The sky, the hills, the moon and the trees are separate pictures so the moon can
set behind the hills and the trees can sway. It prints where each tree stands;
those numbers live in components/landing/HeroScene.tsx.
"""
import json, math, random
from pathlib import Path
from PIL import Image
W,H=640,300
B=[[0,8,2,10],[12,4,14,6],[3,11,1,9],[15,7,13,5]]
OUT=Path(__file__).resolve().parent.parent/'public/hero'
hx=lambda s:tuple(int(s[i:i+2],16) for i in (1,3,5))
TREES=[(8,58),(30,44),(52,66),(80,40),(104,50),(131,34),(504,38),(530,52),(554,42),(578,68),(602,48),(628,60)]
CELL_W,CELL_H=44,76
# How far the tip leans in each frame of one sway.
SWAY=[0,1,2,3,3,2,0,-1,-2,-2,-1,0,1,1,0]
def save(im,name):
    """Exact colours in a small palette file; None pixels stay see-through."""
    im=im.convert('RGBA'); px=im.load(); data=[px[x,y] for y in range(im.height) for x in range(im.width)]
    colours=sorted({p[:3] for p in data if p[3]}); index={c:i+1 for i,c in enumerate(colours)}
    assert len(colours)<256
    out=Image.new('P',im.size); out.putpalette([0,0,0]+[v for c in colours for v in c])
    out.putdata([index[p[:3]] if p[3] else 0 for p in data])
    clear=any(not p[3] for p in data)
    out.save(OUT/name,optimize=True,**({'transparency':0} if clear else {}))
def scene(night):
    kind='night' if night else 'day'

    rnd=random.Random(7)
    im=Image.new('RGB',(W,H)); px=im.load()
    sky=[hx(c) for c in (['#090b10','#0b1020','#101a36','#182a55','#24407a','#3a5f9f','#6f86b0'] if night else ['#f6f5f1','#e6eef6','#cfe2f5','#b5d3f3','#a4c8ef','#bcd6ee','#f3dfc4'])]
    hor=215
    for y in range(H):
        t=min(1,max(0,(y-14)/(hor-14)))*(len(sky)-1)
        i=min(len(sky)-2,int(t)); f=t-i
        for x in range(W):
            px[x,y]=sky[i+1] if f>(B[y%4][x%4]+.5)/16 else sky[i]
    if night:
        for _ in range(210):
            x,y=rnd.randrange(W),rnd.randrange(8,150)
            if 205<x<435 and y<150: continue   # the headline goes here
            px[x,y]=hx(rnd.choice(['#8ab4f8','#d1d5db','#5b7bb5','#5b7bb5']))
        for _ in range(9):
            x,y=rnd.randrange(8,W-8),rnd.randrange(10,110); c=hx('#f3f4f6')
            if 205<x<435: continue
            px[x,y]=c
            for dx,dy in((1,0),(-1,0),(0,1),(0,-1)): px[x+dx,y+dy]=hx('#6f8fc9')
    # moon or sun: at rest, and glowing wider while you point at it
    orb=Image.new('RGBA',(112,56)); r=17
    for f,halo in enumerate((7,10)):
        for y in range(56):
            for x in range(56):
                dx,dy=x-28,y-28; d=math.hypot(dx,dy)
                if d<=r:
                    c='#f1e6cf' if night else '#ffe9ad'
                    if night and (math.hypot(dx+5,dy-4)<4 or math.hypot(dx-6,dy+5)<3 or math.hypot(dx-4,dy-8)<2.2): c='#d9c8a6'
                    orb.putpixel((x+f*56,y),hx(c))
                elif d<=r+halo and B[y%4][x%4]/16>(d-r)/halo: orb.putpixel((x+f*56,y),hx('#3a5585' if night else '#fde9c4'))
    save(orb,f'orb-{kind}.png')
    # clouds
    for bx,by,w in((90,84,58),(470,128,44),(560,112,64),(172,132,40)):
        for k in range(5):
            ww=w-k*rnd.randrange(8,13); ox=rnd.randrange(-6,7)
            for x in range(bx+ox-ww//2,bx+ox+ww//2):
                if 0<=x<W: px[x,by-k]=hx(('#2b4577','#33508a','#3d5d9c','#4a6cae','#5b7ebf')[k] if night else ('#e9f1f9','#f3f7fb','#fbfdff','#ffffff','#ffffff')[k])
    save(im,f'sky-{kind}.png')
    im=Image.new('RGBA',(W,H)); px=im.load()
    def ridge(base,amp,seed,step=1):
        r=random.Random(seed); ph=[r.uniform(0,6.28) for _ in range(5)]
        return [int(base-amp*(.5*math.sin(x/97+ph[0])+.3*math.sin(x/41+ph[1])+.14*math.sin(x/17+ph[2])+.06*math.sin(x/7+ph[3]))) for x in range(W)]
    layers=[(188,24,3,'#34558f','#4a6fae'),(206,17,11,'#223c6c','#2f5089'),(224,13,23,'#16284a','#20386a'),(248,9,31,'#0e1a31','#182b4d')] if night else [(188,24,3,'#a9c6df','#bcd4e8'),(206,17,11,'#8fb79f','#a3c7ae'),(224,13,23,'#6a9c74','#80b087'),(248,9,31,'#4b7d57','#5f9468')]
    for n,(base,amp,seed,c,edge) in enumerate(layers):
        rg=ridge(base,amp,seed)
        for x in range(W):
            for y in range(max(0,rg[x]),H):
                e=y-rg[x]
                px[x,y]=hx(edge) if e<1 or (e<7 and B[y%4][x%4]/16>e/7) else hx(c)
        if n==1:   # small far trees
            for _ in range(90):
                x=rnd.randrange(3,W-3); y=rg[x]
                for k in range(rnd.randrange(4,7)):
                    for dx in range(-(k//2),k//2+1):
                        if 0<=x+dx<W: px[x+dx,y-5+k]=hx('#1b3059' if night else '#6f9f82')
        if n==2:   # houses with their lights on
            for hxp in (40,70,86,118,150,452,476,512,548,570,606):
                x0=hxp; w=rnd.choice([11,13,15]); h=rnd.choice([8,9,11]); y0=max(rg[x0:x0+w])
                wall=hx('#1d2f55' if night else '#f4e9d8'); roof=hx('#0f1b36' if night else '#b5654a')
                for x in range(x0,x0+w):
                    for y in range(y0-h,y0+4): px[x,y]=wall
                for k in range(w//2+2):
                    for x in range(x0-1+k,x0+w+1-k): px[x,y0-h-k]=roof
                for wx in range(x0+2,x0+w-3,5):
                    lit=rnd.random()<.8
                    c=hx(('#ffcf87' if lit else '#2b426f') if night else '#7fa8c9')
                    for x in range(wx,wx+3):
                        for y in range(y0-h+2,y0-h+5): px[x,y]=c
                    if night and lit:
                        for x in range(wx,wx+3): px[x,y0-h+4]=hx('#d19a66')
        ground=rg
    # big pines at both sides, in front: one row each, one column per sway frame
    pines=Image.new('RGBA',(CELL_W*len(SWAY),CELL_H*len(TREES)))
    dark,lite=(hx('#070d1a'),hx('#14253f')) if night else (hx('#2c5a3d'),hx('#3f7550'))
    for row,(x,h) in enumerate(TREES):
        for f,lean in enumerate(SWAY):
            ox,oy=f*CELL_W+CELL_W//2,(row+1)*CELL_H-3
            for y in range(oy-4,oy+3):
                for dx in(-1,0,1): pines.putpixel((ox+dx,y),hx('#0a0f18' if night else '#5b4030'))
            for k in range(h):
                shift=round(lean*(1-k/h)**1.4)
                half=int(h*(k/h)*.20+k%11*.45)
                for dx in range(-half,half+1):
                    pines.putpixel((ox+dx+shift,oy-3-h+k),lite if dx>half*.35 and B[k%4][(x+dx)%4]>7 else dark)
    save(pines,f'pines-{kind}.png')
    # fade into the page
    end=hx('#090b10' if night else '#f6f5f1')
    for y in range(H-34,H):
        for x in range(W):
            if (y-(H-34))/33>(B[y%4][x%4]+.5)/16: px[x,y]=end
    save(im,f'hills-{kind}.png')
    return [[x,h,H-(ground[x]+13)] for x,h in TREES]
def bird():
    """A small bird with its wings up, then down."""
    up=['..w........', '..ww.......', '..www..bb..', 'bb.wwwbbkoo', '.bbbbbbbbb.', '..bbbbbbb..', '....bbb....', '...........']
    down=['...........', '...........', '.......bb..', 'bb...bbbkoo', '.bbwwwbbbb.', '..bwwwbbb..', '...wwbb....', '...w.......']
    c={'b':hx('#3b5b8c'),'w':hx('#6f93c8'),'k':hx('#10151f'),'o':hx('#e0903a')}
    im=Image.new('RGBA',(22,8))
    for f,art in enumerate((up,down)):
        for y,line in enumerate(art):
            for x,ch in enumerate(line):
                if ch!='.': im.putpixel((x+f*11,y),c[ch])
    save(im,'bird.png')
OUT.mkdir(parents=True,exist_ok=True)
print(json.dumps(scene(True))); scene(False); bird()
