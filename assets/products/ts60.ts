import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

/** Original display approximation, metres, +X sight, Z up. Leica MS60/TS60
 * manual, fig. 008711_001 (p. 80): standard handle, 248 × 248 × 360 mm,
 * 174 mm upper depth and 196 mm from instrument seat to telescope axis.
 * GST120-9 published length 1.10–1.80 m. Spread, plate/tribrach stack and
 * secondary contours are illustrative. No radio extension or GNSS receiver. */
export function createTS60() {
  const root=new T.Group()
  const child=(parent:T.Object3D,name:string,z=0)=>{
    const group=new T.Group()
    group.name=name
    group.position.z=z
    parent.add(group)
    return group
  }
  const material=(color:number,metalness=.08)=>new T.MeshStandardMaterial({color,metalness,roughness:.55})
  const mint=material(0x5bba95), shell=material(0xe2e6ea), graphite=material(0x25323b)
  const metal=material(0x8897a2,.44), rubber=material(0x131e26), wood=material(0xeab15f)
  const lens=material(0x326298,.28), screen=material(0x184256), key=material(0xd4e9e7)
  function mesh(parent:T.Object3D,name:string,shape:T.BufferGeometry,finish:T.Material,x:number,y:number,z:number) {
    const part=new T.Mesh(shape,finish)
    part.name=name
    part.position.set(x,y,z)
    parent.add(part)
    return part
  }
  function box(parent:T.Object3D,name:string,finish:T.Material,x:number,y:number,z:number,
    w:number,d:number,h:number,round=0) {
    return mesh(parent,name,round ? new RoundedBoxGeometry(w,d,h,2,round) :
      new T.BoxGeometry(w,d,h),finish,x,y,z)
  }
  function drum(parent:T.Object3D,name:string,finish:T.Material,x:number,y:number,z:number,
    r:number,length:number,axis:'x'|'y'|'z'='z') {
    const part=mesh(parent,name,new T.CylinderGeometry(r,r,length,40),finish,x,y,z)
    if (axis==='x') part.rotation.z=Math.PI/2
    if (axis==='z') part.rotation.x=Math.PI/2
    return part
  }

  const deck=1.304
  const tripod=child(root,'GST120-9')
  drum(tripod,'Deck',mint,0,0,deck-.088,.091,.024)
  drum(tripod,'Tribrach',graphite,0,0,deck-.068,.079,.016)
  drum(tripod,'Seat',mint,0,0,deck-.014,.072,.028)
  for (let i=0;i<3;i++) {
    const support=child(tripod,'Wooden leg')
    support.rotation.z=i*2*Math.PI/3
    drum(support,'Levelling screw',metal,.056,0,deck-.044,.009,.034)
    drum(support,'Adjuster',graphite,.056,0,deck-.044,.018,.018)
    const hinge=new T.Vector3(.071,0,deck-.104)
    const toe=new T.Vector3(.60,0,.032)
    const rails=child(support,'Telescoping rails')
    rails.position.copy(hinge)
    rails.quaternion.setFromUnitVectors(new T.Vector3(0,0,1),toe.clone().sub(hinge).normalize())
    const length=toe.distanceTo(hinge)
    for (const y of [-.029,.029]) box(rails,'Side rail',wood,0,y,.447,.032,.022,.894,.004)
    box(rails,'Sliding leg',wood,0,0,length-.40,.029,.033,.80,.004)
    for (const z of [0,.72,.88]) box(rails,'Clamp',mint,0,0,z,.047,.09,.048,.006)
    drum(rails,'Clamp screw',graphite,.027,0,.88,.015,.018,'x')
    box(rails,'Ferrule',metal,0,0,length-.036,.038,.042,.083,.005)
    drum(support,'Foot',graphite,toe.x,0,.016,.022,.032)
  }

  const instrument=child(root,'Leica Nova TS60 I',deck)
  drum(instrument,'Mount',graphite,0,0,.009,.065,.018)
  const head=child(instrument,'Housing')
  drum(head,'Azimuth drive',mint,0,0,.031,.074,.026)
  box(head,'Lower housing',shell,0,0,.068,.135,.170,.068,.017)
  for (const side of [-1,1]) {
    box(head,'Standard',shell,0,.068*side,.181,.135,.06,.204,.022)
    box(head,'Cover',shell,0,.096*side,.183,.084,.011,.159,.005)
    drum(head,'Tilt axis',metal,0,.071*side,.196,.024,.078,'y')
    drum(head,'Drive shaft',metal,0,.103*side,.148,.012,.012,'y')
    drum(head,'Drive',graphite,0,.115*side,.148,.019,.018,'y')
    drum(head,'Focus wheel',graphite,-.02,.111*side,.207,.016,.018,'y')
    box(head,'Handle upright',mint,0,side*.074,.301,.038,.026,.095,.009).rotation.x=side*.24
    drum(head,'Handle fastener',metal,0,side*.078,.281,.007,.041,'x')

    box(head,'Panel base',shell,side*.074,0,.056,.032,.132,.054,.009)
    const panel=child(head,'Controller',.053)
    panel.position.x=side*.096
    panel.rotation.order='ZYX'
    panel.rotation.z=side===1 ? 0 : Math.PI
    panel.rotation.y=-.43
    box(panel,'Display',mint,0,0,0,.022,.204,.095,.009)
    box(panel,'Bezel',rubber,.011,-.033,0,.004,.122,.077,.002)
    box(panel,'Screen',screen,.014,-.033,.005,.002,.111,.058)
    for (let j=0;j<4;j++) for (let k=0;k<4;k++)
      box(panel,'Key',j===3 && k===3 ? graphite : key,.012,.043+.014*j,.03-.019*k,.004,.011,.013)
    // The front edge of each lower bumper sets the 124 mm half-depth.
    box(head,'Bumper',graphite,side*.119,0,.016,.010,.183,.012,.004)
  }
  box(head,'Handle',mint,0,0,.343,.037,.151,.034,.012)
  box(head,'Grip',graphite,0,0,.330,.033,.098,.013,.006)
  const telescope=child(head,'Telescope',.196)
  box(telescope,'Optical housing',shell,0,0,0,.127,.070,.093,.012)
  drum(telescope,'Objective barrel',graphite,.067,0,0,.033,.036,'x')
  drum(telescope,'Objective',lens,.086,0,0,.020,.002,'x')
  drum(telescope,'Eyepiece',rubber,-.074,0,0,.018,.026,'x')
  return {root,tripod,instrument,head,telescope}
}
