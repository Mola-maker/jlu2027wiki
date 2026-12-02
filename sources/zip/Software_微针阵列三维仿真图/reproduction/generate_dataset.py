"""Deterministic 3D geometry renderer for a labelled synthetic inspection exercise.

Uses orthographic projection, a triangle depth buffer, interpolated surface
normals, directional diffuse/specular illumination, geometrically projected
soft substrate shadows, surface variation, and a simple imaging model.
It is neither a real micrograph nor an electron-transport simulation.
"""
from pathlib import Path
import argparse, csv, hashlib, json, math, shutil, time, zipfile
from collections import Counter
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter, PngImagePlugin

WORK=Path(__file__).resolve().parent
ROOT=WORK.parent
OUT=Path.cwd()/'microneedle_dataset'
W,H,SS=1024,800,2
ROWS,COLS=6,8
CLASSES=['normal','missing','truncated','bent','short']
ZH={'normal':'正常','missing':'缺失','truncated':'断尖','bent':'弯曲','short':'短针'}
COLORS={'normal':'#22aa77','missing':'#ed4d4d','truncated':'#f59e0b','bent':'#a56bdb','short':'#3d8deb'}
PROFILES=[
 {'key':'baseline','counts':{},'angle':43,'noise':0.006,'blur':0.20},
 {'key':'mixed','counts':{'missing':3,'truncated':3,'bent':3,'short':3},'angle':43,'noise':0.007,'blur':0.25},
 {'key':'illumination','counts':{'missing':2,'truncated':2,'bent':2,'short':2},'angle':46,'noise':0.009,'blur':0.35,'gradient':0.32},
 {'key':'variation','counts':{'missing':2,'truncated':2,'bent':2,'short':2},'angle':39,'noise':0.007,'blur':0.25,'variation':0.08},
 {'key':'low_contrast','counts':{'missing':2,'truncated':3,'bent':3,'short':2},'angle':47,'noise':0.010,'blur':0.40,'low_contrast':True},
 {'key':'noise_focus','counts':{'missing':2,'truncated':2,'bent':2,'short':2},'angle':44,'noise':0.018,'blur':0.75,'defocus':True},
 {'key':'viewpoint','counts':{'missing':3,'truncated':2,'bent':3,'short':2},'angle':38,'noise':0.008,'blur':0.30,'azimuth':10},
 {'key':'clean_variation','counts':{},'angle':46,'noise':0.009,'blur':0.40,'gradient':0.23,'variation':0.08},
]

def norm(a):
    return a/np.maximum(np.linalg.norm(a,axis=-1,keepdims=True),1e-12)

def camera(elev,azimuth):
    e,a=np.radians([elev,azimuth])
    v=np.array([np.sin(a)*np.cos(e),-np.cos(a)*np.cos(e),np.sin(e)])
    r=np.array([np.cos(a),np.sin(a),0.])
    u=np.cross(v,r)
    return r,u,v

def project(points,cam,scale=108,ss=1):
    r,u,v=cam
    return np.column_stack(((points@r*scale+W/2)*ss,(H/2+28-points@u*scale)*ss,points@v))

def noise_field(rng,size,low=48,amplitude=1):
    raw=rng.uniform(0,255,(low,low)).astype(np.uint8)
    im=Image.fromarray(raw).resize(size,Image.Resampling.BICUBIC)
    return (np.asarray(im,dtype=np.float32)/255.-.5)*amplitude

def convex_hull(points):
    p=sorted(set((float(x),float(y)) for x,y in points))
    def cross(o,a,b):return (a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0])
    lo=[];hi=[]
    for q in p:
        while len(lo)>1 and cross(lo[-2],lo[-1],q)<=0:lo.pop()
        lo.append(q)
    for q in p[::-1]:
        while len(hi)>1 and cross(hi[-2],hi[-1],q)<=0:hi.pop()
        hi.append(q)
    return lo[:-1]+hi[:-1]

def needle_mesh(cx,cy,height,radius,kind,rng,bend_dir=0):
    radial,levels=28,11
    theta=np.linspace(0,2*np.pi,radial,endpoint=False)
    # Smooth manufacture variation is distinct from deliberately injected defects.
    phase=rng.uniform(0,2*np.pi)
    rim=1+0.025*np.sin(theta*3+phase)+0.012*np.cos(theta*5-phase)
    tt=np.linspace(0,1,levels)
    actual_h=height*(rng.uniform(.42,.56) if kind=='short' else 1)
    bend=(rng.uniform(.40,.55)*height if kind=='bent' else rng.uniform(-.025,.025)*height)
    trunc=rng.uniform(.46,.64) if kind=='truncated' else 1.
    points=[]
    for t in tt:
        nominal_t=t*trunc
        z=actual_h*nominal_t
        rr=radius*(0.018+0.982*(1-nominal_t)**.92+.055*np.exp(-nominal_t*17))
        shift=bend*t*t
        x=cx+shift*np.cos(bend_dir)
        y=cy+shift*np.sin(bend_dir)
        # Slightly irregular fracture rim, rather than an ideal horizontal cut.
        zz=z+(np.sin(theta*3+phase)*.015*height*t**7 if kind=='truncated' else np.zeros(radial))
        ring=np.column_stack((x+rr*rim*np.cos(theta),y+rr*rim*np.sin(theta),zz))
        points.extend(ring)
    points=np.array(points,dtype=np.float32)
    faces=[]
    for k in range(levels-1):
        for j in range(radial):
            a=k*radial+j;b=k*radial+(j+1)%radial;c=(k+1)*radial+j;d=(k+1)*radial+(j+1)%radial
            faces.extend([(a,b,c),(b,d,c)])
    faces=np.array(faces,dtype=np.int32)
    face_norm=np.cross(points[faces[:,1]]-points[faces[:,0]],points[faces[:,2]]-points[faces[:,0]])
    vertex_norm=np.zeros_like(points)
    for k in range(3):np.add.at(vertex_norm,faces[:,k],face_norm)
    vertex_norm=norm(vertex_norm)
    # Duplicate the upper rim to retain a sharp fracture edge in the normal field.
    cap=points[-radial:].copy();center=cap.mean(axis=0);cap_index=len(points)
    points=np.vstack((points,cap,center[None,:]))
    vertex_norm=np.vstack((vertex_norm,np.tile([0.,0.,1.],(radial+1,1))))
    cap_faces=np.array([(cap_index+j,cap_index+(j+1)%radial,cap_index+radial) for j in range(radial)],dtype=np.int32)
    faces=np.vstack((faces,cap_faces))
    return points,vertex_norm,faces,{'height_scene_units':float(actual_h*trunc),'tip_bend_scene_units':float(bend),'fracture_fraction':float(trunc)}

def rasterize(points,normals,faces,cam,zbuf,pbuf,nbuf,ibuf,albuf,instance,albedo):
    pr=project(points,cam,ss=SS)
    hh,ww=zbuf.shape
    for f in faces:
        t=pr[f]
        x0=max(0,int(np.floor(t[:,0].min())));x1=min(ww-1,int(np.ceil(t[:,0].max())))
        y0=max(0,int(np.floor(t[:,1].min())));y1=min(hh-1,int(np.ceil(t[:,1].max())))
        if x1<x0 or y1<y0:continue
        a,b,c=t
        den=(b[1]-c[1])*(a[0]-c[0])+(c[0]-b[0])*(a[1]-c[1])
        if abs(den)<1e-8:continue
        yy,xx=np.mgrid[y0:y1+1,x0:x1+1];xx=xx+.5;yy=yy+.5
        aa=((b[1]-c[1])*(xx-c[0])+(c[0]-b[0])*(yy-c[1]))/den
        bb=((c[1]-a[1])*(xx-c[0])+(a[0]-c[0])*(yy-c[1]))/den
        cc=1-aa-bb
        zz=aa*a[2]+bb*b[2]+cc*c[2]
        region=zbuf[y0:y1+1,x0:x1+1]
        valid=(aa>=-1e-6)&(bb>=-1e-6)&(cc>=-1e-6)&(zz>region)
        if not valid.any():continue
        region[valid]=zz[valid]
        weights=np.column_stack((aa[valid],bb[valid],cc[valid])).astype(np.float32)
        pbuf[y0:y1+1,x0:x1+1][valid]=weights@points[f]
        nbuf[y0:y1+1,x0:x1+1][valid]=weights@normals[f]
        ibuf[y0:y1+1,x0:x1+1][valid]=instance
        albuf[y0:y1+1,x0:x1+1][valid]=albedo

def render(image_id,profile,seed,folder):
    start=time.time();rng=np.random.default_rng(seed)
    for sub in ['images','annotations','masks','reference_overlays']:(folder/sub).mkdir(parents=True,exist_ok=True)
    elev=profile['angle']+rng.uniform(-1.5,1.5)
    az=profile.get('azimuth',0)+rng.uniform(-3,3)
    cam=camera(elev,az);r,u,v=cam
    ww,hh=W*SS,H*SS
    yy,xx=np.mgrid[:hh,:ww].astype(np.float32)
    uu=(xx+.5-ww/2)/(108*SS);vv=(H/2+28-(yy+.5)/SS)/108
    depth=-vv*u[2]/v[2]
    positions=uu[...,None]*r+vv[...,None]*u+depth[...,None]*v
    pbuf=positions.astype(np.float32);zbuf=depth.astype(np.float32)
    nbuf=np.empty_like(pbuf);nbuf[:]=[0,0,1]
    ibuf=np.zeros((hh,ww),dtype=np.uint8)
    substrate=.34 if not profile.get('low_contrast') else .46
    albuf=np.full((hh,ww),substrate,dtype=np.float32)
    ids=np.arange(ROWS*COLS);rng.shuffle(ids)
    kinds=['normal']*(ROWS*COLS);n=0
    for cls,count in profile['counts'].items():
        for j in ids[n:n+count]:kinds[int(j)]=cls
        n+=count
    key=norm(np.array([-.65+rng.uniform(-.12,.12),-.55,1.2]))
    fill=norm(np.array([.8,.2,.8]))
    shadow=Image.new('L',(ww,hh),0);sd=ImageDraw.Draw(shadow)
    slots=[];meshes=[]
    variation=profile.get('variation',.035)
    nominal_h=.79
    for row in range(ROWS):
        for col in range(COLS):
            i=row*COLS+col;kind=kinds[i];instance=i+1
            x=(col-(COLS-1)/2)*1.1+rng.normal(0,.008)
            y=(row-(ROWS-1)/2)*1.2+rng.normal(0,.008)
            height=nominal_h*(1+rng.uniform(-variation,variation))
            radius=.18*(1+rng.uniform(-variation,variation))
            expected=project(np.array([[x,y,0],[x,y,nominal_h]]),cam)
            slot={'instance_id':instance,'row':row+1,'col':col+1,'class_name':kind,'class_id':CLASSES.index(kind),
              'expected_base_xy_px':expected[0,:2].round(3).tolist(),'expected_tip_xy_px':expected[1,:2].round(3).tolist(),
              'visible_bbox_xywh':None,'visible_area_px':0,'geometry':None}
            if kind!='missing':
                bend_dir=(np.radians(az)+rng.uniform(-.55,.55)+rng.choice([0,np.pi])) if kind=='bent' else rng.uniform(0,2*np.pi)
                pts,norms,faces,geom=needle_mesh(x,y,height,radius,kind,rng,bend_dir)
                slot['geometry']=geom
                meshes.append((pts,norms,faces,instance,float(.70*rng.uniform(.95,1.04))))
                projected=pts-pts[:,2:3]/key[2]*key[None,:]
                poly=project(projected,cam,ss=SS)[:,:2]
                sd.polygon(convex_hull(poly),fill=210)
            slots.append(slot)
    shadow=np.asarray(shadow.filter(ImageFilter.GaussianBlur(2.2*SS)),dtype=np.float32)/255.
    for pts,norms,faces,i,albedo in meshes:
        rasterize(pts,norms,faces,cam,zbuf,pbuf,nbuf,ibuf,albuf,i,albedo)
    nbuf=norm(nbuf)
    obj=ibuf>0
    # Small-scale surface structure, not independently pasted defect marks.
    micro=noise_field(rng,(ww,hh),low=320,amplitude=.055)
    dy,dx=np.gradient(micro)
    striation=.028*np.sin(pbuf[...,0]*177+pbuf[...,2]*19)+.017*np.sin(pbuf[...,1]*131-pbuf[...,2]*23)
    nbuf=norm(nbuf+(dx*1.7+striation*obj)[...,None]*r+dy[...,None]*u*1.7)
    nk=np.maximum(0,nbuf@key);nf=np.maximum(0,nbuf@fill)
    # Soft cast shadows on the substrate and weaker occlusion near needle roots.
    exposure_key=np.where(obj,1.,1-.78*shadow)
    root_ao=np.where(obj,.74+.26*np.clip(pbuf[...,2]/.45,0,1),1.)
    # Analytic contact occlusion falls away from each occupied root.
    ao=np.zeros((hh,ww),dtype=np.float32)
    for s in slots:
        if s['class_name']=='missing':continue
        bx,by=s['expected_base_xy_px'];rr=((xx/SS-bx)/(24))**2+((yy/SS-by)/(13))**2
        ao=np.maximum(ao,np.exp(-rr)*.19)
    root_ao=np.where(obj,root_ao,1-ao)
    halfvec=norm(key+v);nh=np.maximum(0,nbuf@halfvec)
    spec=.16*nh**42+.035*nh**10
    rough=noise_field(rng,(ww,hh),low=90,amplitude=.07)+micro*.55
    light=.19*root_ao+.88*nk*exposure_key+.18*nf
    grazing=.024*np.maximum(0,1-nbuf@v)**3*obj
    linear=np.maximum(0,albuf*(1+rough)*light+spec*np.where(obj,1.,.7)+grazing)
    # A gentle field illumination gradient and optical focus variation.
    grad=profile.get('gradient',.08)
    linear*=1+grad*((xx/ww)-.5)+grad*.35*((yy/hh)-.5)
    linear*=rng.uniform(.94,1.04)
    srgb=np.where(linear<.0031308,12.92*linear,1.055*np.power(np.maximum(linear,0),1/2.4)-.055)
    srgb=np.clip(srgb,0,1)
    img=Image.fromarray(np.uint8(srgb*255)).resize((W,H),Image.Resampling.LANCZOS)
    img=img.filter(ImageFilter.GaussianBlur(profile['blur']))
    if profile.get('defocus'):
        sharp=np.asarray(img,dtype=np.float32);blur=np.asarray(img.filter(ImageFilter.GaussianBlur(1.05)),dtype=np.float32)
        mix=np.linspace(.7,0,H)[:,None]
        img=Image.fromarray(np.uint8(np.clip(sharp*(1-mix)+blur*mix,0,255)))
    pixels=np.asarray(img,dtype=np.float32)/255
    pixels+=rng.normal(0,profile['noise'],pixels.shape)
    pixels=np.clip(pixels,0,1)
    img=Image.fromarray(np.uint8(pixels*255))
    metadata=PngImagePlugin.PngInfo()
    metadata.add_text('ImageType','Synthetic 3D geometry and imaging simulation; NOT an experimental micrograph')
    metadata.add_text('SampleID',image_id)
    metadata.add_text('Calibration','Pixels only; no physical measurement calibration')
    img.save(folder/'images'/f'{image_id}.png',pnginfo=metadata)
    # Pixel-centre sampling produces integer instance IDs; shadows are background.
    mask=ibuf[SS//2::SS,SS//2::SS]
    Image.fromarray(mask).save(folder/'masks'/f'{image_id}_instances.png')
    for s in slots:
        my,mx=np.where(mask==s['instance_id'])
        if len(mx):
            s['visible_bbox_xywh']=[int(mx.min()),int(my.min()),int(mx.max()-mx.min()+1),int(my.max()-my.min()+1)]
            s['visible_area_px']=int(len(mx))
        if s['class_name']=='missing':assert len(mx)==0
        else:assert len(mx)>30,(image_id,s)
    counts=dict(Counter(kinds))
    annotation={'schema_version':'1.0','image_id':image_id,'file_name':f'{image_id}.png','image_type':'synthetic_3d_geometry_render',
      'width':W,'height':H,'rows':ROWS,'cols':COLS,'expected_slots':ROWS*COLS,'present_needles':ROWS*COLS-counts.get('missing',0),
      'class_counts':{c:counts.get(c,0) for c in CLASSES},'pixel_origin':'top_left','row_order':'world_y_increasing; see reference overlay',
      'bbox_format':'x_y_width_height; visible silhouette excluding shadow','instance_mask_background':0,
      'camera':{'projection':'orthographic','elevation_deg':round(float(elev),3),'azimuth_deg':round(float(az),3)},
      'seed':seed,'profile':profile,'slots':slots}
    (folder/'annotations'/f'{image_id}.json').write_text(json.dumps(annotation,ensure_ascii=False,indent=2),encoding='utf-8')
    with (folder/'annotations'/f'{image_id}.csv').open('w',encoding='utf-8-sig',newline='') as f:
        writer=csv.writer(f);writer.writerow(['image_id','row','col','instance_id','class_name','class_zh','base_x_px','base_y_px','bbox_x','bbox_y','bbox_w','bbox_h','visible_area_px'])
        for s in slots:
            writer.writerow([image_id,s['row'],s['col'],s['instance_id'],s['class_name'],ZH[s['class_name']],*s['expected_base_xy_px'],*(s['visible_bbox_xywh'] or ['']*4),s['visible_area_px']])
    draw_overlay(img,annotation,folder/'reference_overlays'/f'{image_id}_reference.png')
    print(f'{image_id} {counts} {time.time()-start:.1f}s',flush=True)
    return annotation

def get_font(size,bold=False):
    path=Path('C:/Windows/Fonts/msyhbd.ttc' if bold else 'C:/Windows/Fonts/msyh.ttc')
    return ImageFont.truetype(str(path),size)

def draw_overlay(img,ann,path):
    out=img.convert('RGB');d=ImageDraw.Draw(out);f=get_font(13)
    for s in ann['slots']:
        cls=s['class_name'];color=COLORS[cls]
        if cls=='missing':
            x,y=s['expected_base_xy_px'];d.ellipse((x-15,y-12,x+15,y+12),outline=color,width=2)
            d.line((x-8,y-7,x+8,y+7),fill=color,width=2);d.line((x-8,y+7,x+8,y-7),fill=color,width=2)
        else:
            x,y,w,h=s['visible_bbox_xywh'];d.rectangle((x-2,y-2,x+w+2,y+h+2),outline=color,width=2 if cls!='normal' else 1)
        x,y=s['expected_base_xy_px'];label=f"{s['row']},{s['col']}"
        d.text((x-10,y+10),label,fill=color,font=f,stroke_width=1,stroke_fill=(20,20,20))
    out.save(path)

def contact_sheet(folder,records,path,annotated=False):
    tw,th=460,359;pad=24;caption=57;columns=4
    rows=math.ceil(len(records)/columns)
    sheet=Image.new('RGB',(columns*(tw+pad)+pad,rows*(th+caption+pad)+88),'#f5f5f3')
    d=ImageDraw.Draw(sheet)
    d.text((pad,18),'微针阵列三维仿真图像  /  非真实显微照片',font=get_font(27,True),fill='#151515')
    for i,a in enumerate(records):
        file=folder/('reference_overlays' if annotated else 'images')/(a['image_id']+('_reference' if annotated else '')+'.png')
        im=Image.open(file).convert('RGB').resize((tw,th),Image.Resampling.LANCZOS)
        x=pad+(i%columns)*(tw+pad);y=78+(i//columns)*(th+caption+pad)
        sheet.paste(im,(x,y));d.text((x,y+th+5),a['image_id'],font=get_font(20,True),fill='#151515')
        if annotated:
            c=a['class_counts'];text='  '.join(f'{ZH[k]} {c[k]}' for k in CLASSES)
            d.text((x,y+th+31),text,font=get_font(15),fill='#444444')
    sheet.save(path)

SAMPLE_SPECS=[{'image_id': 'MN001', 'seed': 20270023, 'profile': {'key': 'baseline', 'counts': {}, 'angle': 43, 'noise': 0.006, 'blur': 0.2}}, {'image_id': 'MN002', 'seed': 20270160, 'profile': {'key': 'mixed', 'counts': {'missing': 3, 'truncated': 3, 'bent': 3, 'short': 3}, 'angle': 43, 'noise': 0.007, 'blur': 0.25}}, {'image_id': 'MN003', 'seed': 20270297, 'profile': {'key': 'illumination', 'counts': {'missing': 2, 'truncated': 2, 'bent': 2, 'short': 2}, 'angle': 46, 'noise': 0.009, 'blur': 0.35, 'gradient': 0.32}}, {'image_id': 'MN004', 'seed': 20270434, 'profile': {'key': 'variation', 'counts': {'missing': 2, 'truncated': 2, 'bent': 2, 'short': 2}, 'angle': 39, 'noise': 0.007, 'blur': 0.25, 'variation': 0.08}}, {'image_id': 'MN005', 'seed': 20270571, 'profile': {'key': 'low_contrast', 'counts': {'missing': 2, 'truncated': 3, 'bent': 3, 'short': 2}, 'angle': 47, 'noise': 0.01, 'blur': 0.4, 'low_contrast': True}}, {'image_id': 'MN006', 'seed': 20270708, 'profile': {'key': 'noise_focus', 'counts': {'missing': 2, 'truncated': 2, 'bent': 2, 'short': 2}, 'angle': 44, 'noise': 0.018, 'blur': 0.75, 'defocus': True}}, {'image_id': 'MN007', 'seed': 20270845, 'profile': {'key': 'viewpoint', 'counts': {'missing': 3, 'truncated': 2, 'bent': 3, 'short': 2}, 'angle': 38, 'noise': 0.008, 'blur': 0.3, 'azimuth': 10}}, {'image_id': 'MN008', 'seed': 20270982, 'profile': {'key': 'clean_variation', 'counts': {}, 'angle': 46, 'noise': 0.009, 'blur': 0.4, 'gradient': 0.23, 'variation': 0.08}}, {'image_id': 'MN009', 'seed': 20271119, 'profile': {'key': 'baseline', 'counts': {}, 'angle': 43, 'noise': 0.006, 'blur': 0.2}}, {'image_id': 'MN010', 'seed': 20271256, 'profile': {'key': 'mixed', 'counts': {'missing': 3, 'truncated': 3, 'bent': 3, 'short': 3}, 'angle': 43, 'noise': 0.007, 'blur': 0.25}}, {'image_id': 'MN011', 'seed': 20271393, 'profile': {'key': 'illumination', 'counts': {'missing': 2, 'truncated': 2, 'bent': 2, 'short': 2}, 'angle': 46, 'noise': 0.009, 'blur': 0.35, 'gradient': 0.32}}, {'image_id': 'MN012', 'seed': 20271530, 'profile': {'key': 'variation', 'counts': {'missing': 2, 'truncated': 2, 'bent': 2, 'short': 2}, 'angle': 39, 'noise': 0.007, 'blur': 0.25, 'variation': 0.08}}, {'image_id': 'MN013', 'seed': 20271667, 'profile': {'key': 'low_contrast', 'counts': {'missing': 2, 'truncated': 3, 'bent': 3, 'short': 2}, 'angle': 47, 'noise': 0.01, 'blur': 0.4, 'low_contrast': True}}, {'image_id': 'MN014', 'seed': 20271804, 'profile': {'key': 'noise_focus', 'counts': {'missing': 2, 'truncated': 2, 'bent': 2, 'short': 2}, 'angle': 44, 'noise': 0.018, 'blur': 0.75, 'defocus': True}}, {'image_id': 'MN015', 'seed': 20271941, 'profile': {'key': 'viewpoint', 'counts': {'missing': 3, 'truncated': 2, 'bent': 3, 'short': 2}, 'angle': 38, 'noise': 0.008, 'blur': 0.3, 'azimuth': 10}}, {'image_id': 'MN016', 'seed': 20272078, 'profile': {'key': 'clean_variation', 'counts': {}, 'angle': 46, 'noise': 0.009, 'blur': 0.4, 'gradient': 0.23, 'variation': 0.08}}, {'image_id': 'MN017', 'seed': 20278059, 'profile': {'key': 'baseline', 'counts': {}, 'angle': 43.8, 'noise': 0.0064800000000000005, 'blur': 0.2}}, {'image_id': 'MN018', 'seed': 20278232, 'profile': {'key': 'mixed', 'counts': {'missing': 3, 'truncated': 3, 'bent': 3, 'short': 3}, 'angle': 43.8, 'noise': 0.007560000000000001, 'blur': 0.25}}, {'image_id': 'MN019', 'seed': 20278405, 'profile': {'key': 'illumination', 'counts': {'missing': 2, 'truncated': 2, 'bent': 2, 'short': 2}, 'angle': 46.8, 'noise': 0.00972, 'blur': 0.35, 'gradient': 0.32}}, {'image_id': 'MN020', 'seed': 20278578, 'profile': {'key': 'variation', 'counts': {'missing': 2, 'truncated': 2, 'bent': 2, 'short': 2}, 'angle': 39.8, 'noise': 0.007560000000000001, 'blur': 0.25, 'variation': 0.08}}, {'image_id': 'MN021', 'seed': 20278751, 'profile': {'key': 'low_contrast', 'counts': {'missing': 2, 'truncated': 3, 'bent': 3, 'short': 2}, 'angle': 47.8, 'noise': 0.0108, 'blur': 0.4, 'low_contrast': True}}, {'image_id': 'MN022', 'seed': 20278924, 'profile': {'key': 'noise_focus', 'counts': {'missing': 2, 'truncated': 2, 'bent': 2, 'short': 2}, 'angle': 44.8, 'noise': 0.01944, 'blur': 0.75, 'defocus': True}}, {'image_id': 'MN023', 'seed': 20279097, 'profile': {'key': 'viewpoint', 'counts': {'missing': 3, 'truncated': 2, 'bent': 3, 'short': 2}, 'angle': 38.8, 'noise': 0.00864, 'blur': 0.3, 'azimuth': 10}}, {'image_id': 'MN024', 'seed': 20279270, 'profile': {'key': 'clean_variation', 'counts': {}, 'angle': 46.8, 'noise': 0.00972, 'blur': 0.4, 'gradient': 0.23, 'variation': 0.08}}]

def main():
    global OUT
    parser=argparse.ArgumentParser(description="Generate a comprehensive 24-image microneedle simulation dataset")
    parser.add_argument('--output',type=Path,default=Path.cwd()/'microneedle_dataset')
    args=parser.parse_args()
    OUT=args.output.resolve();OUT.mkdir(parents=True,exist_ok=True)
    records=[]
    for sample in SAMPLE_SPECS:
        image_id=sample['image_id']
        annotation=OUT/'annotations'/f'{image_id}.json'
        if annotation.exists():
            record=json.loads(annotation.read_text(encoding='utf-8'))
        else:
            record=render(image_id,sample['profile'],sample['seed'],OUT)
        record['instance_mask_file']=f'masks/{image_id}_instances.png'
        record['reference_overlay_file']=f'reference_overlays/{image_id}_reference.png'
        annotation.write_text(json.dumps(record,ensure_ascii=False,indent=2),encoding='utf-8')
        records.append(record)
    contact_sheet(OUT,records,OUT/'图像总览.png')
    contact_sheet(OUT,records,OUT/'标注总览.png',True)
    with (OUT/'dataset_manifest.csv').open('w',encoding='utf-8-sig',newline='') as f:
        writer=csv.writer(f)
        writer.writerow(['image_id','width','height','rows','cols','expected_slots','present_needles',*CLASSES,'seed'])
        for a in records:writer.writerow([a['image_id'],a['width'],a['height'],a['rows'],a['cols'],a['expected_slots'],a['present_needles'],*[a['class_counts'][c] for c in CLASSES],a['seed']])
    rows=[]
    for a in records:
        with (OUT/'annotations'/(a['image_id']+'.csv')).open(encoding='utf-8-sig',newline='') as f:
            rows.extend(csv.DictReader(f))
    with (OUT/'annotations_all.csv').open('w',encoding='utf-8-sig',newline='') as f:
        writer=csv.DictWriter(f,fieldnames=list(rows[0]));writer.writeheader();writer.writerows(rows)
    print('Generated',len(records),'images in',OUT)

if __name__=='__main__':main()
