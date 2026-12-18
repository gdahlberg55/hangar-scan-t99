import * as T from 'three'
import { MeshBVH } from 'three-mesh-bvh'

// Only allow numerical roundoff at exact contact (one nanometre).
// Even a noisy measurement slightly through a surface stays in the data
// but cannot be shown as a physically unobstructed ray.
const contactEpsilonM=1e-9

// Keep just one index per active surface. A new upload cancels its
// predecessor, including any result already queued for delivery.
class Surface {
  tree?:MeshBVH
  ready=false
  private worker?:Worker

  constructor(readonly geometry:T.BufferGeometry,changed?:()=>void) {
    const position=geometry.getAttribute('position')
    const count=geometry.index?.count??position?.count
    if (!count || count<=3*2048 || typeof Worker==='undefined') {
      if (count) this.tree=new MeshBVH(geometry,{indirect:true,setBoundingBox:false})
      this.ready=true
      return
    }
    // All three sources store tightly packed XYZ in the viewer's world frame.
    // Structured clone these arrays, never transfer or reorder render buffers.
    try {
      const worker=this.worker=new Worker(new URL('./display-occlusion.worker.ts',import.meta.url),{type:'module'})
      worker.onmessage=({data})=>{
        if (worker!==this.worker) return
        this.stop()
        try {
          this.tree=MeshBVH.deserialize(data,geometry,{setIndex:false})
        } catch { return this.fail() }
        this.ready=true
        changed?.()
      }
      worker.onerror=worker.onmessageerror=()=>this.fail()
      worker.postMessage({position:position.array,index:geometry.index?.array})
    } catch { this.fail() }
  }

  stop() {
    this.worker?.terminate()
    this.worker=undefined
  }

  private fail() {
    this.stop()
    console.warn('S70 rays hidden because surface indexing failed.')
  }
}

/** The complete map, optional detailed bridge and current uploaded STL use
 * world metres. Layer switches affect camera movement only. No return cache. */
export class DisplayOcclusion {
  private room:Surface
  private bridge?:Surface
  private object?:Surface
  private ray=new T.Ray()
  private sphere=new T.Sphere()

  constructor(room:T.BufferGeometry,private changed?:()=>void) {
    this.room=new Surface(room,changed)
  }

  setObject(geometry?:T.BufferGeometry) {
    if (geometry===this.object?.geometry) return
    this.object?.stop()
    this.object=geometry && new Surface(geometry,this.changed)
  }

  setBridge(geometry?:T.BufferGeometry) {
    if (geometry===this.bridge?.geometry) return
    this.bridge?.stop()
    this.bridge=geometry && new Surface(geometry,this.changed)
  }

  get indexed() {return !this.waiting(true)}
  readyFor(occupied:boolean) {return !this.waiting(occupied)}

  private waiting(includeObject:boolean) {
    return !this.room.ready || this.bridge?.ready===false || (includeObject && this.object?.ready===false)
  }

  /** Walk clearance against surface triangles. Hold still during indexing. */
  overlaps(center:T.Vector3,radius:number,objectVisible:boolean) {
    if (this.waiting(objectVisible)) return true
    this.sphere.set(center,radius)
    return !!(this.room.tree?.intersectsSphere(this.sphere) ||
      this.bridge?.tree?.intersectsSphere(this.sphere) ||
      (objectVisible && this.object?.tree?.intersectsSphere(this.sphere)))
  }

  /** Distance from the follow target to the first surface or proposed eye. */
  clearance(start:T.Vector3,end:T.Vector3,objectVisible:boolean) {
    if (this.waiting(objectVisible)) return 0
    this.ray.origin.copy(start)
    let far=this.ray.direction.subVectors(end,start).length()
    if (!far) return 0
    this.ray.direction.divideScalar(far)
    far=this.room.tree?.raycastFirst(this.ray,T.DoubleSide,0,far)?.distance??far
    far=this.bridge?.tree?.raycastFirst(this.ray,T.DoubleSide,0,far)?.distance??far
    if (objectVisible) far=this.object?.tree?.raycastFirst(this.ray,T.DoubleSide,0,far)?.distance??far
    return far
  }

  // The aircraft is absent while commissioning. Once occupied, the object
  // blocks measurements even when the operator hides its display layer.
  blocked(world:T.Matrix4,x:number,y:number,z:number,range:number,occupied:boolean) {
    if (this.waiting(occupied)) return true
    // Optical seats are rigid transforms, so local ranges are world metres.
    this.ray.origin.setFromMatrixPosition(world)
    this.ray.direction.set(x,y,z).transformDirection(world)
    const far=range-contactEpsilonM
    return !!(this.room.tree?.raycastFirst(this.ray,T.DoubleSide,0,far) ||
      this.bridge?.tree?.raycastFirst(this.ray,T.DoubleSide,0,far) ||
      (occupied && this.object?.tree?.raycastFirst(this.ray,T.DoubleSide,0,far)))
  }
}
