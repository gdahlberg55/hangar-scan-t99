import { BufferAttribute, BufferGeometry, type TypedArray } from 'three'
import { MeshBVH } from 'three-mesh-bvh'

interface Surface {position:TypedArray; index?:TypedArray}

// The main thread retains the original position and index arrays for
// rendering. Only the newly built, indirect acceleration data comes back.
self.onmessage=({data:{position,index}}:MessageEvent<Surface>)=>{
  const geometry=new BufferGeometry().setAttribute('position',new BufferAttribute(position,3))
  if (index) geometry.setIndex(new BufferAttribute(index,1))
  const tree=new MeshBVH(geometry,{indirect:true,setBoundingBox:false})
  const data=MeshBVH.serialize(tree,{cloneBuffers:false})
  data.index=null
  self.postMessage(data,{transfer:[...data.roots,data.indirectBuffer!.buffer]})
}
