/**
 * Original display details for the two mobile rigs only. Dimensions in mm
 * until each part is baked. Keep the installed envelopes, including the
 * provisional MID seat and inboard steering gap. These are illustrations,
 * never geometry for contact, visibility, steering clearance or fabrication.
 */
import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { rangerWheels } from '../../assets/products/ranger'
import type { RoverId } from '../shared/rover'

const ink=0x151d25, graphite=0x303c47, slate=0x586876, metal=0x98a7b0, silver=0xd3dce0
const brass=0xffae3c, pi=Math.PI
const sides=[-1,1]
const mesh=(root:T.Object3D,name:string)=>root.getObjectByName(name) as T.Mesh
const matte=new T.MeshStandardMaterial({vertexColors:true,roughness:.58,metalness:.16})
const alloy=new T.MeshStandardMaterial({vertexColors:true,roughness:.36,metalness:.44})
const rubber=new T.MeshStandardMaterial({vertexColors:true,roughness:.91})
const glass=new T.MeshStandardMaterial({color:0x1c3547,roughness:.16,metalness:.32})

// Bake the relief into the mesh that owns its motion. No extra scene
// nodes, textures, draw groups, or per-frame geometry updates.
class Surface {
  private pieces:T.BufferGeometry[]=[]

  add(g:T.BufferGeometry,tint:number,x=0,y=0,z=0) {
    const p=g.getAttribute('position')
    const color=new T.Color(tint),rgb=new Float32Array(p.count*3)
    for(let i=0;i<p.count;i++) color.toArray(rgb,i*3)
    g.setAttribute('color',new T.BufferAttribute(rgb,3))
    if (!g.index) g.setIndex(Array.from({length:p.count},(_,i)=>i))
    g.deleteAttribute('uv')
    this.pieces.push(g.translate(x,y,z))
  }

  box(tint:number,x:number,y:number,z:number,w:number,d:number,h:number,r=0) {
    this.add(r ? new RoundedBoxGeometry(w,d,h,1,r) : new T.BoxGeometry(w,d,h),tint,x,y,z)
  }

  disc(tint:number,x:number,y:number,z:number,r:number,h:number,n=24) {
    this.add(new T.CylinderGeometry(r,r,h,n).rotateX(pi/2),tint,x,y,z)
  }

  bake(part:T.Mesh,material=matte) {
    part.geometry.dispose()
    part.geometry=mergeGeometries(this.pieces).scale(.001,.001,.001)
    part.material=material
  }
}

function turned(profile:number[][],n=48) {
  return new T.LatheGeometry(profile.map(([r,h])=>new T.Vector2(r,h)),n)
}

function tread() {
  const s=new Surface()
  s.add(turned([[0,-37],[70,-37],[82,-35],[91,-32],[94,-28],[94,28],
    [91,32],[82,35],[70,37],[0,37]],64),0x20282e)
  // The axial centre strip retains the 100 mm rolling radius between
  // lugs. At 256 segments the worst floor gap is under 0.008 mm.
  s.add(turned([[93,-5],[100,-3.5],[100,3.5],[93,5]],256),0x36414b)
  for (const side of sides) for(let i=0;i<24;i++) {
    const lug=new T.BoxGeometry(15,26,9,2,2,1)
    const p=lug.getAttribute('position')
    for(let j=0;j<p.count;j++) {
      const v=p.getY(j)*side
      const angle=i*pi/12+(p.getX(j)+.48*v)/100
      const r=95.5+p.getZ(j)-(v>10 ? 2 : 0)
      p.setXYZ(j,r*Math.sin(angle),side*17+p.getY(j),r*Math.cos(angle))
    }
    lug.computeVertexNormals()
    s.add(lug,i===0?0xffcf76:0x424b52)
  }
  return s
}

function wheels(base:T.Group) {
  let treadGeometry:T.BufferGeometry|undefined
  for (const w of rangerWheels) {
    const pivot=base.getObjectByName(w.name)!
    const wheel=mesh(pivot,'tyre'),hub=mesh(pivot,'hub'),side=Math.sign(w.y)
    hub.parent!.add(wheel)
    if (treadGeometry) {
      wheel.geometry.dispose()
      wheel.geometry=treadGeometry
      wheel.material=rubber
    } else {
      tread().bake(wheel,rubber)
      treadGeometry=wheel.geometry
    }
    const rim=new Surface()
    const cap=(tint:number,r:number,y:number,h:number,x=0,z=0,n=24)=>
      rim.add(new T.CylinderGeometry(r,r,h,n),tint,x,y*side,z)
    cap(metal,58,37.1,1.4)
    cap(ink,52,37.9,1)
    cap(slate,34,38.3,1.2)
    cap(silver,13,39,1.6)
    for(let i=0;i<6;i++) {
      const a=i*pi/3
      rim.add(new T.BoxGeometry(12,1.2,24).translate(0,side*38.8,40).rotateY(a),metal)
      cap(silver,4,39.25,1.5,24*Math.sin(a),24*Math.cos(a),6)
    }
    rim.bake(hub,alloy)
    const index=new Surface()
    index.box(brass,0,side*39.65,44,10,.7,15)
    index.bake(mesh(pivot,'index'))
  }
}

function platform(base:T.Group,id:RoverId) {
  const accent=id===6 ? 0xe68727 : 0x219ac8
  const lower=new Surface()
  lower.box(ink,0,0,224,706,486,18,7)
  lower.box(silver,0,0,260,717,500,54,12)
  lower.box(ink,0,0,304,710,490,34,10)
  for(const side of sides) {
    lower.box(accent,0,side*246,300,640,6,9,2)
    lower.box(graphite,side*356,0,304,7,430,26,3)
    for(const corner of sides) {
      lower.box(ink,side*354.5,corner*165,260,9,92,24,4)
      for(let i=-2;i<=2;i++) lower.box(slate,side*359,corner*165+i*15,260,2,5,18)
    }
  }
  lower.bake(mesh(base,'drive cover'))

  const deck=new Surface()
  // The shelf, splice rails, adapters and navigation toe share one
  // horizontal seating face across the full 720 x 500 mm loaded deck.
  deck.box(graphite,0,0,330,720,500,18,5)
  deck.box(slate,0,0,342,720,500,6)
  for(const a of sides) {
    deck.box(ink,0,a*248,335,690,4,5,1)
  }
  deck.bake(mesh(base,'equipment deck'))
}

// Preserve the mounted dimensions and orientation. The control face is
// on -Y. The +Y grip and four outlet faces are authored approximations.
function powerPack(base:T.Group) {
  const pack=new Surface()
  pack.box(ink,-220,0,353,248,258,16,6)
  pack.box(graphite,-220,0,449.5,256,270,177,13)
  pack.box(ink,-220,0,542,254,266,8,3)
  pack.box(metal,-220,-29,555,260,212,32,12)
  for(const side of sides) {
    pack.box(metal,-220+side*95,92,552.5,13,42,27,6)
    pack.box(ink,-220+side*128,-37,487,3,128,73,1)
    for(let i=-5;i<=5;i++) pack.box(slate,-220+side*129,-37+i*11,487,2,4,69)
  }
  pack.box(graphite,-220,99,566,203,24,10,4)
  pack.bake(mesh(base,'RIVER 2 Pro'))

  const panel=new Surface()
  panel.box(ink,-220,-134.5,473,208,2,112,1)
  panel.box(0x244457,-220,-135.8,501,84,1.2,35)
  for(const x of [-292,-244,-196,-148]) {
    panel.box(slate,x,-135.8,448,40,1,40)
    for(const side of sides) panel.box(ink,x+side*6,-136.3,453,3,.4,10)
    panel.box(ink,x,-136.3,439,5,.4,6)
  }
  for (const x of [-293,-147]) for(const z of [493,507])
    panel.box(metal,x,-136,z,23,1,6)
  panel.bake(mesh(base,'power panel'))
}

function computer(base:T.Group) {
  const pc=new Surface()
  pc.box(ink,205,0,351,216,236,12,4)
  pc.box(metal,205,0,391,221,240,70,5)
  pc.box(graphite,205,0,429,225,239,10,4)
  for(let i=-9;i<=9;i++) pc.box(silver,205+i*11.5,0,444,5,234,23,Math.abs(i)===9 ? 2 : 0)
  pc.box(graphite,316,0,391,2,214,53)
  for(let i=-3;i<=3;i++) {
    const y=28*i
    pc.box(silver,316.8,y,398,.8,22,19)
    pc.box(ink,317.3,y,398,.4,16,13)
    pc.box(0x447ea2,317,y,374,1,19,6)
  }
  pc.bake(mesh(base,'Nuvo-9160GC'),alloy)
}

function installation(base:T.Group) {
  // Closed shell, door toward +Y. Keep relief and latch within the box.
  const panel=new Surface()
  panel.box(slate,-339.825,238,500.575,260.35,146,311.15,4)
  panel.box(ink,-339.825,312,500.575,256,2,306,1)
  panel.box(metal,-339.825,319,500.575,258,12,309,3)
  panel.box(graphite,-236,326.026,500.575,12,2.052,30,1)
  panel.bake(mesh(base,'P06'))
  for(const side of sides) {
    const supply=new Surface(),y=196.5*side
    supply.box(ink,238,y,367.25,220,95,44.5,5)
    supply.box(slate,238,y,369,219,94,3,1)
    supply.box(graphite,235,y,390,105,58,2,1)
    for(let i=-2;i<=3;i++) supply.box(slate,300+i*4,y,390,2,60,2,.5)
    supply.bake(mesh(base,side>0?'GST left':'GST right'))
  }
  for(const [end,x] of [['rear',-428.725],['front',-250.925]] as const) {
    const frame=new Surface()
    frame.box(silver,x,155,505,20,20,280)
    for(const side of sides) {
      frame.box(slate,x+side*22,155,367,24,18,4)
      frame.box(slate,x+side*12,155,380,4,18,22)
      frame.disc(metal,x+side*25,155,371,4,4,6)
    }
    frame.bake(mesh(base,'upright '+end),alloy)
  }
  // Illustrations within reserved volumes. The bridge is 115.5 x 77.1 x
  // 26 mm. Antennas and the FARO brick are indicative only.
  function extra(name:string,surface:Surface) {
    const m=new T.Mesh(new T.BufferGeometry(),matte)
    m.name=name
    surface.bake(m)
    base.add(m)
  }
  const radio=new Surface()
  radio.box(slate,-428,-252.5,358,115.5,77.1,26,3)
  for (const side of sides) {
    radio.disc(metal,-428+side*43,-275,378,7,14)
    radio.disc(ink,-428+side*43,-275,503,4.5,236)
  }
  extra('bridge',radio)
  const supply=new Surface()
  supply.box(ink,-437,-4,372.5,94,168,55,6)
  supply.box(slate,-437,-4,399,45,87,3,1)
  supply.add(new T.CylinderGeometry(5,5,240,12),graphite,-437,0,370)
  extra('FARO supply',supply)
}

function mount(base:T.Group) {
  const foot=new Surface()
  foot.disc(slate,0,0,352,68,14,40)
  foot.disc(metal,0,0,360,55,6,40)
  for(let i=0;i<8;i++)
    foot.disc(silver,60*Math.cos(i*pi/4),60*Math.sin(i*pi/4),360,4,5,6)
  foot.bake(mesh(base,'mast foot'),alloy)
  const post=new Surface()
  post.disc(metal,0,0,451.5,38,177,40)
  for(const z of [377,526]) {
    post.disc(graphite,0,0,z,41.5,24,40)
    post.disc(brass,0,0,z,42,5,40)
  }
  for(let i=0;i<12;i++)
    post.disc(slate,37*Math.cos(i*pi/6),37*Math.sin(i*pi/6),451.5,2,125,6)
  post.bake(mesh(base,'mast'),alloy)
  const plate=new Surface()
  plate.disc(graphite,0,0,545,52,10,40)
  plate.disc(silver,0,0,554,55,8,40)
  plate.disc(slate,0,0,560,39,4,40)
  for(let i=0;i<8;i++)
    plate.disc(ink,47*Math.cos(i*pi/4),47*Math.sin(i*pi/4),559.5,3.5,3.5,6)
  plate.bake(mesh(base,'scanner adapter'),alloy)
  const lock=new Surface()
  lock.disc(ink,0,0,573.25,28,22.5,40)
  lock.disc(slate,0,0,571,30,12,40)
  lock.disc(brass,0,0,581,29,3,40)
  lock.bake(mesh(base,'spindle lock'))

  // Fixed conduit only. No guessed lead across the spinning head,
  // navigation field, steering sweep or unresolved bracket clearances.
  const cable=new Surface()
  for (const side of sides) {
    const curve=new T.CatmullRomCurve3(Array.from({length:13},(_,i)=>{
      const a=i*pi/8
      return new T.Vector3(-60+3.7*side*Math.sin(a),3.7*side*Math.cos(a),368+175*i/12)
    }))
    cable.add(new T.TubeGeometry(curve,22,3.25,8,false),side>0?ink:brass)
  }
  for (const z of [365,547]) cable.disc(graphite,-60,0,z,8,13,16)
  for (const z of [374,430,493,538]) cable.disc(ink,-60,0,z,7.5,5,16)
  cable.bake(mesh(base,'conduit'))
}

function optics(base:T.Group,focus:T.Group) {
  for (const name of ['optical hood','dome'])
    for (const window of base.getObjectsByProperty('name',name)) (window as T.Mesh).material=glass

  // Retain all S70 housing and mirror vertices including their separate
  // index buffers. Lift the shoulder highlight, recess the lower grip
  // and give the glass a cooler reflection in the daylight environment.
  const head=mesh(focus,'head')
  const p=head.geometry.getAttribute('position'),rgb=head.geometry.getAttribute('color')
  const shell=new T.Color(0x34393e),fascia=new T.Color(0x235474),screen=new T.Color(0x182c3e)
  const color=new T.Color()
  const same=(t:T.Color)=>Math.abs(t.r-color.r)+Math.abs(t.g-color.g)+Math.abs(t.b-color.b)<1e-5
  for(let i=0;i<p.count;i++) {
    color.fromBufferAttribute(rgb,i)
    if (same(shell)) color.setHex(p.getZ(i)>.035?0x9da9b1:p.getZ(i)<-.09?0x222e38:0x52616d)
    else if (same(fascia)) color.setHex(p.getZ(i)>-.045?0x3186ab:0x184465)
    else if (same(screen)) color.setHex(p.getX(i)>0 && p.getZ(i)>0?0x5795b4:0x102533)
    rgb.setXYZ(i,color.r,color.g,color.b)
  }
  mesh(head,'Mirror').material=new T.MeshStandardMaterial({color:0xd4edfc,metalness:.58,roughness:.15})
}

export function finishRover(base:T.Group,focus:T.Group,id:RoverId) {
  wheels(base)
  platform(base,id)
  powerPack(base)
  computer(base)
  installation(base)
  mount(base)
  optics(base,focus)
}
