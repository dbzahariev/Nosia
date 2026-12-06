import json, math, statistics, pathlib, argparse
parser=argparse.ArgumentParser(description='Offline sRGB D65 CIEDE2000 measurements; no network')
parser.add_argument('--samples',required=True,type=pathlib.Path)
parser.add_argument('--target',required=True)
parser.add_argument('--output',required=True,type=pathlib.Path)
args=parser.parse_args()
if len(args.target)!=7 or not args.target.startswith('#'):
    parser.error('target must be #RRGGBB')
try:
    target_rgb=tuple(int(args.target[i:i+2],16) for i in (1,3,5))
except ValueError:
    parser.error('target must be #RRGGBB')
if args.output.exists():
    parser.error('output already exists; preserve the previous analysis')
def lab(rgb):
    c=[v/255 for v in rgb]
    r,g,b=[v/12.92 if v<=.04045 else ((v+.055)/1.055)**2.4 for v in c]
    xyz=[(.4124564*r+.3575761*g+.1804375*b)/.95047,
         .2126729*r+.7151522*g+.0721750*b,
         (.0193339*r+.1191920*g+.9503041*b)/1.08883]
    x,y,z=[v**(1/3) if v>(6/29)**3 else v/(3*(6/29)**2)+4/29 for v in xyz]
    return (116*y-16,500*(x-y),200*(y-z))
def de(a,b):
    l1,a1,b1=a;l2,a2,b2=b
    c1=math.hypot(a1,b1);c2=math.hypot(a2,b2);cm=(c1+c2)/2
    G=.5*(1-math.sqrt(cm**7/(cm**7+25**7)))
    ap1=(1+G)*a1;ap2=(1+G)*a2
    cp1=math.hypot(ap1,b1);cp2=math.hypot(ap2,b2)
    h1=math.degrees(math.atan2(b1,ap1))%360;h2=math.degrees(math.atan2(b2,ap2))%360
    dl=l2-l1;dc=cp2-cp1;dh=h2-h1
    if cp1*cp2==0:dh=0
    elif dh>180:dh-=360
    elif dh< -180:dh+=360
    dH=2*math.sqrt(cp1*cp2)*math.sin(math.radians(dh/2))
    lm=(l1+l2)/2;cm=(cp1+cp2)/2
    if cp1*cp2==0:hm=h1+h2
    elif abs(h1-h2)<=180:hm=(h1+h2)/2
    elif h1+h2<360:hm=(h1+h2+360)/2
    else:hm=(h1+h2-360)/2
    cos=lambda v:math.cos(math.radians(v))
    T=1-.17*cos(hm-30)+.24*cos(2*hm)+.32*cos(3*hm+6)-.20*cos(4*hm-63)
    sl=1+.015*(lm-50)**2/math.sqrt(20+(lm-50)**2)
    sc=1+.045*cm;sh=1+.015*cm*T
    rt=-2*math.sqrt(cm**7/(cm**7+25**7))*math.sin(math.radians(60*math.exp(-((hm-275)/25)**2)))
    return math.sqrt((dl/sl)**2+(dc/sc)**2+(dH/sh)**2+rt*(dc/sc)*(dH/sh))
for pair,expected in [(((50,2.6772,-79.7751),(50,0,-82.7485)),2.0425),(((50,3.1571,-77.2803),(50,0,-82.7485)),2.8615),(((50,2.8361,-74.0200),(50,0,-82.7485)),3.4412)]:
    assert abs(de(*pair)-expected)<.00005
assert de(lab((33,42,24)),lab((33,42,24)))==0
target=lab(target_rgb);results=[]
for item in json.loads(args.samples.read_text(encoding='utf-8-sig')):
    regions=[]
    for region in item['regions']:
        pixels=region.pop('pixels')
        if len(pixels)<5 or any(len(p)!=3 or any(not isinstance(v,(int,float)) or not 0<=v<=255 for v in p) for p in pixels):
            raise ValueError('Invalid or insufficient RGB samples')
        # Trim local luminance extremes only; no hue/target-based selection.
        ordered=sorted(pixels,key=lambda p:lab(p)[0]);n=len(ordered)
        retained=ordered[int(n*.2):int(n*.8)]
        med=[statistics.median(p[i] for p in retained) for i in range(3)]
        errors=[de(lab(p),target) for p in retained]
        regions.append({**region,'pixelsTotal':n,'pixelsRetained':len(retained),'medianRGB':med,'deltaE00':de(lab(med),target),'pixelDeltaEMedian':statistics.median(errors),'pixelDeltaEMean':statistics.mean(errors)})
    values=[r['deltaE00'] for r in regions]
    results.append({'id':item['id'],'regions':regions,'deltaE00':statistics.mean(values),'worstRegionDeltaE00':max(values)})
summary=[]
for v in sorted(set(r['id'].rsplit('-',1)[0] for r in results)):
    rows=[r for r in results if r['id'].rsplit('-',1)[0]==v]
    vals=[r['deltaE00'] for r in rows]
    summary.append({'variant':v,'successes':len(rows),'mean':statistics.mean(vals),'median':statistics.median(vals),'worst':max(vals),'worstRegion':max(r['worstRegionDeltaE00'] for r in rows)})
args.output.write_text(json.dumps({'target':args.target,'targetLabD65':target,'formulaValidation':'3 published Sharma pairs pass within 0.00005; identity passes','method':'sRGB D65; manually selected plain-fabric rectangles; local L* 20th-80th percentiles; component median RGB per region; equal region weighting','images':results,'variants':summary},indent=2),encoding='utf8')
print(json.dumps(summary,indent=2))
