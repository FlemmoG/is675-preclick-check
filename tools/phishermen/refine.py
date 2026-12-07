# Turns a Vision subject mask into a clean cut-out WebP for extension/assets/phishermen.
#   swiftc -O lift.swift -o lift && ./lift photo.jpg lifted.png mask.png     (macOS 14+, local Vision subject lifting)
#   python refine.py photo.jpg mask.png out.webp 55 [noextra] [exclude=x0,y0,x1,y1] [brightkill=x0,y0,x1,y1]
# Needs Pillow, numpy, scipy. Settings used: phisher-1..4 "noextra"; phisher-5 (seated)
# "exclude=560,590,800,768 brightkill=950,150,1365,320" (keeps chair legs, drops a half tackle box and rod-tip glare).
import sys, numpy as np
from PIL import Image
from scipy import ndimage as ndi

src, mask_p, out_p = sys.argv[1:4]
T = float(sys.argv[4]) if len(sys.argv) > 4 else 42
opts = sys.argv[5:]
def box(name):
    for o in opts:
        if o.startswith(name + '='):
            return [int(v) for v in o.split('=')[1].split(',')]
    return None
img = np.asarray(Image.open(src).convert('RGB')).astype(np.float32)
vm = np.asarray(Image.open(mask_p).convert('L')).astype(np.float32) / 255
H, W = vm.shape
# background estimate: normalized blur of pixels clearly outside the subject
outside = (ndi.binary_dilation(vm > 0.05, iterations=12) == 0).astype(np.float32)
sig = 25
num = np.stack([ndi.gaussian_filter(img[..., c] * outside, sig) for c in range(3)], -1)
den = ndi.gaussian_filter(outside, sig)[..., None]
bg = num / np.maximum(den, 1e-3)
bg = np.where(den > 0.02, bg, 245.0)
d = np.max(bg - img, axis=-1)
cand = d > T
lab, n = ndi.label(cand, structure=np.ones((3, 3)))
core = ndi.binary_dilation(vm > 0.5, iterations=3)
keep_ids = np.unique(lab[core & cand])
keep = np.isin(lab, keep_ids[keep_ids > 0])
extra = np.clip((d - T * 0.6) / (T * 0.9), 0, 1) * keep
# soften 1px
extra = ndi.gaussian_filter(extra, 0.6) * ndi.binary_dilation(keep, iterations=1)
if 'noextra' in opts:
    extra = extra * 0
ex = box('exclude')
if ex:
    x0_, y0_, x1_, y1_ = ex; extra[y0_:y1_, x0_:x1_] = 0
a = np.maximum(vm, extra)
bk = box('brightkill')
if bk:
    x0_, y0_, x1_, y1_ = bk
    reg = np.zeros_like(a, bool); reg[y0_:y1_, x0_:x1_] = True
    a[reg & (np.max(bg - img, axis=-1) < 25)] = 0
a[a < 0.03] = 0
# drop tiny islands
lab2, n2 = ndi.label(a > 0.2)
sizes = ndi.sum(np.ones_like(a), lab2, range(1, n2 + 1))
small = np.isin(lab2, [i + 1 for i, s in enumerate(sizes) if s < 300])
a[small] = 0
# un-premultiply against background to kill white fringes
ae = a[..., None]
fg = np.where(ae > 0.02, (img - (1 - ae) * bg) / np.maximum(ae, 0.02), img)
fg = np.where((extra > vm + 0.05)[..., None], img, fg)
fg = np.clip(fg, 0, 255)
rgba = np.concatenate([fg, a[..., None] * 255], -1).astype(np.uint8)
ys, xs = np.where(a > 0.02)
pad = 4
y0, y1 = max(ys.min() - pad, 0), min(ys.max() + pad, H)
x0, x1 = max(xs.min() - pad, 0), min(xs.max() + pad, W)
im = Image.fromarray(rgba, 'RGBA').crop((x0, y0, x1, y1))
maxh = 760
if im.height > maxh:
    im = im.resize((round(im.width * maxh / im.height), maxh), Image.LANCZOS)
im.save(out_p, 'WEBP', quality=86, method=6)
print(out_p, im.size)
