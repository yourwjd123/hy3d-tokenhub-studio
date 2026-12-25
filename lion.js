"use strict";

// Original procedural studio sample. No remote asset, task, or saved model.
function createLion(T) {
  const root = new T.Group();
  const paint = (color,specular=0x644646,shininess=48) =>
    new T.MeshPhongMaterial({color,specular,shininess});
  const red = paint(0xd9160c,0xe99377,76), ruby = paint(0x780c11), dark = paint(0x242433,0x9296a8);
  const gold = paint(0xe18b26,0xffdf99,24), brass = paint(0x884619,0xffbd60,28);
  const snow = paint(0xffedd1,0xfff3cc,36), black = paint(0x0c101c,0x56627e);
  const light = new T.MeshBasicMaterial({color:0x47ffda}), glint = new T.MeshBasicMaterial({color:0xffffff});
  const sphere = new T.SphereGeometry(1,24,16);
  function put(geometry,material,x,y,z) {
    const mesh = new T.Mesh(geometry,material);
    mesh.position.set(x,y,z);
    root.add(mesh);
    return mesh;
  }
  function oval(m,x,y,z,w,h=w,d=w) {
    const mesh = put(sphere,m,x,y,z);
    mesh.scale.set(w,h,d);
    return mesh;
  }
  function ring(m,x,y,z,r,width) {
    return put(new T.TorusGeometry(r,width,10,40),m,x,y,z);
  }
  function disc(m,x,y,z,r,d,sides=32) {
    const part = put(new T.CylinderGeometry(r,r,d,sides),m,x,y,z);
    part.rotation.x = Math.PI/2;
    return part;
  }
  function armor(m,x,y,z,w,h,d,r=0.07) {
    const geo = new T.BoxGeometry(w,h,d,5,5,5);
    const pos = geo.attributes.position, normal = geo.attributes.normal;
    const v = new T.Vector3(), inner = new T.Vector3();
    r = Math.min(r,w*.48,h*.48,d*.48);
    const limit = new T.Vector3(w/2-r,h/2-r,d/2-r);
    const min = limit.clone().negate();
    for (let i=0;i<pos.count;i++) {
      v.fromBufferAttribute(pos,i);
      inner.copy(v).clamp(min,limit);
      v.sub(inner).normalize();
      normal.setXYZ(i,v.x,v.y,v.z);
      v.multiplyScalar(r).add(inner);
      pos.setXYZ(i,v.x,v.y,v.z);
    }
    return put(geo,m,x,y,z);
  }
  function trim(m,r,points) {
    const curve = new T.CatmullRomCurve3(points.map(xyz=>new T.Vector3(...xyz)));
    return put(new T.TubeGeometry(curve,24,r,9,false),m,0,0,0);
  }
  function stud(x,y,z,r) {
    disc(brass,x,y,z,r,.07,8);
    disc(gold,x,y,z+.04,r*.78,.06,8);
    disc(dark,x,y,z+.08,r*.35,.02,6);
  }

  armor(dark,0,1.57,0,1.48,1.15,1,.24);
  armor(ruby,0,2.17,0,2,1.05,1.26,.3);
  armor(red,0,2.25,.23,1.88,.8,1.03,.24);
  armor(black,0,1.47,.17,1.62,.27,1.05);
  for (const s of [-1,1]) {
    // Articulated hips, shin plates and three-toed boots.
    const x = s*.69;
    oval(dark,x,1.18,0,.48,.6,.47);
    armor(brass,x,1.37,.26,.74,.33,.77).rotation.z=s*.19;
    armor(red,x,1.42,.31,.78,.27,.78).rotation.z=s*.19;
    armor(ruby,x,.78,0,1,.85,1,.18);
    armor(gold,x,.95,.04,1.05,.15,1.07);
    armor(red,x,.88,.28,.87,.6,.78,.15);
    stud(x,.93,.68,.17);
    armor(black,x,.17,.2,1.19,.32,1.49,.13);
    armor(brass,x,.29,.22,1.21,.15,1.5);
    armor(red,x,.45,.26,1.19,.45,1.45,.19);
    for (const u of [-1,0,1]) armor(gold,x+u*.32,.4,.97,.26,.22,.21).rotation.x=-.32;
    for (const y of [.43,.54]) armor(ruby,x+s*.45,y,.97,.14,.054,.045);
    armor(gold,s*.62,1.97,.74,.71,.13,.14).rotation.z=s*.35;
    for (const y of [1.65,1.78]) armor(dark,s*.59,y,.68,.37,.07,.09).rotation.z=s*.13;
    // Layered shoulder guards, pistons and fists.
    oval(dark,s*1.21,2,0,.43,.53,.5);
    armor(brass,s*1.31,2.23,0,.99,.62,1.12,.18).rotation.z=-s*.33;
    armor(red,s*1.32,2.32,0,1,.63,1.09,.18).rotation.z=-s*.33;
    stud(s*1.48,2.21,.55,.13);
    const a = s*1.57;
    armor(dark,a,1.51,.08,.65,.94,.8,.15);
    armor(gold,a,1.5,.18,.86,.85,.96,.16).rotation.z=-s*.12;
    armor(red,a,1.55,.23,.93,.7,1.03,.14).rotation.z=-s*.12;
    armor(ruby,a,1.53,.74,.52,.34,.08);
    for (const u of [-1,0,1]) armor(gold,a+.14*u,1.53,.79,.065,.19,.05).rotation.z=-.33;
    armor(black,a,1.02,.37,.79,.55,.76,.12);
    for (const u of [-1,0,1]) armor(dark,a+u*.23,1.04,.74,.208,.4,.22);
    armor(brass,a-s*.35,1.1,.72,.21,.31,.25).rotation.z=-s*.4;
  }
  for (const [m,r,z] of [[brass,.39,.78],[gold,.33,.87],[black,.26,.94],[light,.19,1.01]])
    disc(m,0,1.98,z,r,.1,10);
  armor(gold,0,1.44,.74,.41,.28,.12);
  armor(ruby,0,1.44,.8,.27,.15,.05);

  // Lacquer mask, temple drums and white wool curls.
  oval(ruby,0,3.62,-.03,1.69,1.44,1.33);
  oval(red,0,3.91,.05,1.6,1.19,1.26);
  for (const s of [-1,1]) {
    const side = pts => pts.map(([x,y,z])=>[x*s,y,z]);
    oval(gold,s*1.47,4.52,-.12,.52,.57,.28).rotation.z=-s*.52;
    oval(red,s*1.48,4.52,.03,.43,.48,.24);
    oval(ruby,s*1.5,4.56,.2,.3,.32,.12);
    ring(gold,s*1.48,4.55,.31,.16,.038);
    for (const [m,r,x] of [[black,.65,1.5],[brass,.56,1.67],[gold,.48,1.77],[ruby,.4,1.85],[red,.32,1.9]]) {
      const part = disc(m,s*x,3.67,0,r,.19,16);
      part.rotation.set(0,0,s*1.57);
    }
    ring(gold,s*2,3.67,0,.2,.049).rotation.y=s*1.57;
    oval(gold,s*2,3.67,0,.094);
    for (let i=0;i<6;i++) {
      const theta=i*.48-1.1;
      oval(snow,s*(1.18+.38*Math.cos(theta)),3.45+.76*Math.sin(theta),.55,.28,.3,.27);
    }
    ring(gold,s*1.61,3,.05,.15,.04);
    oval(gold,s*1.63,2.79,.05,.17);
    ring(brass,s*1.63,2.78,.05,.168,.018).rotation.x=1.57;
    // Large circular eye sockets, luminous iris and brow.
    const x=s*.78;
    for (const [m,r,z] of [[ruby,.755,1.02],[gold,.677,1.14],[black,.582,1.23],[red,.518,1.27],[gold,.448,1.31],[black,.394,1.35]])
      oval(m,x,3.84,z,r,r,.245);
    ring(light,x-s*.044,3.815,1.578,.235,.046);
    oval(light,x-s*.056,3.8,1.608,.132,.16,.035);
    oval(glint,x-.095,3.95,1.639,.064);
    oval(glint,x+.085,3.75,1.638,.029);
    for (let i=0;i<8;i++) {
      const rad=i*.36+.23;
      oval(gold,x+s*.616*Math.cos(rad),3.84-.616*Math.sin(rad),1.26,.047);
    }
    trim(snow,.138,side([[.14,4.16,1.47],[.48,4.38,1.49],[.95,4.57,1.23],[1.37,4.45,.92],[1.47,4.2,.94]]));
    trim(gold,.047,side([[.14,4.32,1.43],[.65,4.64,1.31],[1.16,4.67,.94],[1.46,4.41,.75]]));
    for (let i=0;i<4;i++) oval(snow,s*(1.1-i*.22),4.56-.072*i,1.13+.103*i,.18,.16,.18);
    trim(gold,.055,side([[.2,4.51,1.25],[.53,4.88,.62],[.84,4.84,.24],[1.15,4.7,-.39]]));
    trim(red,.115,side([[.19,3.08,1.48],[.66,3.01,1.5],[1.25,3.17,1.12],[1.44,3.55,1.02]]));
  }
  // Forehead mirror, crest and muzzle.
  oval(brass,0,5.04,-.15,.28,.32,.28);
  oval(gold,0,5.2,-.14,.19,.26,.2);
  for (const [m,r,z] of [[brass,.39,1.09],[gold,.34,1.16],[ruby,.27,1.23],[gold,.19,1.28],[light,.12,1.33]])
    disc(m,0,4.59,z,r,.1,12);
  oval(black,0,2.92,1.06,1.16,.43,.43);
  oval(gold,0,2.68,1.08,1.04,.22,.43);
  oval(red,0,2.7,1.13,.99,.17,.42);
  for (let i=-4;i<=4;i++) {
    const edge=Math.abs(i);
    armor(snow,i*.191,2.94+.009*edge,1.5-.015*i*i,.174,edge===4?.32:.2,.14,.046);
    oval(snow,i*.217,2.58+.019*edge,1.45-.015*i*i,.154,.235-edge*.021,.18);
  }
  for (const s of [-1,1]) {
    oval(snow,s*.47,3.14,1.45,.53,.19,.2);
    const points=[];
    for (let i=0;i<=24;i++) {
      const t=i/24, radius=.32-.24*t, a=t*6.5-1.86;
      points.push([s*(1.07+radius*Math.cos(a)),3.23+radius*Math.sin(a),1.29+.21*t]);
    }
    trim(snow,.104,points);
    oval(red,s*.225,3.39,1.56,.295,.218,.199);
    oval(black,s*.223,3.37,1.735,.127,.085,.048).rotation.z=s*.35;
  }
  oval(gold,0,3.53,1.55,.158,.155,.158);
  root.traverse(node => {
    if (node.isMesh) node.castShadow = node.receiveShadow = true;
  });
  return root;
}
