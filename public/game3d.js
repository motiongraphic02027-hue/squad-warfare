// Squad Warfare 3D engine — third-person shooter renderer + controls.
// Simulation (rooms, solo bots, zombies, bullets) lives in index.html and
// on the server; this file renders that state in full 3D with detailed
// procedural soldiers, weapons and a war map. No external model files.
'use strict';
(function(){
const W2X = x => (x - 800) / 10, W2Z = y => (y - 600) / 10;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v)), lerp=(a,b,t)=>a+(b-a)*t;
function angLerp(a,b,t){ let d=(b-a)%(Math.PI*2); if(d>Math.PI)d-=Math.PI*2; if(d<-Math.PI)d+=Math.PI*2; return a+d*t; }

// ---------- quality ----------
const isTouch = matchMedia('(pointer:coarse)').matches;
let quality = (typeof save!=='undefined' && save.quality) || (navigator.hardwareConcurrency>=6 && !isTouch ? 'high' : isTouch ? 'high' : 'medium');
const Q = {
  low:    { pr:1,    shadow:0,    particles:120, fog:95 },
  medium: { pr:1.5,  shadow:1024, particles:300, fog:130 },
  high:   { pr:2,    shadow:2048, particles:600, fog:170 },
};

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias:true, powerPreference:'high-performance' });
renderer.domElement.id = 'cv3d';
renderer.domElement.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;display:block;touch-action:none;z-index:0';
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x87b5d9);
scene.fog = new THREE.Fog(0xa8c4dc, 55, Q[quality].fog);
const camera3 = new THREE.PerspectiveCamera(58, 1, .1, 400);
const hemi = new THREE.HemisphereLight(0xcfe6ff, 0x5a4a33, .75); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffe3b3, 1.55);
sun.position.set(45, 70, 25); sun.castShadow = Q[quality].shadow>0;
sun.shadow.mapSize.set(Q[quality].shadow||512, Q[quality].shadow||512);
sun.shadow.camera.left=-95; sun.shadow.camera.right=95; sun.shadow.camera.top=75; sun.shadow.camera.bottom=-75;
sun.shadow.camera.far=220; sun.shadow.bias=-0.0006;
scene.add(sun); scene.add(sun.target);
const fill = new THREE.DirectionalLight(0x9fc4ff, .3); fill.position.set(-40,30,-50); scene.add(fill);
function applyQuality(){
  const q=Q[quality];
  renderer.setPixelRatio(Math.min(devicePixelRatio||1, q.pr));
  renderer.shadowMap.enabled = q.shadow>0;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  sun.castShadow = q.shadow>0;
  if (q.shadow) sun.shadow.mapSize.set(q.shadow,q.shadow);
  if (sun.shadow.map){ sun.shadow.map.dispose(); sun.shadow.map=null; }
  scene.fog.far=q.fog;
  resize3();
}
function resize3(){
  renderer.setSize(innerWidth, innerHeight);
  camera3.aspect = innerWidth/innerHeight; camera3.updateProjectionMatrix();
}
addEventListener('resize', resize3);

// ---------- canvas textures ----------
function canvasTex(w,h,draw,repeat){
  const c=document.createElement('canvas'); c.width=w; c.height=h;
  draw(c.getContext('2d'),w,h);
  const t=new THREE.CanvasTexture(c);
  t.wrapS=t.wrapT=THREE.RepeatWrapping; if(repeat)t.repeat.set(repeat[0],repeat[1]);
  t.anisotropy=4; return t;
}
const rnd=(a,b)=>a+Math.random()*(b-a);
function camoTexture(base, blobs){
  return canvasTex(256,256,(g,w,h)=>{
    g.fillStyle=base; g.fillRect(0,0,w,h);
    for(const col of blobs){
      g.fillStyle=col;
      for(let i=0;i<46;i++){
        const x=Math.random()*w,y=Math.random()*h,r=rnd(12,42);
        g.beginPath();
        for(let k=0;k<7;k++){ const a=k/7*Math.PI*2, rr=r*rnd(.55,1.15);
          const px=x+Math.cos(a)*rr, py=y+Math.sin(a)*rr*.7;
          k?g.lineTo(px,py):g.moveTo(px,py); }
        g.closePath(); g.fill();
      }
    }
    g.globalAlpha=.12; g.fillStyle='#000';
    for(let i=0;i<900;i++) g.fillRect(Math.random()*w,Math.random()*h,2,2);
    g.globalAlpha=1;
  },[1,1]);
}
const CAMOS = [
  ['#5a6644',['#3e4a2e','#77854f','#2c3520','#8a7a52']],   // woodland
  ['#9a8a68',['#7c6c4e','#b3a37e','#66563c','#c2b28c']],   // desert
  ['#4c565e',['#39424a','#626e78','#2c333a','#79858f']],   // urban
  ['#4a5d54',['#35463e','#5f7568','#28362f','#71857a']],   // jungle teal
  ['#6b5a44',['#52432f','#837052','#40331f','#97835f']],   // brown
  ['#565064',['#413c4e','#6d6580','#2f2b3a','#7f7694']],   // night ops
];
const camoMats = CAMOS.map(c=>new THREE.MeshStandardMaterial({map:camoTexture(c[0],c[1]),roughness:.92}));
const groundTex = canvasTex(1024,768,(g,w,h)=>{
  g.fillStyle='#6d7a52'; g.fillRect(0,0,w,h);                       // grass/dirt base
  for(let i=0;i<260;i++){ g.fillStyle=['#5d6b45','#7c875c','#8a7a55','#66583e'][i%4];
    g.globalAlpha=.5; g.beginPath(); g.ellipse(Math.random()*w,Math.random()*h,rnd(18,90),rnd(10,50),Math.random()*3,0,7); g.fill(); }
  g.globalAlpha=1;
  // asphalt roads (cross)
  g.fillStyle='#3c3f44'; g.fillRect(0,h*.44,w,h*.13); g.fillRect(w*.44,0,w*.13,h);
  g.fillStyle='#45484e'; g.fillRect(0,h*.455,w,h*.10); g.fillRect(w*.455,0,w*.10,h);
  g.strokeStyle='rgba(255,220,90,.85)'; g.lineWidth=4; g.setLineDash([26,20]);
  g.beginPath(); g.moveTo(0,h*.505); g.lineTo(w,h*.505); g.stroke();
  g.beginPath(); g.moveTo(w*.505,0); g.lineTo(w*.505,h); g.stroke();
  g.setLineDash([]);
  for(let i=0;i<5200;i++){ g.fillStyle=Math.random()<.5?'rgba(0,0,0,.16)':'rgba(255,255,255,.07)';
    g.fillRect(Math.random()*w,Math.random()*h,2.4,2.4); }
  // scorch marks
  for(let i=0;i<26;i++){ const x=Math.random()*w,y=Math.random()*h,r=rnd(14,44);
    const gr=g.createRadialGradient(x,y,2,x,y,r); gr.addColorStop(0,'rgba(15,12,10,.75)'); gr.addColorStop(1,'rgba(15,12,10,0)');
    g.fillStyle=gr; g.beginPath(); g.arc(x,y,r,0,7); g.fill(); }
});
const wallTex = canvasTex(256,256,(g,w,h)=>{
  g.fillStyle='#a08b6d'; g.fillRect(0,0,w,h);
  for(let y=0;y<h;y+=22){ g.fillStyle=y%44?'#9a8468':'#a89272'; g.fillRect(0,y,w,20);
    g.fillStyle='rgba(60,45,30,.55)'; g.fillRect(0,y+20,w,2);
    for(let x=(y%44?30:0);x<w;x+=62) g.fillRect(x,y,2,20); }
  for(let i=0;i<40;i++){ g.fillStyle='rgba(40,32,22,.35)';
    g.beginPath(); g.ellipse(Math.random()*w,Math.random()*h,rnd(4,20),rnd(3,12),0,0,7); g.fill(); }
  for(let i=0;i<14;i++){ g.fillStyle='rgba(20,16,12,.8)';   // bullet holes
    g.beginPath(); g.arc(Math.random()*w,Math.random()*h,rnd(1.6,3.4),0,7); g.fill(); }
},[2,1]);
const concreteTex = canvasTex(256,256,(g,w,h)=>{
  g.fillStyle='#8d8d90'; g.fillRect(0,0,w,h);
  for(let i=0;i<3000;i++){ g.fillStyle=Math.random()<.5?'rgba(0,0,0,.12)':'rgba(255,255,255,.10)';
    g.fillRect(Math.random()*w,Math.random()*h,2,2); }
  g.strokeStyle='rgba(50,50,55,.6)'; g.lineWidth=3;
  g.strokeRect(4,4,w-8,h-8); g.beginPath(); g.moveTo(w/2,0); g.lineTo(w/2,h); g.stroke();
},[1,1]);
const crateTex = canvasTex(128,128,(g,w,h)=>{
  g.fillStyle='#8a6b42'; g.fillRect(0,0,w,h);
  g.fillStyle='#7a5c36'; for(let y=0;y<h;y+=26) g.fillRect(0,y,w,22);
  g.strokeStyle='#543f22'; g.lineWidth=7; g.strokeRect(4,4,w-8,h-8);
  g.beginPath(); g.moveTo(0,0); g.lineTo(w,h); g.moveTo(w,0); g.lineTo(0,h); g.stroke();
});
const MAT = {
  wall: new THREE.MeshStandardMaterial({map:wallTex,roughness:.95}),
  concrete: new THREE.MeshStandardMaterial({map:concreteTex,roughness:.9}),
  roof: new THREE.MeshStandardMaterial({color:0x6e4a38,roughness:.95}),
  crate: new THREE.MeshStandardMaterial({map:crateTex,roughness:.9}),
  sandbag: new THREE.MeshStandardMaterial({color:0xa3916c,roughness:1}),
  darkMetal: new THREE.MeshStandardMaterial({color:0x2b2e33,roughness:.45,metalness:.75}),
  gunMetal: new THREE.MeshStandardMaterial({color:0x1e2126,roughness:.35,metalness:.85}),
  gunAccent: new THREE.MeshStandardMaterial({color:0x4a4238,roughness:.6,metalness:.3}),
  wood: new THREE.MeshStandardMaterial({color:0x6e5133,roughness:.9}),
  glass: new THREE.MeshStandardMaterial({color:0xbfd9e8,roughness:.1,metalness:.6,emissive:0x33506a,emissiveIntensity:.55}),
  glassDark: new THREE.MeshStandardMaterial({color:0x1c2733,roughness:.15,metalness:.5,emissive:0xffb85c,emissiveIntensity:.28}),
  tire: new THREE.MeshStandardMaterial({color:0x1a1a1c,roughness:.95}),
  vest: new THREE.MeshStandardMaterial({color:0x3d4436,roughness:.95}),
  vestTan: new THREE.MeshStandardMaterial({color:0x8a7a56,roughness:.95}),
  boot: new THREE.MeshStandardMaterial({color:0x33291e,roughness:.9}),
  glove: new THREE.MeshStandardMaterial({color:0x2e2a24,roughness:.95}),
  skin: [0xf2c79b,0xe0ac7e,0xc98d5f,0x9c6b43].map(c=>new THREE.MeshStandardMaterial({color:c,roughness:.75})),
  zombieSkin: new THREE.MeshStandardMaterial({color:0x7fa05c,roughness:.95}),
  zombieSkin2: new THREE.MeshStandardMaterial({color:0x93b06a,roughness:.95}),
  torn: [0x5c5348,0x4e5a63,0x63524a,0x47523f].map(c=>new THREE.MeshStandardMaterial({color:c,roughness:1})),
  eyeGlow: new THREE.MeshBasicMaterial({color:0xff2a1a}),
  white: new THREE.MeshStandardMaterial({color:0xf4f4f4,roughness:.6}),
  red: new THREE.MeshStandardMaterial({color:0xb02a20,roughness:.7}),
};
const GEO = {
  box: new THREE.BoxGeometry(1,1,1),
  sph: new THREE.SphereGeometry(.5,14,11),
  cyl: new THREE.CylinderGeometry(.5,.5,1,12),
  cone: new THREE.ConeGeometry(.5,1,12),
};
function part(parent, geo, mat, x,y,z, sx,sy,sz, rx,ry,rz){
  const m=new THREE.Mesh(geo,mat);
  m.position.set(x,y,z); m.scale.set(sx,sy,sz);
  if(rx||ry||rz) m.rotation.set(rx||0,ry||0,rz||0);
  m.castShadow=true; m.receiveShadow=true;
  parent.add(m); return m;
}
const B=(p,mat,x,y,z,sx,sy,sz,rx,ry,rz)=>part(p,GEO.box,mat,x,y,z,sx,sy,sz,rx,ry,rz);
const S=(p,mat,x,y,z,sx,sy,sz,rx,ry,rz)=>part(p,GEO.sph,mat,x,y,z,sx,sy,sz,rx,ry,rz);
const C=(p,mat,x,y,z,sx,sy,sz,rx,ry,rz)=>part(p,GEO.cyl,mat,x,y,z,sx,sy,sz,rx,ry,rz);

// ---------- map ----------
const mapGroup = new THREE.Group(); scene.add(mapGroup);
function buildMap(){
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(160,120),
    new THREE.MeshStandardMaterial({map:groundTex,roughness:1}));
  ground.rotation.x=-Math.PI/2; ground.receiveShadow=true; mapGroup.add(ground);
  // outer apron + distant dunes/hills
  const apron=new THREE.Mesh(new THREE.PlaneGeometry(700,700),
    new THREE.MeshStandardMaterial({color:0x8a7d58,roughness:1}));
  apron.rotation.x=-Math.PI/2; apron.position.y=-.08; apron.receiveShadow=true; mapGroup.add(apron);
  for(let i=0;i<16;i++){
    const a=i/16*Math.PI*2, d=rnd(150,230);
    const hill=S(mapGroup,new THREE.MeshStandardMaterial({color:i%2?0x7d7355:0x6d7a52,roughness:1}),
      Math.cos(a)*d,-4,Math.sin(a)*d*.8, rnd(60,120),rnd(16,34),rnd(50,90));
    hill.castShadow=false;
  }
  // perimeter wall with watch posts
  const wallMat=MAT.concrete;
  const mkWall=(x,z,w,d)=>{ const m=B(mapGroup,wallMat,x,1.6,z,w,3.2,d); B(mapGroup,MAT.darkMetal,x,3.35,z,w==.8?.9:w,.3,d==.8?.9:d); return m; };
  mkWall(0,-60,161,.8); mkWall(0,60,161,.8); mkWall(-80,0,.8,121); mkWall(80,0,.8,121);
  for(const [x,z] of [[-80,-60],[80,-60],[-80,60],[80,60],[0,-60],[0,60]]){
    C(mapGroup,MAT.wood,x,3.4,z,.5,6.8,.5);
    B(mapGroup,MAT.wood,x,7.1,z,3.4,.25,3.4);
    B(mapGroup,MAT.sandbag,x,7.6,z,3,.8,.5); B(mapGroup,MAT.sandbag,x,7.6,z-1.4,3,.8,.5);
    const roof=part(mapGroup,GEO.cone,MAT.roof,x,9.3,z,5.4,2.2,5.4); roof.rotation.y=Math.PI/4;
  }
  // buildings at obstacle rects
  const heights=[6.5,7.5,6,8,10,7,7,5.5,5.5];
  OBSTACLES.forEach((o,i)=>{
    const w=o.w/10,d=o.h/10,x=W2X(o.x+o.w/2),z=W2Z(o.y+o.h/2),h=heights[i%heights.length];
    const b=B(mapGroup,MAT.wall,x,h/2,z,w,h,d);
    B(mapGroup,MAT.roof,x,h+.22,z,w+.7,.45,d+.7);
    B(mapGroup,MAT.concrete,x,h+.75,z,w*.4,1.1,d*.5);           // rooftop block
    C(mapGroup,MAT.darkMetal,x+w*.32,h+1.3,z-d*.25,.55,2.4,.55); // water tank pipe
    S(mapGroup,MAT.darkMetal,x+w*.32,h+2.6,z-d*.25,1.15,1.15,1.15);
    // windows on long faces
    const floors=Math.max(1,Math.floor(h/2.6));
    for(let f=0;f<floors;f++) for(let k=0;k<Math.floor(w/2.2);k++){
      const wx=x-w/2+1.3+k*2.2, wy=1.7+f*2.6;
      if(wy>h-.8) continue;
      const lit=Math.random()<.4;
      B(mapGroup,lit?MAT.glassDark:MAT.glass,wx,wy,z+d/2+.03,1.15,1.45,.06);
      B(mapGroup,lit?MAT.glass:MAT.glassDark,wx,wy,z-d/2-.03,1.15,1.45,.06);
      B(mapGroup,MAT.concrete,wx,wy-.85,z+d/2+.08,1.35,.14,.16);
    }
    B(mapGroup,MAT.wood,x,1.15,z+d/2+.05,1.25,2.3,.1);          // door
    B(mapGroup,MAT.sandbag,x-w/2+1,.45,z+d/2+1,2.6,.9,.8);      // sandbags at door
    B(mapGroup,MAT.sandbag,x+w/2-1,.45,z+d/2+1,2.6,.9,.8);
  });
  // crates, barrels, barriers, tires scattered (decor, near edges/corners)
  const decorSpots=[[-62,-42],[-58,38],[60,-40],[63,42],[-30,-48],[34,48],[-68,4],[68,-6],
    [-18,30],[20,-32],[-44,-18],[46,16],[8,44],[-8,-44],[52,-52],[-52,52]];
  for(const [x,z] of decorSpots){
    const kind=Math.floor(Math.random()*4);
    if(kind===0){ B(mapGroup,MAT.crate,x,.75,z,1.5,1.5,1.5,0,rnd(0,1),0);
      B(mapGroup,MAT.crate,x+.4,2.1,z-.2,1.2,1.2,1.2,0,rnd(0,1),0);
      B(mapGroup,MAT.crate,x+1.7,.6,z+.6,1.2,1.2,1.2,0,rnd(0,1),0); }
    else if(kind===1){ for(let i=0;i<3;i++){ const bar=C(mapGroup,i?MAT.red:MAT.darkMetal,x+i*1.05,.85,z,.95,1.7,.95);
      C(mapGroup,MAT.white,x+i*1.05,1.25,z,.99,.22,.99); } }
    else if(kind===2){ for(let r=0;r<3;r++) for(let i=0;i<4-r;i++)
      S(mapGroup,MAT.sandbag,x+i*1.15-(3-r)*.55,.35+r*.55,z,1.25,.62,.8); }
    else { B(mapGroup,MAT.concrete,x,.75,z,3.4,1.5,.7,0,rnd(-.4,.4),0);
      for(let i=0;i<3;i++){ const t=part(mapGroup,new THREE.TorusGeometry(.55,.24,9,18),MAT.tire,x+2.2,.8+i*.48,z);
        t.rotation.x=Math.PI/2; } }
  }
  // wrecked armored vehicle
  const veh=new THREE.Group(); veh.position.set(-24,0,-14); veh.rotation.y=.7; mapGroup.add(veh);
  B(veh,new THREE.MeshStandardMaterial({color:0x55604a,roughness:.6,metalness:.4}),0,1.05,0,6.4,1.5,2.9);
  B(veh,new THREE.MeshStandardMaterial({color:0x4a5442,roughness:.6,metalness:.4}),-.4,2.15,0,3.6,1,2.6);
  C(veh,MAT.darkMetal,2.6,2.5,0,.34,4.6,.34,0,0,Math.PI/2.25);
  for(const [x,z] of [[-2.2,1.5],[2.2,1.5],[-2.2,-1.5],[2.2,-1.5]]){
    const w=C(veh,MAT.tire,x,.75,z,1.5,.6,1.5,Math.PI/2,0,0); C(veh,MAT.darkMetal,x,.75,z,.7,.66,.7,Math.PI/2,0,0); }
  B(veh,MAT.glassDark,.9,2.2,1.32,1.4,.6,.06); B(veh,MAT.glassDark,.9,2.2,-1.32,1.4,.6,.06);
  // palms / dead trees
  for(const [x,z] of [[-70,-50],[72,50],[-72,26],[70,-28],[26,54],[-28,-54]]){
    const tr=C(mapGroup,MAT.wood,x,2.6,z,.42,5.2,.42,0,0,rnd(-.08,.08));
    for(let i=0;i<7;i++){ const a=i/7*Math.PI*2;
      const leaf=B(mapGroup,new THREE.MeshStandardMaterial({color:0x4e7a3a,roughness:1}),
        x+Math.cos(a)*1.7,5.6,z+Math.sin(a)*1.7,3.6,.07,.7,Math.sin(a)*.5,-a,Math.cos(a)*.5); }
  }
  // clouds
  const cloudMat=new THREE.MeshBasicMaterial({color:0xffffff,transparent:true,opacity:.82});
  for(let i=0;i<14;i++){
    const cl=new THREE.Group(); cl.position.set(rnd(-190,190),rnd(52,80),rnd(-150,150)); scene.add(cl);
    for(let k=0;k<5;k++){ const s=S(cl,cloudMat,k*4-8,rnd(-1,1),rnd(-2,2),rnd(9,16),rnd(3.4,5.5),rnd(6,10));
      s.castShadow=false; s.receiveShadow=false; }
    cl.userData.cloud=true; clouds.push(cl);
  }
  // sun sprite glow
  const sunSpr=new THREE.Sprite(new THREE.SpriteMaterial({map:glowTex('#fff2c4'),transparent:true,opacity:.95,depthWrite:false}));
  sunSpr.position.set(150,120,80); sunSpr.scale.set(70,70,1); scene.add(sunSpr);
}
const clouds=[];
function glowTex(color){
  return canvasTex(128,128,(g,w,h)=>{
    const gr=g.createRadialGradient(64,64,2,64,64,62);
    gr.addColorStop(0,color); gr.addColorStop(.35,color+'aa'); gr.addColorStop(1,'rgba(0,0,0,0)');
    g.fillStyle=gr; g.fillRect(0,0,w,h);
  });
}

// ---------- weapons (detailed procedural models, facing +Z) ----------
function buildWeapon(key){
  const g=new THREE.Group(), M=MAT.gunMetal, A=MAT.gunAccent, W=MAT.wood;
  const barrel=(z,len,r)=>C(g,M,0,.02,z,r*2,len,r*2,Math.PI/2,0,0);
  if(key==='pistol'){
    B(g,M,0,.03,.14,.09,.13,.42); B(g,M,0,-.06,.02,.085,.1,.3);
    B(g,A,0,-.2,-.08,.09,.26,.13,.32,0,0); barrel(.38,.1,.028);
    B(g,M,0,.12,.3,.03,.05,.05); B(g,MAT.red,0,.1,-.06,.035,.045,.03);
  } else if(key==='smg'){
    B(g,M,0,0,.05,.11,.17,.62); barrel(.48,.3,.035);
    C(g,M,0,.02,.66,.11,.2,.11,Math.PI/2,0,0);                    // suppressor
    B(g,A,0,-.26,.14,.09,.34,.13,.18,0,0);                        // curved mag
    B(g,A,0,-.17,-.14,.08,.2,.1,.4,0,0);                          // grip
    B(g,M,0,.05,-.42,.07,.1,.3); B(g,M,0,.16,.2,.05,.09,.16);     // stock + rail sight
    S(g,MAT.glass,0,.17,.2,.07,.07,.07);
    B(g,A,.09,0,.3,.05,.09,.22);                                  // foregrip side rail
  } else if(key==='shotgun'){
    B(g,M,0,.02,0,.12,.17,.58); barrel(.55,.62,.05);
    C(g,M,0,-.09,.5,.075,.55,.075,Math.PI/2,0,0);                 // tube mag
    B(g,W,0,-.1,.42,.13,.13,.3);                                  // pump wood
    B(g,W,0,-.02,-.48,.1,.2,.42,-.12,0,0);                        // stock
    B(g,A,0,-.19,-.16,.085,.2,.1,.42,0,0);
    B(g,MAT.red,0,.12,.82,.04,.05,.04);
  } else if(key==='sniper'){
    B(g,M,0,0,-.05,.1,.16,.7); barrel(.72,.85,.032);
    C(g,M,0,.02,1.18,.09,.18,.09,Math.PI/2,0,0);                  // muzzle brake
    B(g,A,0,-.03,-.55,.09,.22,.4,-.1,0,0);                        // stock
    B(g,A,0,-.24,.05,.09,.26,.14,.12,0,0);
    C(g,M,0,.19,.02,.11,.42,.11,Math.PI/2,0,0);                   // scope
    C(g,MAT.glass,0,.19,.25,.095,.03,.095,Math.PI/2,0,0);
    B(g,M,0,.1,.02,.05,.09,.1);
    B(g,M,-.16,-.3,.42,.04,.42,.04,.5,0,.35); B(g,M,.16,-.3,.42,.04,.42,.04,.5,0,-.35); // bipod
  } else if(key==='minigun'){
    B(g,M,0,0,-.1,.24,.3,.62);
    for(let i=0;i<6;i++){ const a=i/6*Math.PI*2;
      C(g,M,Math.cos(a)*.085,.02+Math.sin(a)*.085,.62,.055,.85,.055,Math.PI/2,0,0); }
    C(g,M,0,.02,.32,.3,.16,.3,Math.PI/2,0,0); C(g,M,0,.02,.95,.3,.12,.3,Math.PI/2,0,0);
    B(g,A,0,-.34,-.15,.2,.3,.34);                                 // ammo box
    B(g,M,0,.3,-.28,.07,.24,.07,-.5,0,0);                         // carry handle
    B(g,A,0,-.2,-.48,.09,.22,.11,.4,0,0);
    g.userData.spin=true;
  } else { // rifle
    B(g,M,0,0,.02,.11,.18,.72); barrel(.58,.42,.034);
    C(g,M,0,.02,.82,.075,.14,.075,Math.PI/2,0,0);
    B(g,A,0,-.04,.34,.1,.13,.34);                                 // handguard
    B(g,A,0,-.27,.02,.09,.36,.14,.22,0,0);                        // mag
    B(g,A,0,-.18,-.26,.08,.2,.1,.42,0,0);
    B(g,M,0,.03,-.56,.08,.13,.36); B(g,A,0,-.05,-.72,.09,.2,.1);
    B(g,M,0,.17,.06,.06,.1,.3);                                   // carry handle / sight
    S(g,MAT.glass,0,.18,.16,.06,.06,.06);
    B(g,MAT.red,.07,.05,.3,.03,.03,.1);                           // laser
  }
  g.traverse(m=>{ if(m.isMesh){ m.castShadow=true; } });
  return g;
}

// ---------- soldier ----------
function buildSoldier(opts){
  const camo=camoMats[opts.camo%camoMats.length];
  const skin=MAT.skin[opts.skin%MAT.skin.length];
  const vest=opts.camo%2?MAT.vestTan:MAT.vest;
  const accent=new THREE.MeshStandardMaterial({color:new THREE.Color(opts.color||'#ffd23f'),roughness:.7});
  const root=new THREE.Group();
  const hips=new THREE.Group(); hips.position.y=.98; root.add(hips);
  B(hips,camo,0,.02,0,.42,.26,.27);                               // pelvis
  B(hips,MAT.boot,0,.16,0,.44,.09,.29);                           // belt
  B(hips,accent,0,.16,.155,.12,.07,.03);                          // buckle patch
  B(hips,vest,-.27,-.02,0,.13,.24,.2); B(hips,vest,.27,-.02,0,.13,.24,.2); // thigh pouches
  const torso=new THREE.Group(); torso.position.y=.14; hips.add(torso);
  B(torso,camo,0,.3,0,.5,.58,.3);                                 // chest
  B(torso,vest,0,.3,.17,.46,.5,.1);                               // plate carrier front
  B(torso,vest,0,.3,-.17,.46,.5,.09);
  for(let i=0;i<3;i++) B(torso,vest,-.15+i*.15,.16,.25,.13,.2,.07); // mag pouches
  B(torso,accent,.16,.48,.23,.13,.09,.03);                        // team patch
  B(torso,MAT.darkMetal,-.17,.5,.22,.1,.14,.06);                  // radio
  C(torso,MAT.darkMetal,-.2,.78,.2,.018,.42,.018,0,0,.12);        // antenna
  B(torso,camo,0,-.02,-.3,.42,.52,.2);                            // backpack
  B(torso,vest,0,.22,-.42,.3,.2,.06); C(torso,MAT.darkMetal,.14,-.05,-.42,.11,.34,.11);
  S(torso,camo,-.31,.55,0,.24,.24,.24); S(torso,camo,.31,.55,0,.24,.24,.24); // shoulder pads
  B(torso,accent,-.31,.6,.1,.1,.08,.03); B(torso,accent,.31,.6,.1,.1,.08,.03);
  // head
  const head=new THREE.Group(); head.position.y=.72; torso.add(head);
  C(head,skin,0,-.06,0,.16,.16,.16);                              // neck
  S(head,skin,0,.12,0,.34,.4,.36);                                // skull/face
  S(head,skin,0,.08,.18,.09,.12,.09);                             // nose
  B(head,MAT.boot,0,-.045,.14,.2,.09,.1);                         // beard/jaw strap
  S(head,MAT.white,-.075,.17,.155,.075,.06,.05); S(head,MAT.white,.075,.17,.155,.075,.06,.05);
  S(head,MAT.darkMetal,-.075,.17,.185,.035,.035,.03); S(head,MAT.darkMetal,.075,.17,.185,.035,.035,.03);
  // helmet + goggles + NVG mount
  const helm=S(head,camo,0,.24,-.015,.44,.36,.46);
  C(head,camo,0,.2,0,.47,.09,.47);
  B(head,MAT.darkMetal,0,.34,.2,.14,.1,.08);
  B(head,MAT.glass,0,.3,.21,.3,.11,.07);                          // goggles up
  B(head,MAT.boot,0,.3,.05,.4,.05,.34);
  B(head,accent,.2,.26,.1,.03,.09,.12);                           // side patch
  C(head,MAT.darkMetal,-.19,.05,.02,.05,.16,.05);                 // headset
  B(head,MAT.darkMetal,-.13,-.02,.14,.03,.03,.18,.4,.5,0);        // mic boom
  // arms (shoulder pivots) — posed holding weapon forward
  function arm(side){
    const sh=new THREE.Group(); sh.position.set(.32*side,.52,.02); torso.add(sh);
    C(sh,camo,0,-.17,0,.17,.36,.17);
    S(sh,camo,0,-.35,0,.15,.15,.15);
    const el=new THREE.Group(); el.position.y=-.36; sh.add(el);
    C(el,camo,0,-.15,0,.14,.32,.14);
    B(el,MAT.glove,0,-.36,.02,.13,.16,.15);                       // glove hand
    B(el,accent,0,-.24,.08,.15,.07,.03);
    return {sh,el};
  }
  const armL=arm(-1), armR=arm(1);
  armR.sh.rotation.set(-1.15,0,-.18); armR.el.rotation.x=-.5;
  armL.sh.rotation.set(-1.3,0,.42);  armL.el.rotation.x=-.35;
  // weapon in hands
  const weaponMount=new THREE.Group();
  weaponMount.position.set(.1,.34,.34); weaponMount.rotation.x=.04; torso.add(weaponMount);
  // legs (hip pivots)
  function leg(side){
    const hip=new THREE.Group(); hip.position.set(.14*side,-.08,0); hips.add(hip);
    C(hip,camo,0,-.22,0,.2,.46,.2);
    B(hip,vest,0,-.3,.11,.17,.2,.05);                             // knee pad
    const knee=new THREE.Group(); knee.position.y=-.46; hip.add(knee);
    C(knee,camo,0,-.2,0,.16,.42,.16);
    B(knee,MAT.boot,0,-.44,.06,.17,.13,.34);                      // boot
    B(knee,MAT.boot,0,-.36,-.03,.18,.16,.2);
    return {hip,knee};
  }
  const legL=leg(-1), legR=leg(1);
  root.traverse(m=>{ if(m.isMesh){ m.castShadow=true; m.receiveShadow=true; } });
  return { root, hips, torso, head, armL, armR, legL, legR, weaponMount,
           weaponKey:null, weaponMesh:null, phase:Math.random()*6, deathT:0, hitT:0 };
}
function setWeapon(ent,key){
  if(ent.weaponKey===key) return;
  if(ent.weaponMesh) ent.weaponMount.remove(ent.weaponMesh);
  ent.weaponKey=key; ent.weaponMesh=buildWeapon(key);
  ent.weaponMount.add(ent.weaponMesh);
}

// ---------- zombie ----------
function buildZombie(giant, seed){
  const skin=seed%2?MAT.zombieSkin:MAT.zombieSkin2;
  const cloth=MAT.torn[seed%MAT.torn.length];
  const root=new THREE.Group();
  const hips=new THREE.Group(); hips.position.y=.95; root.add(hips);
  B(hips,cloth,0,.02,0,.4,.26,.26);
  const torso=new THREE.Group(); torso.position.y=.14; hips.add(torso);
  torso.rotation.x=.22;
  B(torso,cloth,0,.3,0,.5,.58,.3);
  B(torso,MAT.red,.12,.38,.16,.2,.26,.03,0,0,.4);                 // torn wound patch (dark red cloth)
  B(torso,skin,-.16,.12,.16,.14,.2,.03,0,0,-.3);
  if(seed%3===0){ B(torso,MAT.vest,0,.3,.17,.44,.44,.08); }       // undead soldier vest
  const head=new THREE.Group(); head.position.y=.7; torso.add(head);
  head.rotation.z=.28; head.rotation.x=.18;
  S(head,skin,0,.12,0,.34,.4,.36);
  B(head,MAT.boot,0,-.05,.15,.18,.1,.08);                         // open jaw
  const e1=S(head,MAT.eyeGlow,-.08,.18,.16,.07,.07,.05), e2=S(head,MAT.eyeGlow,.08,.18,.16,.07,.07,.05);
  e1.castShadow=e2.castShadow=false;
  if(seed%3===0){ S(head,camoMats[seed%camoMats.length],0,.26,-.03,.44,.3,.46); } // helmet remnant
  else B(head,MAT.boot,0,.3,-.04,.3,.14,.3,.3,0,.2);              // hair clump
  function arm(side){
    const sh=new THREE.Group(); sh.position.set(.32*side,.5,.02); torso.add(sh);
    C(sh,cloth,0,-.16,0,.16,.34,.16);
    const el=new THREE.Group(); el.position.y=-.34; sh.add(el);
    C(el,skin,0,-.16,0,.13,.34,.13);
    B(el,skin,0,-.38,.03,.14,.14,.17);
    for(let i=0;i<3;i++) B(el,skin,-.05+i*.05,-.46,.1,.035,.1,.09,.5,0,0); // claws
    sh.rotation.x=-1.35+ (side>0?.18:-.12); el.rotation.x=-.15;
    return {sh,el};
  }
  const armL=arm(-1), armR=arm(1);
  function leg(side){
    const hip=new THREE.Group(); hip.position.set(.14*side,-.08,0); hips.add(hip);
    C(hip,cloth,0,-.22,0,.19,.46,.19);
    const knee=new THREE.Group(); knee.position.y=-.46; hip.add(knee);
    C(knee,side>0?skin:cloth,0,-.2,0,.15,.42,.15);
    B(knee,MAT.boot,0,-.44,.06,.16,.12,.32);
    return {hip,knee};
  }
  const legL=leg(-1), legR=leg(1);
  if(giant){
    root.scale.setScalar(2.25);
    for(let i=0;i<5;i++) part(torso,GEO.cone,MAT.boot,-.2+i*.1,.62,-.16,.14,.5,.14,-.5,0,(i-2)*.22);
    S(torso,skin,-.36,.55,0,.34,.34,.34); S(torso,skin,.36,.55,0,.34,.34,.34);
    B(torso,MAT.red,0,.3,.19,.34,.4,.04,0,0,.2);
  }
  root.traverse(m=>{ if(m.isMesh){ m.castShadow=true; m.receiveShadow=true; } });
  return { root, hips, torso, head, armL, armR, legL, legR,
           weaponMount:new THREE.Group(), weaponKey:'none', phase:Math.random()*6, deathT:0, hitT:0 };
}

// ---------- name + hp labels ----------
function makeLabel(name,color){
  const c=document.createElement('canvas'); c.width=256; c.height=80;
  const g=c.getContext('2d');
  g.font='900 34px Tahoma, Arial'; g.textAlign='center';
  g.lineWidth=7; g.strokeStyle='rgba(0,0,0,.85)';
  g.strokeText(name,128,36); g.fillStyle=color||'#fff'; g.fillText(name,128,36);
  g.fillStyle='rgba(0,0,0,.65)'; g.fillRect(48,48,160,15);
  const tex=new THREE.CanvasTexture(c);
  const spr=new THREE.Sprite(new THREE.SpriteMaterial({map:tex,transparent:true,depthWrite:false}));
  spr.scale.set(2.3,.72,1); spr.position.y=2.35;
  const hpC=document.createElement('canvas'); hpC.width=160; hpC.height=15;
  const hpTex=new THREE.CanvasTexture(hpC);
  const hpSpr=new THREE.Sprite(new THREE.SpriteMaterial({map:hpTex,transparent:true,depthWrite:false}));
  hpSpr.scale.set(1.44,.135,1); hpSpr.position.y=2.35-.42;
  const grp=new THREE.Group(); grp.add(spr); grp.add(hpSpr);
  return { grp, hpC, hpTex, lastHp:-1 };
}
function drawHp(label,frac){
  const v=Math.round(frac*40); if(v===label.lastHp) return; label.lastHp=v;
  const g=label.hpC.getContext('2d');
  g.clearRect(0,0,160,15);
  g.fillStyle=frac>.35?'#75f94c':'#e93323';
  g.fillRect(0,0,160*clamp(frac,0,1),15);
  label.hpTex.needsUpdate=true;
}

// ---------- effects ----------
const fxGroup=new THREE.Group(); scene.add(fxGroup);
const PMAX=900;
const pGeo=new THREE.BufferGeometry();
const pPos=new Float32Array(PMAX*3), pCol=new Float32Array(PMAX*3);
const pVel=new Float32Array(PMAX*3), pLife=new Float32Array(PMAX);
pGeo.setAttribute('position',new THREE.BufferAttribute(pPos,3));
pGeo.setAttribute('color',new THREE.BufferAttribute(pCol,3));
const points=new THREE.Points(pGeo,new THREE.PointsMaterial({size:.16,vertexColors:true,transparent:true,opacity:.95,depthWrite:false}));
points.frustumCulled=false; fxGroup.add(points);
let pCursor=0;
const _c=new THREE.Color();
function burst(x,y,z,color,count,speed,up,life){
  count=Math.min(count,Math.round(Q[quality].particles/6));
  _c.set(color);
  for(let i=0;i<count;i++){
    const j=pCursor; pCursor=(pCursor+1)%PMAX;
    pPos[j*3]=x; pPos[j*3+1]=y; pPos[j*3+2]=z;
    const a=Math.random()*Math.PI*2, r=Math.random()*speed;
    pVel[j*3]=Math.cos(a)*r; pVel[j*3+1]=Math.random()*up; pVel[j*3+2]=Math.sin(a)*r;
    const v=.75+Math.random()*.45;
    pCol[j*3]=_c.r*v; pCol[j*3+1]=_c.g*v; pCol[j*3+2]=_c.b*v;
    pLife[j]=life*(.5+Math.random()*.8);
  }
}
function tickParticles(dt){
  for(let j=0;j<PMAX;j++){
    if(pLife[j]<=0){ pPos[j*3+1]=-50; continue; }
    pLife[j]-=dt;
    pVel[j*3+1]-=7*dt;
    pPos[j*3]+=pVel[j*3]*dt; pPos[j*3+1]+=pVel[j*3+1]*dt; pPos[j*3+2]+=pVel[j*3+2]*dt;
    if(pPos[j*3+1]<.05){ pPos[j*3+1]=.05; pVel[j*3+1]*=-.35; }
  }
  pGeo.attributes.position.needsUpdate=true;
  pGeo.attributes.color.needsUpdate=true;
}
// muzzle flash light + sprite
const flashLight=new THREE.PointLight(0xffb347,0,16,2); scene.add(flashLight);
const flashSpr=new THREE.Sprite(new THREE.SpriteMaterial({map:glowTex('#ffd76a'),transparent:true,depthWrite:false,blending:THREE.AdditiveBlending}));
flashSpr.scale.set(1.6,1.6,1); flashSpr.visible=false; scene.add(flashSpr);
let flashT=0;
function muzzle(x,y,z,big){
  flashLight.position.set(x,y,z); flashLight.intensity=big?3.2:2.2;
  flashSpr.position.set(x,y,z); flashSpr.visible=true;
  flashSpr.scale.setScalar(big?2.6:1.5); flashT=.05;
  burst(x,y,z,0xffc45c,5,2.2,1.2,.22);
}
// tracers
const tracerPool=[];
for(let i=0;i<70;i++){
  const m=new THREE.Mesh(GEO.box,new THREE.MeshBasicMaterial({color:0xffe66d,transparent:true,opacity:.95,blending:THREE.AdditiveBlending,depthWrite:false}));
  m.scale.set(.045,.045,1.15); m.visible=false; fxGroup.add(m); tracerPool.push(m);
}
// shell casings
const casingPool=[];
for(let i=0;i<26;i++){
  const m=new THREE.Mesh(GEO.cyl,new THREE.MeshStandardMaterial({color:0xd9a83c,metalness:.8,roughness:.35}));
  m.scale.set(.035,.09,.035); m.visible=false; m.userData={vx:0,vy:0,vz:0,life:0,spin:0};
  fxGroup.add(m); casingPool.push(m);
}
let casingIdx=0;
function ejectCasing(x,y,z,angle){
  const m=casingPool[casingIdx++%casingPool.length];
  m.position.set(x,y,z); m.visible=true;
  const side=angle+Math.PI/2;
  m.userData={vx:Math.cos(side)*rnd(1.4,2.2),vy:rnd(2.2,3.1),vz:Math.sin(side)*rnd(1.4,2.2),life:.9,spin:rnd(9,16)};
}
function tickCasings(dt){
  for(const m of casingPool){
    if(!m.visible) continue;
    const u=m.userData; u.life-=dt; if(u.life<=0){ m.visible=false; continue; }
    u.vy-=11*dt;
    m.position.x+=u.vx*dt; m.position.y+=u.vy*dt; m.position.z+=u.vz*dt;
    if(m.position.y<.05){ m.position.y=.05; u.vy*=-.4; u.vx*=.6; u.vz*=.6; }
    m.rotation.x+=u.spin*dt; m.rotation.z+=u.spin*.7*dt;
  }
}

// ---------- entity sync + animation ----------
const entities=new Map();
let demoGroup=null;
function hashStr(s){ let h=0; for(let i=0;i<s.length;i++) h=(h*31+s.charCodeAt(i))|0; return Math.abs(h); }
function getEnt(kind,e){
  const key=kind+':'+e.id;
  let rec=entities.get(key);
  if(!rec){
    const seed=hashStr(String(e.id)+kind);
    let ent;
    if(kind==='zombie') ent=buildZombie(!!e.giant,seed);
    else ent=buildSoldier({camo:seed%6,skin:seed%4,color:e.color});
    ent.root.position.set(W2X(e.x),0,W2Z(e.y));
    scene.add(ent.root);
    let label=null;
    if(kind!=='zombie' || e.giant){
      label=makeLabel(kind==='zombie'?'👹 العملاق':(e.name||''), e.color||'#fff');
      if(e.giant) label.grp.position.y=2.6;
      if(e.id===myId){ label.grp.scale.setScalar(.6); label.grp.position.y=.55; }
      ent.root.add(label.grp);
    }
    rec={ent,label,kind,px:e.x,py:e.y,angle:e.angle||0,speed:0,prevHp:e.hp,seen:performance.now()};
    entities.set(key,rec);
  }
  rec.seen=performance.now();
  return rec;
}
function animateEnt(rec,e,dt,now){
  const ent=rec.ent;
  const isMe = e.id===myId;
  const tx=isMe?myPos.x:e.x, ty=isMe?myPos.y:e.y;
  const dx=tx-rec.px, dy=ty-rec.py;
  const instSpeed=dt>0?Math.hypot(dx,dy)/dt:0;
  rec.speed=lerp(rec.speed,Math.min(instSpeed,420),.25);
  rec.px=lerp(rec.px,tx,isMe?1:.45); rec.py=lerp(rec.py,ty,isMe?1:.45);
  const targetAngle=isMe?myAngle:(e.angle||0);
  rec.angle=angLerp(rec.angle,targetAngle,isMe?.5:.3);
  const dead=!!e.dead, down=!!e.down;
  ent.deathT=clamp(ent.deathT+((dead||down)?dt*2.4:-dt*3),0,1);
  const jumpY=isMe?playerJumpY:0;
  ent.root.position.set(W2X(rec.px),jumpY,W2Z(rec.py));
  ent.root.rotation.y=Math.atan2(Math.cos(rec.angle),Math.sin(rec.angle));
  const sp=rec.speed/10;                       // world units / s
  const runF=clamp(sp/9,0,1.6);
  ent.phase+=dt*(rec.kind==='zombie'?4.2:9.5)*clamp(runF,.0,1.5)*(sp>.4?1:0);
  const ph=ent.phase, sw=Math.sin(ph)*.75*clamp(runF,0,1.2);
  const idle=Math.sin(now*.002+ph)*.03;
  if(ent.deathT>0){
    ent.root.rotation.x=-Math.PI/2*ent.deathT*.92;
    ent.root.position.y=jumpY+.25*ent.deathT;
  } else ent.root.rotation.x=0;
  ent.hips.position.y=(rec.kind==='zombie'?.92:.98)+Math.abs(Math.cos(ph))*.07*clamp(runF,0,1.2)+idle*.4;
  ent.hips.rotation.z=Math.sin(ph)*.06*clamp(runF,0,1);
  ent.torso.rotation.y=Math.sin(ph)*.09*clamp(runF,0,1);
  ent.torso.rotation.x=(rec.kind==='zombie'?.22:.1)+runF*.1+(e.reloading?-.12:0);
  ent.legL.hip.rotation.x=sw; ent.legR.hip.rotation.x=-sw;
  ent.legL.knee.rotation.x=Math.max(0,-Math.cos(ph))*.95*clamp(runF,0,1.2);
  ent.legR.knee.rotation.x=Math.max(0,Math.cos(ph))*.95*clamp(runF,0,1.2);
  if(rec.kind==='zombie'){
    const reach=Math.sin(now*.003+ph)*.16;
    ent.armL.sh.rotation.x=-1.35+reach; ent.armR.sh.rotation.x=-1.18-reach;
    ent.armL.el.rotation.x=-.15+reach*.5; ent.armR.el.rotation.x=-.3-reach*.5;
    ent.head.rotation.z=.28+Math.sin(now*.0016+ph)*.12;
  } else {
    const recoil=(isMe&&firing)?Math.sin(now*.09)*.05:0;
    const reloadDip=e.reloading?Math.sin(now*.012)*.35:0;
    ent.armR.sh.rotation.set(-1.15+recoil+reloadDip*.5,0,-.18);
    ent.armR.el.rotation.x=-.5+reloadDip;
    ent.armL.sh.rotation.set(-1.3+recoil*.6,0,.42);
    ent.armL.el.rotation.x=-.35+reloadDip*1.4;
    ent.head.rotation.y=Math.sin(now*.0007+ph)*.06;
    if(e.weapon) setWeapon(ent,e.weapon);
    if(ent.weaponMesh&&ent.weaponMesh.userData.spin&&firing&&isMe) ent.weaponMesh.rotation.z+=dt*22;
  }
  if(rec.label) drawHp(rec.label,(e.hp||0)/(e.maxHp||100));
  // hit feedback
  if(e.hp<rec.prevHp-0.5 && !dead){
    burst(W2X(rec.px),1.35,W2Z(rec.py),rec.kind==='zombie'?0x8fd45c:0xffd76a,10,2.6,2.4,.5);
    ent.hitT=.12;
  }
  if(e.hp<=0&&rec.prevHp>0){
    burst(W2X(rec.px),1.2,W2Z(rec.py),rec.kind==='zombie'?0x6fae3f:0xffb347,e.giant?70:26,e.giant?7:4.4,5,.9);
    if(e.giant){ flashLight.position.set(W2X(rec.px),2.5,W2Z(rec.py)); flashLight.intensity=4; shake=Math.max(shake,10); }
  }
  rec.prevHp=e.hp;
  const flash=ent.hitT>0; ent.hitT-=dt;
  ent.root.scale.setScalar((e.giant?2.25:1)*(flash?1.045:1));
}
function syncEntities(dt,now){
  if(!snap) return;
  const aliveKeys=new Set();
  const add=(kind,e)=>{ const rec=getEnt(kind,e); aliveKeys.add(kind+':'+e.id); animateEnt(rec,e,dt,now); };
  (snap.zombies||[]).forEach(z=>add('zombie',z));
  (snap.bots||[]).forEach(b=>add('bot',b));
  (snap.players||[]).forEach(p=>add('player',p));
  for(const [key,rec] of entities){
    if(!aliveKeys.has(key)){ scene.remove(rec.ent.root); entities.delete(key); }
  }
  // tracers
  const bullets=snap.bullets||[];
  tracerPool.forEach((m,i)=>{
    const b=bullets[i];
    if(!b){ m.visible=false; return; }
    m.visible=true;
    m.position.set(W2X(b.x),1.32,W2Z(b.y));
    m.rotation.y=Math.atan2(b.vx,b.vy);
    m.material.color.set(b.team==='bot'?0xff7a5c:0xffe66d);
  });
  // impact sparks where bullets vanished
  if(prevBullets.length>bullets.length){
    for(const pb of prevBullets){
      const still=bullets.some(b=>Math.abs(b.x-pb.x)<46&&Math.abs(b.y-pb.y)<46);
      if(!still&&Math.random()<.7) burst(W2X(pb.x),1.3,W2Z(pb.y),0xffc45c,4,1.8,1.8,.3);
    }
  }
  prevBullets=bullets.map(b=>({x:b.x,y:b.y}));
}
let prevBullets=[];

// ---------- controls + camera ----------
let camYaw=-Math.PI/2, camPitch=.34, aiming=false, sprinting=false;
let playerJumpY=0, jumpVy=0, grounded=true, reloadQueued=false, wasInGame=false;
let lastAmmo=-1, menuT=0;
const lookPointers=new Map();
renderer.domElement.addEventListener('pointerdown',e=>{
  if(!inGame) return;
  if(e.pointerType==='mouse'){
    if(document.pointerLockElement===renderer.domElement){ firing=true; }
    else if(!isTouch){ renderer.domElement.requestPointerLock&&renderer.domElement.requestPointerLock(); }
  } else lookPointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
});
addEventListener('pointermove',e=>{
  if(!inGame) return;
  if(document.pointerLockElement===renderer.domElement){
    camYaw+=e.movementX*.0026; camPitch=clamp(camPitch+e.movementY*.0022,-.28,.95);
  } else if(lookPointers.has(e.pointerId)){
    const p=lookPointers.get(e.pointerId);
    camYaw+=(e.clientX-p.x)*.0075; camPitch=clamp(camPitch+(e.clientY-p.y)*.005,-.28,.95);
    p.x=e.clientX; p.y=e.clientY;
  }
});
const endLook=e=>{ lookPointers.delete(e.pointerId);
  if(e.pointerType==='mouse'&&document.pointerLockElement===renderer.domElement&&!fireHeld) firing=false; };
addEventListener('pointerup',endLook); addEventListener('pointercancel',endLook);
renderer.domElement.addEventListener('contextmenu',e=>e.preventDefault());
addEventListener('mousedown',e=>{ if(inGame&&e.button===2) aiming=true; });
addEventListener('mouseup',e=>{ if(e.button===2) aiming=false; });
addEventListener('keydown',e=>{
  const k=e.key.toLowerCase();
  if(k==='shift') sprinting=true;
  if(!inGame) return;
  if(k===' '){ e.preventDefault(); doJump(); }
  if(k==='r') doReload();
  if(k==='q'||k==='tab'){ e.preventDefault(); const b=document.getElementById('swapBtn'); b&&b.click(); }
  if(k>='1'&&k<='6'){ const w=WEAPONS[+k-1]; if(w&&save.owned.includes(w.key)){ save.weapon=w.key; persist(); if(!solo.active) sendState(true); } }
});
addEventListener('keyup',e=>{ if(e.key.toLowerCase()==='shift') sprinting=false; });
function doJump(){ if(grounded&&inGame){ grounded=false; jumpVy=6.4; beep(340,.07,'sine',.03); } }
function doReload(){
  if(!inGame) return;
  if(solo.active){ const m=snap&&snap.players[0];
    if(m&&!m.dead&&m.ammo<WSTATS[m.weapon].mag&&performance.now()>=m.reloadingUntil)
      m.reloadingUntil=performance.now()+WSTATS[m.weapon].reload;
  } else { reloadQueued=true; window.__reloadQueued=true; sendState(true); }
  beep(240,.09,'square',.04);
}
function bindHold(id,on,off){
  const el=document.getElementById(id); if(!el) return;
  el.addEventListener('pointerdown',e=>{ e.preventDefault(); e.stopPropagation(); on(); });
  el.addEventListener('pointerup',e=>{ e.stopPropagation(); off&&off(); });
  el.addEventListener('pointercancel',()=>off&&off());
  el.addEventListener('pointerleave',()=>off&&off());
}
bindHold('jumpBtn',doJump);
bindHold('reloadBtn',doReload);
bindHold('aimBtn',()=>aiming=true,()=>aiming=false);
const qSel=document.getElementById('qualitySel');
if(qSel){ qSel.value=quality;
  qSel.onchange=()=>{ quality=qSel.value; save.quality=quality; persist(); applyQuality(); beep(760,.07,'square'); }; }

function updatePlayer(dt){
  const m=me(); if(!m) return;
  if(!grounded){
    playerJumpY+=jumpVy*dt; jumpVy-=17*dt;
    if(playerJumpY<=0){ playerJumpY=0; grounded=true; jumpVy=0;
      burst(W2X(myPos.x),.15,W2Z(myPos.y),0xcbb98a,7,1.6,.8,.4); }
  }
  if(m.dead) return;
  let fwd=-joyVec.y, strafe=joyVec.x;
  if(keys['w']||keys['arrowup']) fwd+=1;
  if(keys['s']||keys['arrowdown']) fwd-=1;
  if(keys['a']||keys['arrowleft']) strafe-=1;
  if(keys['d']||keys['arrowright']) strafe+=1;
  const len=Math.hypot(fwd,strafe);
  const sprint=sprinting||len>.92;
  if(len>.1){
    const sp=245*(sprint?1.38:1)*(aiming?.52:1)*Math.min(1,len);
    const fx=Math.cos(camYaw), fy=Math.sin(camYaw);
    const rx=-Math.sin(camYaw), ry=Math.cos(camYaw);
    myPos.x+=(fx*fwd+rx*strafe)/len*sp*dt*Math.min(1,len)* (len>1?1:1);
    myPos.y+=(fy*fwd+ry*strafe)/len*sp*dt*Math.min(1,len);
    myPos.x=clamp(myPos.x,18,WORLD.w-18); myPos.y=clamp(myPos.y,18,WORLD.h-18);
    collideLocal(myPos,18);
    if(Math.random()<dt*(sprint?7:4.5))
      burst(W2X(myPos.x),.12,W2Z(myPos.y),0xcbb98a,2,.7,.7,.45);
  }
  myAngle=camYaw;
  // soft aim assist: bend shot toward enemy near crosshair
  if(firing){
    const enemy=nearestEnemy();
    if(enemy){
      const want=Math.atan2(enemy.y-myPos.y,enemy.x-myPos.x);
      let d=(want-camYaw)%(Math.PI*2); if(d>Math.PI)d-=Math.PI*2; if(d<-Math.PI)d+=Math.PI*2;
      if(Math.abs(d)<.24) myAngle=camYaw+d*.82;
    }
    if(m.ammo!==lastAmmo&&lastAmmo>=0&&m.ammo<lastAmmo){
      const gx=W2X(myPos.x)+Math.cos(myAngle)*1.15, gz=W2Z(myPos.y)+Math.sin(myAngle)*1.15;
      muzzle(gx,1.42+playerJumpY,gz,save.weapon==='shotgun'||save.weapon==='sniper');
      ejectCasing(W2X(myPos.x),1.45+playerJumpY,W2Z(myPos.y),myAngle);
      shake=Math.max(shake,save.weapon==='sniper'||save.weapon==='shotgun'?5:1.6);
      beep(save.weapon==='shotgun'?150:save.weapon==='sniper'?110:480,.05,'square',.028);
    }
  }
  lastAmmo=m.ammo;
  if(m.hp<prevHp){ shake=Math.max(shake,8); beep(140,.15,'sawtooth',.08);
    const v=document.getElementById('dmgVin'); if(v){ v.style.opacity=.85; setTimeout(()=>v.style.opacity=0,160); } }
  prevHp=m.hp;
}
function updateCamera(dt,now){
  const px=W2X(myPos.x), pz=W2Z(myPos.y);
  const dist=aiming?3.6:6.4, shoulder=aiming?.85:1.15;
  const fx=Math.cos(camYaw), fz=Math.sin(camYaw);
  const rx=-Math.sin(camYaw), rz=Math.cos(camYaw);
  const camH=2.1+Math.sin(camPitch)*dist;
  const back=Math.cos(camPitch)*dist;
  let cx=px-fx*back+rx*shoulder, cz=pz-fz*back+rz*shoulder;
  let cy=camH+playerJumpY*.75;
  cy=Math.max(cy,.7);
  camera3.position.lerp(new THREE.Vector3(cx,cy,cz),inGame?.5:1);
  if(shake>0){ camera3.position.x+=(Math.random()-.5)*shake*.02;
    camera3.position.y+=(Math.random()-.5)*shake*.02; shake*=.86; if(shake<.4)shake=0; }
  camera3.lookAt(px+fx*7,1.55+playerJumpY*.8-Math.tan(camPitch)*2.2,pz+fz*7);
  const targetFov=aiming?(save.weapon==='sniper'?30:44):58;
  if(Math.abs(camera3.fov-targetFov)>.2){ camera3.fov=lerp(camera3.fov,targetFov,.18); camera3.updateProjectionMatrix(); }
  sun.position.set(px+45,70,pz+25); sun.target.position.set(px,0,pz);
}

// ---------- HUD + minimap ----------
const mmCtx=document.getElementById('minimap').getContext('2d');
function updateHud(){
  if(!snap) return;
  const m=me();
  if(m){
    $('hpPill').textContent='❤️ '+m.hp;
    $('hpFill').style.width=Math.max(0,m.hp/m.maxHp*100)+'%';
    $('scorePill').textContent='⭐ '+m.score+'   🪙 '+save.coins;
    const w=WEAPONS.find(x=>x.key===m.weapon);
    $('ammoPill').textContent=(w?w.icon+' '+w.name+' ':'')+(m.reloading?'بيعمّر…':m.ammo+' / ∞');
    $('deadMsg').style.display=m.dead?'flex':'none';
    if(m.dead) $('deadMsg').textContent=solo.active&&solo.mode==='zombie'
      ?'وقعت! زميلك جاي ينقذك…':'متّ! هترجع بعد ثواني…';
    const ch=document.getElementById('crosshair');
    if(ch) ch.style.display=m.dead?'none':'block';
  }
  if(snap.mode==='zombie') $('wavePill').textContent='🧟 الموجة '+Math.max(1,snap.wave)+' — باقي '+snap.zombies.length;
  else { const left=Math.max(0,Math.ceil((snap.endsAt-Date.now())/1000));
    $('wavePill').textContent='⏱️ '+Math.floor(left/60)+':'+String(left%60).padStart(2,'0'); }
  const mm=mmCtx; mm.clearRect(0,0,128,96);
  mm.fillStyle='rgba(24,38,26,.92)'; mm.fillRect(0,0,128,96);
  const sx=128/WORLD.w, sy=96/WORLD.h;
  mm.fillStyle='#8a6b42';
  for(const o of OBSTACLES) mm.fillRect(o.x*sx,o.y*sy,o.w*sx,o.h*sy);
  mm.fillStyle='#75f94c';
  for(const z of snap.zombies){ mm.beginPath(); mm.arc(z.x*sx,z.y*sy,z.giant?4:2,0,7); mm.fill(); }
  mm.fillStyle='#ff5a4e';
  for(const b of snap.bots) if(!b.dead){ mm.beginPath(); mm.arc(b.x*sx,b.y*sy,3,0,7); mm.fill(); }
  for(const p of snap.players){
    mm.fillStyle=p.id===myId?'#ffdd46':'#53b5f9';
    mm.beginPath(); mm.arc((p.id===myId?myPos.x:p.x)*sx,(p.id===myId?myPos.y:p.y)*sy,3.5,0,7); mm.fill();
  }
  // view cone
  mm.strokeStyle='rgba(255,221,70,.8)'; mm.lineWidth=2;
  mm.beginPath(); mm.moveTo(myPos.x*sx,myPos.y*sy);
  mm.lineTo((myPos.x+Math.cos(camYaw)*130)*sx,(myPos.y+Math.sin(camYaw)*130)*sy); mm.stroke();
}

// ---------- menu demo scene ----------
function buildDemo(){
  demoGroup=new THREE.Group(); scene.add(demoGroup);
  const spots=[[-3,4,.5,'rifle',0],[2.5,5.5,-.4,'sniper',1],[-7,8,1.1,'smg',3],[7,9,-1,'minigun',4],[0,11,3.1,'shotgun',2]];
  demoGroup.userData.ents=[];
  for(const [x,z,a,w,c] of spots){
    const ent=buildSoldier({camo:c,skin:c%4,color:'#ffd23f'});
    ent.root.position.set(x,0,z); ent.root.rotation.y=Math.atan2(Math.cos(a),Math.sin(a));
    setWeapon(ent,w); demoGroup.add(ent.root);
    demoGroup.userData.ents.push({ent,rec:{kind:'player',speed:0,angle:a,px:800+x*10,py:600+z*10,prevHp:100,label:null},
      e:{id:'demo'+x,x:800+x*10,y:600+z*10,angle:a,hp:100,maxHp:100,weapon:w}});
  }
  for(const [x,z] of [[-11,-4],[12,-7],[4,-13]]){
    const ent=buildZombie(x===4,x+20);
    ent.root.position.set(x,0,z); ent.root.rotation.y=rnd(0,6);
    demoGroup.add(ent.root);
    demoGroup.userData.ents.push({ent,rec:{kind:'zombie',speed:60,angle:0,px:800+x*10,py:600+z*10,prevHp:100,label:null},
      e:{id:'demoz'+x,x:800+x*10,y:600+z*10,angle:0,hp:100,maxHp:100,giant:x===4}});
  }
}

// ---------- main loop ----------
let lastT3=performance.now(), loopRunning=false;
function loop3(t){
  requestAnimationFrame(loop3);
  const dt=Math.min(.05,(t-lastT3)/1000)||.016; lastT3=t;
  const now=performance.now();
  const gameVisible=document.getElementById('game').style.display==='block';
  if(inGame&&!wasInGame){
    camYaw=myAngle||-Math.PI/2; camPitch=.34; lastAmmo=-1; prevBullets=[];
    if(demoGroup) demoGroup.visible=false;
  }
  wasInGame=inGame;
  if(gameVisible&&snap){
    if(demoGroup) demoGroup.visible=false;
    if(inGame){ updatePlayer(dt); if(solo.active) tickSolo(dt); else sendState(false); }
    syncEntities(dt,now);
    updateCamera(dt,now);
    updateHud();
  } else {
    if(demoGroup){
      demoGroup.visible=true;
      menuT+=dt;
      const a=menuT*.14;
      camera3.position.set(Math.cos(a)*16,5.6+Math.sin(menuT*.3)*1.3,Math.sin(a)*16+7);
      camera3.lookAt(0,1.6,2);
      if(camera3.fov!==55){ camera3.fov=55; camera3.updateProjectionMatrix(); }
      for(const d of demoGroup.userData.ents){
        const keep={x:d.ent.root.position.x,y:d.ent.root.position.y,z:d.ent.root.position.z,ry:d.ent.root.rotation.y};
        animateEnt(Object.assign(d.rec,{ent:d.ent}),d.e,dt,now);
        d.ent.root.position.set(keep.x,keep.y,keep.z); d.ent.root.rotation.y=keep.ry;
      }
    }
  }
  for(const cl of clouds){ cl.position.x+=dt*1.1; if(cl.position.x>220) cl.position.x=-220; }
  tickParticles(dt); tickCasings(dt);
  if(flashT>0){ flashT-=dt; if(flashT<=0){ flashSpr.visible=false; flashLight.intensity=0; } }
  renderer.render(scene,camera3);
}
// take over from the old 2D loop/draw
window.loop=function(){ if(!loopRunning){ loopRunning=true; requestAnimationFrame(loop3); } };
window.draw=function(){};
buildMap();
buildDemo();
applyQuality();
resize3();
loopRunning=true;
requestAnimationFrame(loop3);
window.__g3d={renderer,scene,camera3,entities,setQuality(q){quality=q;applyQuality();},get quality(){return quality;}};
})();
