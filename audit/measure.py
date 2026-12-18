"""Offline measurement only. The scanner never imports this module.

Usage: python audit/measure.py object.stl scan.ply [--samples 1000000 --seed 1214]
Distances use metres on input. No alignment or translation is applied here.
"""
import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
import point_cloud_utils as pcu
from scipy.spatial import cKDTree
import trimesh


def read_cloud(path):
    """Check the narrow binary measurement contract, then decode into independent arrays."""
    with open(path, 'rb') as fh:
        lines=[]
        for _ in range(128):
            raw=fh.readline(1024)
            if not raw.endswith(b'\n'): raise ValueError('Missing or oversized PLY header')
            line=raw.decode('ascii').strip()
            if line=='end_header': break
            if not line.startswith(('comment ', 'obj_info ')): lines.append(line)
        else: raise ValueError('Invalid PLY header')
        if len(lines)<3 or lines[:2]!=['ply','format binary_little_endian 1.0'] or not lines[2].startswith('element vertex '):
            raise ValueError('Expected binary little-endian vertex PLY')
        parts=lines[2].split()
        if len(parts)!=3 or not parts[-1].isdecimal():
            raise ValueError('Invalid vertex count')
        count=int(parts[-1])
        props=[f'property float {x}' for x in 'xyz']+['property uchar sensor']
        if lines[3:]!=props or count<0 or Path(path).stat().st_size-fh.tell()!=13*count:
            raise ValueError('PLY schema, count or payload length mismatch')
        rows=np.fromfile(fh,dtype=[('xyz','<f4',(3,)),('sensor','u1')],count=count)
    xyz=np.array(rows['xyz'],dtype='float64',order='C')
    if not np.isfinite(xyz).all(): raise ValueError('Invalid coordinates')
    return xyz, np.array(rows['sensor'])


def summarize_distances(point_to_surface,surface_to_point):
    keep=point_to_surface <= .100
    accepted=point_to_surface[keep]*1000
    if not len(surface_to_point): raise ValueError('At least one surface sample required')
    hits=int(np.count_nonzero(surface_to_point<=.003))
    n=len(surface_to_point)
    return {
        'areaSamples':n, 'coveredAreaSamples3mm':hits,
        'areaWithin3mmPct':100*hits/n,
        'areaWithin100mmPct':100*int(np.count_nonzero(surface_to_point<=.100))/n,
        'points':len(point_to_surface), 'acceptedPoints':len(accepted),
        'excludedOver100mm':int((~keep).sum()),
        'pointsWithin3mm':int(np.count_nonzero(point_to_surface<=.003)),
        'acceptedRmsMm':float(np.sqrt(np.mean(np.square(accepted)))) if len(accepted) else None,
        'acceptedMedianMm':float(np.median(accepted)) if len(accepted) else None,
        'acceptedP95Mm':float(np.percentile(accepted,95)) if len(accepted) else None
    }


def score(mesh,xyz,samples,seed):
    if xyz.ndim!=2 or xyz.shape[1]!=3 or not np.isfinite(xyz).all(): raise ValueError('XYZ must be finite N by 3')
    if not np.isfinite(mesh.vertices).all() or not np.isfinite(mesh.area) or mesh.area<=0:
        raise ValueError('Expected a finite positive-area test mesh')
    if samples<=0: raise ValueError('samples must be positive')
    xyz=np.ascontiguousarray(xyz,dtype=np.float64)
    if len(xyz):
        # PCU 0.34.0 can misinterpret a 1x3 query as a single column.
        # Repeat only that query, then retain exactly one measured distance.
        query=np.repeat(xyz,2,axis=0) if len(xyz)==1 else xyz
        d=pcu.closest_points_on_mesh(query,np.ascontiguousarray(mesh.vertices,dtype=np.float64),np.ascontiguousarray(mesh.faces,dtype=np.int32))[0]
        d=np.asarray(d).reshape(-1)[:len(xyz)]
        if len(d)!=len(xyz) or not np.isfinite(d).all(): raise ValueError('Invalid distance result')
    else: d=np.empty(0)
    valid=xyz[d<=.100]
    if len(valid):
        tree=cKDTree(valid)
        # Each triangle receives weight equal to its full geometric area.
        surface,_=trimesh.sample.sample_surface(mesh,samples,seed=seed)
        near=tree.query(surface,k=1,distance_upper_bound=.100000001,workers=4)[0]
    else: near=np.full(samples,np.inf)
    result=summarize_distances(d,near)
    result.update(areaM2=float(mesh.area),seed=seed,coveredEstimateM2=float(mesh.area)*result['areaWithin3mmPct']/100)
    return result


def evaluate(obj,cloud,samples=200000,seed=1214):
    xyz,sensors=read_cloud(cloud)
    mesh=trimesh.load_mesh(obj,process=False)
    result=score(mesh,xyz,samples,seed)
    result.update(pointsBySensor={str(int(k)):int(v) for k,v in zip(*np.unique(sensors,return_counts=True))},
                  objectSha256=hashlib.sha256(Path(obj).read_bytes()).hexdigest(),
                  cloudSha256=hashlib.sha256(Path(cloud).read_bytes()).hexdigest())
    return result


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('object',type=Path)
    parser.add_argument('scan',type=Path)
    parser.add_argument('--samples',type=int,default=200000)
    parser.add_argument('--seed',type=int,default=1214)
    parser.add_argument('--out',type=Path,help='New output file only')
    args=parser.parse_args()
    result=evaluate(args.object,args.scan,args.samples,args.seed)
    doc=json.dumps(result,indent=2,allow_nan=False)
    print(doc)
    if args.out:
        with args.out.open('x',encoding='utf-8') as fh: fh.write(doc+'\n')
