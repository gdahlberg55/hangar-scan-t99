from pathlib import Path
import struct
import numpy as np
import pytest
import trimesh
from measure import read_cloud, score, summarize_distances

def test_two_directions_and_limits():
    a = summarize_distances(np.array([0.,0.003,0.0031,0.10,0.11]), np.array([0.003,0.09,0.101,2.]))
    assert a['acceptedPoints'] == 4 and a['excludedOver100mm'] == 1
    assert a['areaWithin3mmPct'] == 25 and a['areaWithin100mmPct'] == 50
    assert a['acceptedRmsMm'] == pytest.approx(np.sqrt((0+9+3.1**2+100**2)/4))

def test_triangle_distances_are_not_vertex_distances():
    surf = trimesh.Trimesh(vertices=[[0,0,0],[1,0,0],[0,1,0]],faces=[[0,1,2]],process=False)
    result=score(surf,np.array([[.25,.25,.002],[.1,.1,.22]]),5000,11)
    assert result['acceptedRmsMm']==pytest.approx(2,abs=1e-6)
    assert result['excludedOver100mm']==1 and result['areaWithin3mmPct']<1

def test_empty_result_and_invalid_inputs():
    surf=trimesh.creation.box()
    a=score(surf,np.empty((0,3)),800,3)
    assert a['areaWithin3mmPct']==0 and a['acceptedRmsMm'] is None
    with pytest.raises(ValueError):
        score(surf,np.array([[np.nan,0,1]]),800,3)

def test_binary_ply_cannot_claim_extra_vertices(tmp_path:Path):
    start = b'ply\nformat binary_little_endian 1.0\nelement vertex 1\nproperty float x\nproperty float y\nproperty float z\nproperty uchar sensor\nend_header\n'
    path=tmp_path/'case.ply'
    path.write_bytes(start+struct.pack('<fffB',2.,-3.,4.25,3))
    xyz,sensors=read_cloud(path)
    assert xyz.tolist()==[[2.,-3.,4.25]] and sensors.tolist()==[3]
    path.write_bytes(start+bytes(12))
    with pytest.raises(ValueError): read_cloud(path)
    path.write_bytes(start.replace(b'vertex 1',b'vertex two 1')+bytes(13))
    with pytest.raises(ValueError): read_cloud(path)

def test_single_valid_return_scores_against_triangle_interior():
    surf = trimesh.Trimesh(vertices=[[0,0,0],[1,0,0],[0,1,0]],faces=[[0,1,2]],process=False)
    result=score(surf,np.array([[.25,.25,.002]]),5000,23)
    assert result['acceptedPoints']==1
    assert result['acceptedRmsMm']==pytest.approx(2,abs=1e-6)
    assert result['excludedOver100mm']==0
