// Squad Warfare 3D engine — third-person shooter renderer + controls.
// Simulation (rooms, solo bots, zombies, bullets) lives in index.html and
// on the server; this file renders that state in full 3D with detailed
// procedural soldiers, weapons and a war map. No external model files.
'use strict';
(function(){
const W2X = x => (x - 1200) / 10, W2Z = y => (y - 900) / 10;
const hToY = h => !h?0:(Math.abs(h)>4?h/10:h); // heights may arrive in world px or 3D units
const _v1=(typeof THREE!=='undefined')?null:null;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v)), lerp=(a,b,t)=>a+(b-a)*t;
function angLerp(a,b,t){ let d=(b-a)%(Math.PI*2); if(d>Math.PI)d-=Math.PI*2; if(d<-Math.PI)d+=Math.PI*2; return a+d*t; }

// ---------- quality ----------
const isTouch = matchMedia('(pointer:coarse)').matches;
// Default is balanced/smooth; 'high' only when the user explicitly saved it.
let quality = (typeof save!=='undefined' && save.quality) || 'medium';
if(!['low','medium','high'].includes(quality)) quality='medium';
const Q = {
  low:    { pr:1,    shadow:0,    particles:90,  fog:85,  decor:.35, rain:220, view:70 },
  medium: { pr:1.35, shadow:1024, particles:220, fog:125, decor:.65, rain:450, view:105 },
  high:   { pr:1.8,  shadow:2048, particles:420, fog:165, decor:1,   rain:800, view:150 },
};
// Dynamic perf scaler: level 0 = full chosen quality, higher = progressively lighter.
// Steps down fast when FPS < 30, recovers slowly only when FPS is high & stable.
const perf = { level:0, fps:60, ema:16.7, lowT:0, highT:0, prMul:1, particleMul:1, viewMul:1, shadowOff:false };
function perfApply(){
  const q=Q[quality];
  perf.prMul   = [1,.85,.7,.55,.45][perf.level];
  perf.particleMul=[1,.8,.55,.35,.2][perf.level];
  perf.viewMul = [1,.9,.78,.65,.52][perf.level];
  perf.shadowOff = perf.level>=2 || q.shadow===0;
  renderer.setPixelRatio(Math.min(devicePixelRatio||1, q.pr*perf.prMul));
  const wantShadow=!perf.shadowOff;
  if(sun.castShadow!==wantShadow){ sun.castShadow=wantShadow; renderer.shadowMap.enabled=wantShadow;
    if(sun.shadow.map){ sun.shadow.map.dispose(); sun.shadow.map=null; }
    scene.traverse(o=>{ if(o.material) o.material.needsUpdate=true; }); }
  scene.fog.far=q.fog*perf.viewMul;
  if(typeof rainPoints!=='undefined' && rainPoints)
    rainPoints.geometry.setDrawRange(0, Math.floor(q.rain*perf.particleMul));
  if(typeof decorHigh!=='undefined' && decorHigh) decorHigh.visible = perf.level<1;
  if(typeof decorMid!=='undefined' && decorMid) decorMid.visible = perf.level<3;
}
function perfTick(dtRaw){
  if(dtRaw<=0||dtRaw>.25) return;
  perf.ema = perf.ema*.92 + (dtRaw*1000)*.08;
  perf.fps = 1000/Math.max(1,perf.ema);
  if(perf.fps<30){ perf.lowT+=dtRaw; perf.highT=0; }
  else if(perf.fps>55){ perf.highT+=dtRaw; perf.lowT=0; }
  else { perf.lowT=0; perf.highT=0; }
  if(perf.lowT>.7 && perf.level<4){ perf.level++; perf.lowT=0; perfApply(); }
  else if(perf.highT>6 && perf.level>0){ perf.level--; perf.highT=0; perfApply(); }
}

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias:true, powerPreference:'high-performance' });
renderer.domElement.id = 'cv3d';
renderer.domElement.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;display:block;touch-action:none;z-index:0';
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x87b5d9);
scene.fog = new THREE.Fog(0xa8c4dc, 45, Q[quality].fog);
const camera3 = new THREE.PerspectiveCamera(58, 1, .1, 420);
const _camTarget=new THREE.Vector3(), _projV=new THREE.Vector3();
const hemi = new THREE.HemisphereLight(0xcfe6ff, 0x5a4a33, .75); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffe3b3, 1.55);
sun.position.set(45, 70, 25); sun.castShadow = Q[quality].shadow>0;
sun.shadow.mapSize.set(Q[quality].shadow||512, Q[quality].shadow||512);
sun.shadow.camera.left=-58; sun.shadow.camera.right=58; sun.shadow.camera.top=46; sun.shadow.camera.bottom=-46;
sun.shadow.camera.far=220; sun.shadow.bias=-0.0006;
scene.add(sun); scene.add(sun.target);
const fill = new THREE.DirectionalLight(0x9fc4ff, .3); fill.position.set(-40,30,-50); scene.add(fill);
function applyQuality(){
  const q=Q[quality];
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  if (q.shadow) sun.shadow.mapSize.set(q.shadow,q.shadow);
  if (sun.shadow.map){ sun.shadow.map.dispose(); sun.shadow.map=null; }
  perfApply();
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
  sph: new THREE.SphereGeometry(.5,12,9),
  cyl: new THREE.CylinderGeometry(.5,.5,1,10),
  cone: new THREE.ConeGeometry(.5,1,10),
  octa: new THREE.OctahedronGeometry(.5),
  torus: new THREE.TorusGeometry(.55,.24,8,16),
  ring: new THREE.RingGeometry(.92,1,48),
  cylOpen: new THREE.CylinderGeometry(1,1,1,40,1,true),
};
const _matCache=new Map();
function colorMat(color,rough,metal,extra){
  const key=color+'|'+(rough||.9)+'|'+(metal||0)+'|'+(extra||'');
  let m=_matCache.get(key);
  if(!m){ m=new THREE.MeshStandardMaterial({color,roughness:rough==null?.9:rough,metalness:metal||0});
    _matCache.set(key,m); }
  return m;
}
function skinDef(id){
  try{ if(typeof SKINS!=='undefined' && Array.isArray(SKINS)){
    const f=SKINS.find(x=>x && (x.id===id || x.name===id)); if(f) return f; } }catch(e){}
  return null;
}
function textSprite(text,opts){
  opts=opts||{};
  const c=document.createElement('canvas'); c.width=512; c.height=128;
  const g=c.getContext('2d');
  if(opts.bg){ g.fillStyle=opts.bg; const r=34;
    g.beginPath(); g.moveTo(r,6); g.lineTo(512-r,6); g.quadraticCurveTo(506,6,506,r);
    g.lineTo(506,128-r); g.quadraticCurveTo(506,122,512-r,122); g.lineTo(r,122);
    g.quadraticCurveTo(6,122,6,128-r); g.lineTo(6,r); g.quadraticCurveTo(6,6,r,6); g.fill();
    g.lineWidth=5; g.strokeStyle=opts.border||'rgba(255,221,70,.9)'; g.stroke(); }
  g.font='900 '+(opts.size||62)+'px Tahoma, Arial'; g.textAlign='center'; g.textBaseline='middle';
  g.lineWidth=9; g.strokeStyle='rgba(0,0,0,.8)';
  g.strokeText(text,256,66); g.fillStyle=opts.color||'#fff'; g.fillText(text,256,66);
  const tex=new THREE.CanvasTexture(c);
  const spr=new THREE.Sprite(new THREE.SpriteMaterial({map:tex,transparent:true,depthWrite:false,opacity:opts.opacity==null?1:opts.opacity}));
  spr.scale.set(opts.w||16,(opts.w||16)/4,1);
  return spr;
}
const _iconCache=new Map();
function iconSprite(emoji){
  let tex=_iconCache.get(emoji);
  if(!tex){ const c=document.createElement('canvas'); c.width=c.height=128;
    const g=c.getContext('2d'); g.font='92px "Segoe UI Emoji", Tahoma'; g.textAlign='center'; g.textBaseline='middle';
    g.shadowColor='rgba(0,0,0,.7)'; g.shadowBlur=8; g.fillText(emoji,64,70);
    tex=new THREE.CanvasTexture(c); _iconCache.set(emoji,tex); }
  const spr=new THREE.Sprite(new THREE.SpriteMaterial({map:tex,transparent:true,depthWrite:false}));
  spr.scale.set(1.15,1.15,1); return spr;
}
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
const decorHigh=new THREE.Group(), decorMid=new THREE.Group();
mapGroup.add(decorMid); mapGroup.add(decorHigh);
let waterMesh=null; const streetGlows=[], smokePuffs=[];
function waterRect(){
  const w=(typeof window!=='undefined' && window.WATER) || null;
  if(w && w.w>0) return w;
  return {x:1680,y:1260,w:720,h:540}; // SE port water (default)
}
function inWater(x,y){ const w=waterRect(); return x>=w.x&&x<=w.x+w.w&&y>=w.y&&y<=w.y+w.h; }
function buildMap(){
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(240,180),
    new THREE.MeshStandardMaterial({map:groundTex,roughness:1}));
  ground.rotation.x=-Math.PI/2; ground.receiveShadow=true; mapGroup.add(ground);
  // quadrant zone overlays: city NE, factory NW, forest SW, port SE
  const quad=(x,z,color,op)=>{ const m=new THREE.Mesh(new THREE.PlaneGeometry(119,89),
    new THREE.MeshStandardMaterial({color,transparent:true,opacity:op,roughness:1,depthWrite:false}));
    m.rotation.x=-Math.PI/2; m.position.set(x,.02,z); m.receiveShadow=true; mapGroup.add(m); return m; };
  quad( 60,-45,0x6b7280,.38);   // مدينة
  quad(-60,-45,0x7a6a55,.42);   // مصنع
  quad(-60, 45,0x3f6b35,.45);   // غابة
  quad( 60, 45,0x9a8a68,.35);   // ميناء
  // roads: main cross + ring hints
  const roadMat=colorMat(0x3c3f44,1);
  const road=(x,z,w,d)=>{ const m=B(mapGroup,roadMat,x,.035,z,w,.07,d); m.castShadow=false; return m; };
  road(0,0,240,7); road(0,0,7,180); road(60,-45,110,5); road(-60,45,110,5); road(0,-45,5,90); road(0,45,5,90);
  // big floating Arabic zone signs
  const signs=[['🏙️ مدينة',60,-45,'#53b5f9'],['🏭 مصنع',-60,-45,'#ff9f43'],
               ['🌲 غابة',-60,45,'#75f94c'],['⚓ ميناء',60,45,'#4ecdc4']];
  for(const [t,x,z,col] of signs){
    const spr=textSprite(t,{w:30,size:58,color:'#ffffff',bg:'rgba(8,12,34,.55)',border:col,opacity:.94});
    spr.position.set(x,17,z); mapGroup.add(spr);
    const pole=C(decorMid,MAT.darkMetal,x,7,z,.35,14,.35); pole.castShadow=false;
  }
  // outer apron + distant dunes/hills
  const apron=new THREE.Mesh(new THREE.PlaneGeometry(900,900),
    new THREE.MeshStandardMaterial({color:0x8a7d58,roughness:1}));
  apron.rotation.x=-Math.PI/2; apron.position.y=-.08; apron.receiveShadow=true; mapGroup.add(apron);
  for(let i=0;i<16;i++){
    const a=i/16*Math.PI*2, d=rnd(210,320);
    const hill=S(mapGroup,new THREE.MeshStandardMaterial({color:i%2?0x7d7355:0x6d7a52,roughness:1}),
      Math.cos(a)*d,-4,Math.sin(a)*d*.8, rnd(60,120),rnd(16,34),rnd(50,90));
    hill.castShadow=false;
  }
  // perimeter wall with watch posts
  const wallMat=MAT.concrete;
  const mkWall=(x,z,w,d)=>{ const m=B(mapGroup,wallMat,x,1.6,z,w,3.2,d); B(mapGroup,MAT.darkMetal,x,3.35,z,w==.8?.9:w,.3,d==.8?.9:d); return m; };
  mkWall(0,-90,241,.8); mkWall(0,90,241,.8); mkWall(-120,0,.8,181); mkWall(120,0,.8,181);
  for(const [x,z] of [[-120,-90],[120,-90],[-120,90],[120,90],[0,-90],[0,90],[-120,0],[120,0]]){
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
      B(decorHigh,lit?MAT.glassDark:MAT.glass,wx,wy,z+d/2+.03,1.15,1.45,.06);
      B(decorHigh,lit?MAT.glass:MAT.glassDark,wx,wy,z-d/2-.03,1.15,1.45,.06);
      B(decorHigh,MAT.concrete,wx,wy-.85,z+d/2+.08,1.35,.14,.16);
    }
    B(mapGroup,MAT.wood,x,1.15,z+d/2+.05,1.25,2.3,.1);          // door
    B(mapGroup,MAT.sandbag,x-w/2+1,.45,z+d/2+1,2.6,.9,.8);      // sandbags at door
    B(mapGroup,MAT.sandbag,x+w/2-1,.45,z+d/2+1,2.6,.9,.8);
  });
  // crates, barrels, barriers, tires scattered (decor, near edges/corners)
  const decorSpots=[[-95,-65],[-88,58],[92,-62],[96,20],[-45,-72],[52,72],[-102,6],[104,-10],
    [-28,46],[30,-50],[-66,-28],[70,26],[12,66],[-12,-66],[80,-80],[-80,80],[38,12],[-38,-14]];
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
      for(let i=0;i<3;i++){ const t=part(mapGroup,GEO.torus,MAT.tire,x+2.2,.8+i*.48,z);
        t.rotation.x=Math.PI/2; } }
  }
  // wrecked armored vehicle
  const veh=new THREE.Group(); veh.position.set(-36,0,-20); veh.rotation.y=.7; mapGroup.add(veh);
  B(veh,new THREE.MeshStandardMaterial({color:0x55604a,roughness:.6,metalness:.4}),0,1.05,0,6.4,1.5,2.9);
  B(veh,new THREE.MeshStandardMaterial({color:0x4a5442,roughness:.6,metalness:.4}),-.4,2.15,0,3.6,1,2.6);
  C(veh,MAT.darkMetal,2.6,2.5,0,.34,4.6,.34,0,0,Math.PI/2.25);
  for(const [x,z] of [[-2.2,1.5],[2.2,1.5],[-2.2,-1.5],[2.2,-1.5]]){
    const w=C(veh,MAT.tire,x,.75,z,1.5,.6,1.5,Math.PI/2,0,0); C(veh,MAT.darkMetal,x,.75,z,.7,.66,.7,Math.PI/2,0,0); }
  B(veh,MAT.glassDark,.9,2.2,1.32,1.4,.6,.06); B(veh,MAT.glassDark,.9,2.2,-1.32,1.4,.6,.06);
  // palms / dead trees
  for(const [x,z] of [[-108,-76],[110,76],[-110,40],[108,-42],[40,82],[-42,-82],[86,58],[-86,-58]]){
    const tr=C(mapGroup,MAT.wood,x,2.6,z,.42,5.2,.42,0,0,rnd(-.08,.08));
    for(let i=0;i<7;i++){ const a=i/7*Math.PI*2;
      const leaf=B(mapGroup,new THREE.MeshStandardMaterial({color:0x4e7a3a,roughness:1}),
        x+Math.cos(a)*1.7,5.6,z+Math.sin(a)*1.7,3.6,.07,.7,Math.sin(a)*.5,-a,Math.cos(a)*.5); }
  }
  buildZoneDecor();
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

// ---------- zone decor: forest / factory / city / port ----------
function buildZoneDecor(){
  const dens=Q[quality].decor;
  const trunkMat=colorMat(0x5a4230,1), leafMats=[colorMat(0x3e6b32,1),colorMat(0x4e7a3a,1),colorMat(0x2f5a2c,1)];
  const rockMat=colorMat(0x7d7d82,1);
  // forest (SW): many trees + rocks, extra layer in decorHigh for perf culling
  const treeN=Math.round(95*dens);
  for(let i=0;i<treeN;i++){
    const x=rnd(-116,-8), z=rnd(8,86);
    if(Math.abs(z-45)<4||Math.abs(x+60)<3) continue; // keep paths clear-ish
    const parent=i%3===0?decorHigh:decorMid;
    const h=rnd(3.4,5.6);
    C(parent,trunkMat,x,h/2,z,.42,h,.42);
    if(i%2){ part(parent,GEO.cone,leafMats[i%3],x,h+1.5,z,rnd(2.6,3.8),rnd(3.4,4.8),rnd(2.6,3.8)).castShadow=false;
             part(parent,GEO.cone,leafMats[(i+1)%3],x,h+3,z,2,2.8,2).castShadow=false; }
    else { S(parent,leafMats[i%3],x,h+1.4,z,rnd(2.8,4),rnd(2.6,3.6),rnd(2.8,4)).castShadow=false;
           S(parent,leafMats[(i+2)%3],x+rnd(-1,1),h+2.6,z+rnd(-1,1),2,2,2).castShadow=false; }
  }
  for(let i=0;i<Math.round(26*dens);i++){
    const x=rnd(-116,-6), z=rnd(6,86), s=rnd(.8,2.4);
    const r=S(i%2?decorHigh:decorMid,rockMat,x,s*.32,z,s,s*.7,s*rnd(.7,1.1),0,rnd(0,3),0);
  }
  // factory (NW): chimneys with smoke puffs, pipes, tanks, warehouses at edges
  const chimMat=colorMat(0x8a5a4a,.95), pipeMat=colorMat(0x6e7a82,.5,.6), tankMat=colorMat(0x9aa4ac,.45,.6);
  for(const [x,z,h] of [[-104,-78,17],[-92,-82,13],[-112,-58,14]]){
    C(mapGroup,chimMat,x,h/2,z,2.6,h,2.6);
    C(mapGroup,MAT.red,x,h+.4,z,2.75,.9,2.75);
    for(let k=0;k<4;k++){ const puff=S(decorMid,new THREE.MeshBasicMaterial({color:0xd8dde2,transparent:true,opacity:.34-k*.06,depthWrite:false}),
      x+k*1.3,h+2+k*1.7,z+k*.5,2.4+k*1.3,1.8+k,2.4+k*1.3); puff.castShadow=false; smokePuffs.push(puff); }
  }
  for(let i=0;i<Math.round(7*dens)+3;i++){
    const x=rnd(-112,-16), z=rnd(-84,-14);
    if(i%2){ C(decorMid,tankMat,x,2.1,z,4.4,4.2,4.4); S(decorMid,tankMat,x,4.3,z,4.4,1.6,4.4);
             C(decorMid,pipeMat,x,5.4,z,.5,1.4,.5); }
    else { C(decorMid,pipeMat,x,1.1,z,.8,rnd(9,16),.8,0,0,Math.PI/2);
           C(decorMid,pipeMat,x,2.1,z+1.2,.6,rnd(8,13),.6,Math.PI/2,0,0); }
  }
  for(const [x,z,w,d] of [[-100,-34,20,11],[-30,-80,24,12],[-112,-16,13,16]]){
    B(mapGroup,colorMat(0x7a6a58,.95),x,3.4,z,w,6.8,d);
    B(mapGroup,colorMat(0x5a4a3c,.95),x,7.1,z,w+1,.6,d+1);
    for(let k=0;k<Math.floor(w/3.4);k++) B(decorMid,MAT.glassDark,x-w/2+2.4+k*3.4,4.4,z+d/2+.04,1.8,1.6,.07);
  }
  // city (NE): extra edge buildings + street lights with glow sprites (night)
  const cityMats=[colorMat(0xa08b6d,.95),colorMat(0x8d99a8,.95),colorMat(0xb59a78,.95),colorMat(0x7d8aa0,.95)];
  const citySpots=[[108,-78,14,16],[84,-84,16,12],[30,-84,15,12],[112,-34,13,20],[112,2-46,13,15],[20,-60,12,12],[96,-58,14,13]];
  citySpots.forEach(([x,z,w,d],i)=>{
    const h=rnd(10,19);
    B(i%2?decorMid:mapGroup,cityMats[i%4],x,h/2,z,w,h,d);
    B(decorMid,MAT.roof,x,h+.3,z,w+.8,.6,d+.8);
    const floors=Math.floor(h/3);
    for(let f=0;f<floors;f++) for(let k=0;k<Math.floor(w/2.6);k++){
      if((f+k+i)%3===0) continue;
      B(decorHigh,(f+k)%2?MAT.glass:MAT.glassDark,x-w/2+1.8+k*2.6,2+f*3,z+d/2+.04,1.25,1.6,.06);
    }
  });
  const lampGlowTex=glowTex('#ffd98a');
  const lampGlowMat=new THREE.SpriteMaterial({map:lampGlowTex,transparent:true,opacity:0,depthWrite:false,blending:THREE.AdditiveBlending});
  streetGlows.sharedMat=lampGlowMat;
  const lampSpots=[];
  for(let x=-105;x<=105;x+=21){ lampSpots.push([x,-4.6],[x,4.6]); }
  for(let z=-75;z<=75;z+=25){ lampSpots.push([-4.6,z],[4.6,z]); }
  for(let x=18;x<=108;x+=22) lampSpots.push([x,-49.5]);
  lampSpots.forEach(([x,z],i)=>{
    const parent=i%2?decorHigh:decorMid;
    C(parent,MAT.darkMetal,x,2.6,z,.16,5.2,.16);
    B(parent,MAT.darkMetal,x,5.25,z,.9,.14,.3);
    const bulb=S(parent,MAT.glassDark,x,5.1,z,.34,.34,.34); bulb.castShadow=false;
    const glow=new THREE.Sprite(lampGlowMat);
    glow.position.set(x,5.1,z); glow.scale.set(4.6,4.6,1); parent.add(glow); streetGlows.push(glow);
  });
  // port (SE): water, dock, containers, crane, moored boats
  const wr=waterRect();
  const wx=W2X(wr.x+wr.w/2), wz=W2Z(wr.y+wr.h/2), ww=wr.w/10, wd=wr.h/10;
  waterMesh=new THREE.Mesh(new THREE.PlaneGeometry(ww,wd),
    new THREE.MeshStandardMaterial({color:0x1e6f9e,transparent:true,opacity:.82,roughness:.25,metalness:.35}));
  waterMesh.rotation.x=-Math.PI/2; waterMesh.position.set(wx,.07,wz);
  waterMesh.receiveShadow=true; mapGroup.add(waterMesh);
  // sandy shore strip on the land side of the water
  B(mapGroup,colorMat(0xc2ab7d,1),wx-ww/2-1.2,.09,wz,2.6,.18,wd);
  B(mapGroup,colorMat(0xc2ab7d,1),wx,.09,wz-wd/2-1.2,ww,.18,2.6);
  // dock planks jutting into the water
  const dockMat=colorMat(0x7a5c3a,.95);
  for(const dz of [-16,2,20]){
    B(mapGroup,dockMat,wx-ww/2+7,.42,wz+dz,15,.35,3.4);
    for(let k=0;k<5;k++) C(decorMid,MAT.wood,wx-ww/2+1.5+k*3.2,-.2,wz+dz+1.4,.32,1.6,.32);
  }
  // container stacks (land side of port)
  const contCols=[0xb03a2e,0x2e6fb0,0x2e9e5b,0xd98a2b,0x7a4fb0,0x3aa6a0];
  for(let i=0;i<Math.round(16*dens)+6;i++){
    const x=rnd(14,Math.max(20,wx-ww/2-9)), z=rnd(12,84);
    const mat=colorMat(contCols[i%contCols.length],.7,.25);
    const parent=i%3===0?decorHigh:mapGroup;
    const rot=(i%4===0)?Math.PI/2:0;
    B(parent,mat,x,1.3,z,6.2,2.6,2.5,0,rot,0);
    if(i%3===0) B(parent,colorMat(contCols[(i+2)%contCols.length],.7,.25),x,3.9,z,6.2,2.6,2.5,0,rot,0);
    for(let k=-2;k<=2;k++) B(decorHigh,MAT.darkMetal,x+k*1.15,1.3,z+(rot?0:1.28),.14,2.3,rot?2.3:.08);
  }
  // crane over the dock
  const crane=new THREE.Group(); crane.position.set(wx-ww/2+3,0,wz-6); mapGroup.add(crane);
  const craneMat=colorMat(0xd98a2b,.6,.4);
  for(const [lx,lz] of [[-3,-3],[3,-3],[-3,3],[3,3]]) B(crane,craneMat,lx,7,lz,.7,14,.7);
  B(crane,craneMat,0,14.2,0,8,.9,8);
  B(crane,craneMat,11,15.4,0,26,.8,1.1);            // boom over water
  B(crane,craneMat,-6,15.4,0,9,.8,1.1);
  B(crane,MAT.glassDark,1.5,13,2.6,2.4,2,2.2);     // cab
  C(crane,MAT.darkMetal,19,9.5,0,.07,11,.07);       // cable
  B(crane,colorMat(0x2e6fb0,.7,.25),19,3.4,0,5.6,2.4,2.4); // hanging container
  // moored boats (static decor)
  for(const [bx,bz,ba] of [[wx-ww/2+13,wz-13,.2],[wx-ww/2+16,wz+8,-.15],[wx-6,wz+wd/2-7,1.2]]){
    const boat=buildBoatMesh(0x2e6fb0); boat.position.set(bx,.05,bz); boat.rotation.y=ba;
    decorMid.add(boat);
  }
  // lighthouse at port corner
  const lh=new THREE.Group(); lh.position.set(wx-ww/2-3,0,wz-wd/2-3); mapGroup.add(lh);
  C(lh,MAT.white,0,5,0,2.6,10,2.6); C(lh,MAT.red,0,7.6,0,2.72,2.2,2.72); C(lh,MAT.red,0,3.4,0,2.72,2.2,2.72);
  C(lh,MAT.darkMetal,0,10.6,0,1.7,1.4,1.7);
  const lhGlow=new THREE.Sprite(lampGlowMat);
  lhGlow.position.set(0,10.6,0); lhGlow.scale.set(9,9,1); lh.add(lhGlow); streetGlows.push(lhGlow);
}
function buildBoatMesh(color){
  const g=new THREE.Group();
  const hull=colorMat(color||0x2e6fb0,.55,.2);
  B(g,hull,0,.55,0,2.5,1,6.4);
  part(g,GEO.cone,hull,0,.55,4.1,2.5,2.2,1,Math.PI/2,0,0);       // bow
  B(g,MAT.white,0,1.12,-.2,2.1,.22,5.6);                          // deck rim
  B(g,MAT.white,0,1.75,-.7,1.8,1.1,2.2);                          // cabin
  B(g,MAT.glassDark,0,1.95,.42,1.5,.6,.06);
  B(g,MAT.glassDark,.92,1.95,-.7,.06,.6,1.6); B(g,MAT.glassDark,-.92,1.95,-.7,.06,.6,1.6);
  C(g,MAT.darkMetal,0,3.1,-1.6,.09,2.6,.09);                      // mast
  B(g,MAT.red,0,4.25,-1.25,.05,.55,.8);                           // flag
  C(g,MAT.darkMetal,0,.5,-3.5,.5,.9,.5,Math.PI/2,0,0);            // outboard motor
  for(const sx of [-1,1]){ const ring=part(g,GEO.torus,MAT.white,sx*1.28,1.15,.6); ring.scale.setScalar(.62); }
  g.traverse(m=>{ if(m.isMesh){ m.castShadow=true; m.receiveShadow=true; } });
  return g;
}
function buildCarMesh(color){
  const g=new THREE.Group();
  const paint=colorMat(color||0xc23b2e,.35,.55);
  B(g,paint,0,.72,0,2.15,.78,4.9);                                // body
  B(g,paint,0,1.02,1.95,2,.34,1);                                 // hood slope block
  B(g,colorMat(0x22262e,.25,.5),0,1.42,-.25,1.9,.72,2.5);         // cabin glass
  B(g,paint,0,1.84,-.25,1.96,.14,2.6);                            // roof
  B(g,MAT.darkMetal,0,.34,2.42,2.2,.4,.22); B(g,MAT.darkMetal,0,.34,-2.42,2.2,.4,.22); // bumpers
  B(g,MAT.darkMetal,0,.78,2.47,1.3,.3,.06);                       // grille
  const wheels=[];
  for(const [x,z] of [[-1.02,1.62],[1.02,1.62],[-1.02,-1.62],[1.02,-1.62]]){
    const w=C(g,MAT.tire,x,.46,z,.92,.34,.92,0,0,Math.PI/2);
    C(g,colorMat(0xb8bec6,.35,.8),x+(x>0?.18:-.18),.46,z,.44,.05,.44,0,0,Math.PI/2);
    wheels.push(w);
  }
  for(const sx of [-1,1]){
    const hl=S(g,new THREE.MeshBasicMaterial({color:0xfff3b0}),sx*.72,.82,2.48,.34,.26,.1); hl.castShadow=false;
    const tl=S(g,new THREE.MeshBasicMaterial({color:0xff3b30}),sx*.72,.84,-2.48,.34,.22,.1); tl.castShadow=false;
    B(g,paint,sx*1.14,1.32,.95,.1,.22,.34);                       // mirrors
    const glow=new THREE.Sprite(new THREE.SpriteMaterial({map:glowTex('#ffedb0'),transparent:true,opacity:.35,depthWrite:false,blending:THREE.AdditiveBlending}));
    glow.position.set(sx*.72,.82,2.75); glow.scale.set(1.7,1.1,1); g.add(glow);
  }
  B(g,MAT.white,0,.52,-2.5,.8,.3,.05);                            // plate
  g.userData.wheels=wheels;
  g.traverse(m=>{ if(m.isMesh){ m.castShadow=true; m.receiveShadow=true; } });
  return g;
}

// ---------- weapons (detailed procedural models, facing +Z) ----------
function buildWeapon(key,attach){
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
  // visible attachments: scope / silencer / extended mag / grip
  const at=attach||{};
  const muzzleZ={pistol:.45,smg:.62,shotgun:.9,sniper:1.2,minigun:1.05,rifle:.88}[key]||.8;
  if(at.scope){ C(g,M,0,.27,.08,.13,.46,.13,Math.PI/2,0,0);
    C(g,MAT.glass,0,.27,.32,.11,.04,.11,Math.PI/2,0,0);
    B(g,M,0,.17,.08,.05,.1,.12); B(g,MAT.red,0,.27,-.16,.04,.04,.04); }
  if(at.silencer){ C(g,colorMat(0x3a3f46,.4,.7),0,.02,muzzleZ+.22,.15,.46,.15,Math.PI/2,0,0);
    C(g,M,0,.02,muzzleZ+.02,.1,.08,.1,Math.PI/2,0,0); }
  if(at.mag){ B(g,A,0,-.52,.02,.1,.42,.15,.18,0,0); B(g,M,0,-.72,.06,.11,.07,.17,.18,0,0); }
  if(at.grip){ B(g,A,0,-.3,.38,.085,.3,.11,.35,0,0); B(g,M,0,-.14,.34,.1,.07,.2); }
  g.traverse(m=>{ if(m.isMesh){ m.castShadow=true; } });
  return g;
}

// ---------- soldier ----------
function buildSoldier(opts){
  const sd=skinDef(opts.skinId);
  const camoIdx=(sd&&typeof sd.camo==='number')?sd.camo:(opts.camo||0);
  const golden=!!(sd&&(/gold/i.test(String(sd.id))||String(sd.name||'').includes('ذهبي')));
  let camo=camoMats[((camoIdx%camoMats.length)+camoMats.length)%camoMats.length];
  if(golden) camo=new THREE.MeshStandardMaterial({color:0xd9a83c,roughness:.24,metalness:.88});
  else if(sd&&sd.camoColor) camo=colorMat(new THREE.Color(sd.camoColor).getHex(),.92);
  const skin=MAT.skin[(opts.skin||0)%MAT.skin.length];
  const vestLvl=clamp(opts.vest||0,0,3), helmLvl=clamp(opts.helmet||0,0,3);
  const vest=(sd&&sd.vest)?colorMat(new THREE.Color(sd.vest).getHex(),.9)
    :(vestLvl>=2?colorMat(0x2e3a4a,.85):(camoIdx%2?MAT.vestTan:MAT.vest));
  const accent=colorMat(new THREE.Color((sd&&sd.accent)||opts.color||'#ffd23f').getHex(),golden?.3:.7,golden?.8:0);
  const root=new THREE.Group();
  const hips=new THREE.Group(); hips.position.y=.98; root.add(hips);
  B(hips,camo,0,.02,0,.42,.26,.27);                               // pelvis
  B(hips,MAT.boot,0,.16,0,.44,.09,.29);                           // belt
  B(hips,accent,0,.16,.155,.12,.07,.03);                          // buckle patch
  B(hips,vest,-.27,-.02,0,.13,.24,.2); B(hips,vest,.27,-.02,0,.13,.24,.2); // thigh pouches
  const torso=new THREE.Group(); torso.position.y=.14; hips.add(torso);
  B(torso,camo,0,.3,0,.5,.58,.3);                                 // chest
  const vThick=.09+vestLvl*.045;                                  // vest level = thicker armor
  B(torso,vest,0,.3,.15+vThick/2,.46+vestLvl*.03,.52,vThick);     // plate carrier front
  B(torso,vest,0,.3,-.15-vThick/2,.46+vestLvl*.03,.52,vThick*.9);
  if(vestLvl>=1){ B(torso,vest,-.29,.28,0,.09,.44,.34); B(torso,vest,.29,.28,0,.09,.44,.34); } // side plates
  if(vestLvl>=3){ B(torso,accent,0,.56,.24,.3,.1,.05); B(torso,accent,0,.08,.24,.3,.08,.05); }  // lvl3 trim
  if(golden){ B(torso,accent,0,.3,.26,.2,.34,.04); }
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
  const helmMat=helmLvl===3?colorMat(0xd9a83c,.3,.8):helmLvl===2?colorMat(0x2e5a8a,.6,.3)
    :helmLvl===1?colorMat(0x5a646e,.7,.3):camo;
  const helm=S(head,helmMat,0,.24,-.015,.44+helmLvl*.02,.36,.46+helmLvl*.02);
  C(head,helmMat,0,.2,0,.47,.09,.47);
  if(helmLvl>=3) B(head,MAT.glassDark,0,.12,.19,.32,.2,.05);      // lvl3 face shield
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
  root.traverse(m=>{ if(m.isMesh){ m.castShadow=Math.max(m.scale.x,m.scale.y,m.scale.z)>=.2; m.receiveShadow=true; } });
  return addEntFx({ root, hips, torso, head, armL, armR, legL, legR, weaponMount,
           weaponKey:null, weaponMesh:null, phase:Math.random()*6, deathT:0, hitT:0 });
}
function setWeapon(ent,key,attach){
  const a=attach||{};
  const sig=key+'|'+(a.scope?1:0)+(a.silencer?1:0)+(a.mag?1:0)+(a.grip?1:0);
  if(ent.weaponKey===sig) return;
  if(ent.weaponMesh) ent.weaponMount.remove(ent.weaponMesh);
  ent.weaponKey=sig; ent.weaponMesh=buildWeapon(key,a);
  ent.weaponMount.add(ent.weaponMesh);
}
// per-entity fx attachments: shield bubble, reveal diamond, parachute
function addEntFx(ent){
  const shield=new THREE.Mesh(GEO.sph,new THREE.MeshBasicMaterial({color:0x53d5f9,transparent:true,opacity:.22,depthWrite:false,side:THREE.DoubleSide}));
  shield.scale.set(2.5,3.1,2.5); shield.position.y=1.25; shield.visible=false; ent.root.add(shield);
  const diamond=part(ent.root,GEO.octa,new THREE.MeshBasicMaterial({color:0xff3b30}),0,3.05,0,.42,.62,.42);
  diamond.castShadow=false; diamond.visible=false;
  const chute=new THREE.Group(); chute.position.y=3.35; chute.visible=false; ent.root.add(chute);
  const canopy=S(chute,colorMat(0xff8a3c,.8),0,.28,0,2.9,1.15,2.9); canopy.castShadow=false;
  S(chute,MAT.white,0,.34,0,1.7,.95,1.7).castShadow=false;
  for(const [lx,lz] of [[-1.25,-.7],[1.25,-.7],[-1.25,.7],[1.25,.7]])
    C(chute,MAT.white,lx/2,-.55,lz/2,.022,1.9,.022,lz*.42,0,-lx*.42).castShadow=false;
  ent.shieldMesh=shield; ent.diamond=diamond; ent.chute=chute;
  return ent;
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
  root.traverse(m=>{ if(m.isMesh){ m.castShadow=Math.max(m.scale.x,m.scale.y,m.scale.z)>=.2; m.receiveShadow=true; } });
  return addEntFx({ root, hips, torso, head, armL, armR, legL, legR,
           weaponMount:new THREE.Group(), weaponKey:'none', phase:Math.random()*6, deathT:0, hitT:0 });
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
const PMAX=650;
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
  count=Math.max(1,Math.round(Math.min(count,Math.round(Q[quality].particles/6))*perf.particleMul));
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
    else ent=buildSoldier({camo:seed%6,skin:seed%4,color:e.color,skinId:e.skin,vest:e.vest,helmet:e.helmet});
    ent.root.position.set(W2X(e.x),0,W2Z(e.y));
    scene.add(ent.root);
    let label=null;
    if(kind!=='zombie' || e.giant){
      label=makeLabel(kind==='zombie'?'👹 العملاق':(e.name||''), e.color||'#fff');
      if(e.giant) label.grp.position.y=2.6;
      if(e.id===myId){ label.grp.scale.setScalar(.6); label.grp.position.y=.55; }
      ent.root.add(label.grp);
    }
    rec={ent,label,kind,px:e.x,py:e.y,angle:e.angle||0,speed:0,prevHp:e.hp,seen:performance.now(),stamp:0,
      skinSig:(e.skin||'')+'|'+(e.vest||0)+'|'+(e.helmet||0)};
    entities.set(key,rec);
  }
  rec.seen=performance.now();
  // rebuild soldier if skin / vest / helmet changed (loot pickup, shop skin)
  if(kind!=='zombie'){
    const sig=(e.skin||'')+'|'+(e.vest||0)+'|'+(e.helmet||0);
    if(sig!==rec.skinSig){
      rec.skinSig=sig;
      const seed=hashStr(String(e.id)+kind);
      const old=rec.ent;
      scene.remove(old.root);
      rec.ent=buildSoldier({camo:seed%6,skin:seed%4,color:e.color,skinId:e.skin,vest:e.vest,helmet:e.helmet});
      rec.ent.phase=old.phase; rec.ent.root.position.copy(old.root.position);
      rec.ent.root.rotation.copy(old.root.rotation);
      if(rec.label) rec.ent.root.add(rec.label.grp);
      scene.add(rec.ent.root);
    }
  }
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
  const dropH=hToY(e.dropY||0);
  let jumpY=(isMe?playerJumpY:0)+dropH;
  if(isMe&&zipY>0) jumpY=Math.max(jumpY,zipY);
  if(e.inVehicle) jumpY=Math.max(jumpY,.55);
  if(e.zipline&&!isMe) jumpY=Math.max(jumpY,4.6);
  ent.root.position.set(W2X(rec.px),jumpY,W2Z(rec.py));
  ent.root.rotation.y=Math.atan2(Math.cos(rec.angle),Math.sin(rec.angle));
  if(!isMe){
    const ddx=ent.root.position.x-camera3.position.x, ddz=ent.root.position.z-camera3.position.z;
    const viewD=Q[quality].view*perf.viewMul;
    const meE2=(typeof me==='function')?me():null;
    const revealed=!!(meE2&&meE2.revealUntil&&now<meE2.revealUntil);
    const far=(ddx*ddx+ddz*ddz)>viewD*viewD*.9;
    ent.root.visible=!far||revealed;
    if(far&&!revealed){ rec.prevHp=e.hp; return; }
  } else ent.root.visible=true;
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
    if(e.weapon) setWeapon(ent,e.weapon,e.attach);
    if(ent.weaponMesh&&ent.weaponMesh.userData.spin&&firing&&isMe) ent.weaponMesh.rotation.z+=dt*22;
  }
  // ---- stance / emote / swim / vehicle / zipline poses ----
  const stance=e.stance||(isMe?myStance:'stand');
  const emoting=e.emote&&(!e.emoteUntil||now<e.emoteUntil)&&!dead;
  if(!dead&&ent.deathT===0&&rec.kind!=='zombie'){
    if(e.inVehicle){
      ent.hips.position.y=.78; ent.torso.rotation.x=.12;
      ent.legL.hip.rotation.x=-1.5; ent.legR.hip.rotation.x=-1.5;
      ent.legL.knee.rotation.x=1.5; ent.legR.knee.rotation.x=1.5;
      ent.armL.sh.rotation.set(-.95,0,.3); ent.armR.sh.rotation.set(-.95,0,-.3);
      ent.armL.el.rotation.x=-.4; ent.armR.el.rotation.x=-.4;
    } else if(e.zipline||(isMe&&zipY>0)){
      ent.hips.position.y=.92; ent.torso.rotation.x=-.08;
      ent.legL.hip.rotation.x=.35+Math.sin(now*.004)*.15; ent.legR.hip.rotation.x=-.2;
      ent.legL.knee.rotation.x=.7; ent.legR.knee.rotation.x=.45;
      ent.armL.sh.rotation.set(-2.9,0,.25); ent.armR.sh.rotation.set(-2.9,0,-.25);
      ent.armL.el.rotation.x=-.25; ent.armR.el.rotation.x=-.25;
    } else if(e.swimming||(isMe&&mySwimming)){
      ent.root.rotation.x=-.85; ent.root.position.y=jumpY-.55;
      const pad=Math.sin(now*.009+ph);
      ent.armL.sh.rotation.set(-1.6+pad*1.1,0,.5); ent.armR.sh.rotation.set(-1.6-pad*1.1,0,-.5);
      ent.armL.el.rotation.x=-.6; ent.armR.el.rotation.x=-.6;
      ent.legL.hip.rotation.x=pad*.7; ent.legR.hip.rotation.x=-pad*.7;
      if(sp>.3&&Math.random()<dt*9) burst(W2X(rec.px),.18,W2Z(rec.py),0xbfe6ff,5,1.7,1.6,.5);
    } else if(emoting){
      const em=String(e.emote);
      if(em==='wave'||em.includes('لوّح')||em.includes('سلام')){
        ent.armR.sh.rotation.set(-2.7,0,-.4+Math.sin(now*.014)*.55); ent.armR.el.rotation.x=-.3;
        ent.armL.sh.rotation.set(-.3,0,.25); ent.head.rotation.z=Math.sin(now*.006)*.1;
      } else if(em==='laugh'||em.includes('ضحك')){
        ent.torso.rotation.x=.32+Math.sin(now*.02)*.13; ent.head.rotation.x=-.3+Math.sin(now*.02)*.16;
        ent.armL.sh.rotation.set(-.7,0,.7); ent.armR.sh.rotation.set(-.7,0,-.7);
        ent.hips.position.y=.96+Math.abs(Math.sin(now*.02))*.05;
      } else { // dance default
        ent.armL.sh.rotation.set(-2.6+Math.sin(now*.01)*.6,0,.6);
        ent.armR.sh.rotation.set(-2.6-Math.sin(now*.01)*.6,0,-.6);
        ent.hips.position.y=.94+Math.abs(Math.sin(now*.012))*.14;
        ent.hips.rotation.z=Math.sin(now*.01)*.22;
        ent.root.rotation.y+=Math.sin(now*.005)*.5;
        ent.legL.hip.rotation.x=Math.sin(now*.012)*.5; ent.legR.hip.rotation.x=-Math.sin(now*.012)*.5;
      }
    } else if(stance==='crouch'){
      ent.hips.position.y=.6; ent.torso.rotation.x=.34;
      ent.legL.hip.rotation.x=-1.25; ent.legR.hip.rotation.x=-.55;
      ent.legL.knee.rotation.x=1.7; ent.legR.knee.rotation.x=1.15;
    } else if(stance==='prone'){
      ent.root.rotation.x=-1.32; ent.root.position.y=jumpY+.32;
      ent.hips.position.y=.95; ent.torso.rotation.x=-.25;
      ent.legL.hip.rotation.x=.12; ent.legR.hip.rotation.x=-.12;
      ent.legL.knee.rotation.x=.15; ent.legR.knee.rotation.x=.3;
      ent.armL.sh.rotation.set(-1.5,0,.45); ent.armR.sh.rotation.set(-1.5,0,-.25);
    }
  }
  // shield bubble / reveal diamond / parachute
  if(ent.shieldMesh){
    const sh=!!(e.shieldUntil&&now<e.shieldUntil);
    ent.shieldMesh.visible=sh;
    if(sh){ const p=1+Math.sin(now*.008)*.05; ent.shieldMesh.scale.set(2.5*p,3.1*p,2.5*p); }
  }
  if(ent.diamond){
    const meE=(typeof me==='function')?me():null;
    const reveal=!!(meE&&meE.revealUntil&&now<meE.revealUntil&&e.id!==myId&&!dead);
    ent.diamond.visible=reveal;
    if(reveal){ ent.diamond.rotation.y=now*.006; ent.diamond.position.y=3.05+Math.sin(now*.007)*.14; }
  }
  if(ent.chute){ ent.chute.visible=dropH>.4&&!dead;
    if(ent.chute.visible) ent.chute.rotation.z=Math.sin(now*.0022+ph)*.09; }
  // LOD: hide name labels far from camera (perf)
  if(rec.label){
    const dxl=W2X(rec.px)-camera3.position.x, dzl=W2Z(rec.py)-camera3.position.z;
    const viewD=Q[quality].view*perf.viewMul;
    rec.label.grp.visible=(dxl*dxl+dzl*dzl)<viewD*viewD*.62;
    if(rec.label.grp.visible) drawHp(rec.label,(e.hp||0)/(e.maxHp||100));
  }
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
let _syncStamp=0;
function syncEntities(dt,now){
  if(!snap) return;
  _syncStamp++;
  const add=(kind,e)=>{ const rec=getEnt(kind,e); rec.stamp=_syncStamp; animateEnt(rec,e,dt,now); };
  const zs=snap.zombies||[], bs=snap.bots||[], ps=snap.players||[];
  for(let i=0;i<zs.length;i++) add('zombie',zs[i]);
  for(let i=0;i<bs.length;i++) add('bot',bs[i]);
  for(let i=0;i<ps.length;i++) add('player',ps[i]);
  for(const [key,rec] of entities){
    if(rec.stamp!==_syncStamp){ scene.remove(rec.ent.root); entities.delete(key); }
  }
  syncDynamic(dt,now);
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
  prevBullets.length=0;
  for(let i=0;i<Math.min(bullets.length,80);i++) prevBullets.push(bullets[i]);
}
let prevBullets=[];


// ---------- dynamic BR objects: loot / gloo / grenades / zone / airdrop /
// ziplines / vehicles / pets (all guarded; absent in old modes) ----------
const dynGroup=new THREE.Group(); scene.add(dynGroup);
const lootMap=new Map(), glooMap=new Map(), grenMap=new Map(),
      vehMap=new Map(), zipMap=new Map(), petMap=new Map();
const RARITY={common:0x9aa4ac,green:0x4ade80,uncommon:0x4ade80,blue:0x53b5f9,rare:0x53b5f9,
  purple:0xc56cf0,epic:0xc56cf0,gold:0xffc400,legendary:0xffc400,mythic:0xff5a4e,red:0xff5a4e};
const RARITY_ARR=[0x9aa4ac,0x4ade80,0x53b5f9,0xc56cf0,0xffc400,0xff5a4e];
function rarityColor(r){
  if(typeof r==='number') return RARITY_ARR[clamp(r,0,RARITY_ARR.length-1)];
  return RARITY[String(r||'common').toLowerCase()]||0x9aa4ac;
}
const LOOT_ICONS={weapon:'🔫',gun:'🔫',ammo:'🧰',medkit:'🩹',heal:'💊',vest:'🦺',helmet:'⛑️',
  scope:'🔭',silencer:'🤫',mag:'🧲',grip:'✋',attach:'🧩',gloo:'🧊',grenade:'💣',coin:'🪙',
  ability:'⚡',skin:'👕',crate:'📦',loot:'📦'};
function lootIcon(l){
  const k=String(l.kind||l.item||'').toLowerCase();
  for(const key in LOOT_ICONS) if(k.includes(key)) return LOOT_ICONS[key];
  if(l.label&&/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u.test(l.label)) return l.label.match(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u)[0];
  return '📦';
}
function makeLoot(l){
  const g=new THREE.Group();
  const col=rarityColor(l.rarity);
  const crate=B(g,colorMat(col,.55,.3),0,.45,0,1.05,.9,1.05);
  B(g,MAT.darkMetal,0,.93,0,1.14,.12,1.14);
  B(g,colorMat(0xffffff,.4),0,.45,.54,.7,.16,.04);
  if(!makeLoot._glowMats) makeLoot._glowMats={};
  if(!makeLoot._glowMats[col]) makeLoot._glowMats[col]=new THREE.SpriteMaterial({
    map:glowTex('#'+new THREE.Color(col).getHexString()),transparent:true,opacity:.75,depthWrite:false,blending:THREE.AdditiveBlending});
  const glow=new THREE.Sprite(makeLoot._glowMats[col]);
  glow.scale.set(3,3,1); glow.position.y=.7; g.add(glow);
  const icon=iconSprite(lootIcon(l)); icon.position.y=1.75; g.add(icon);
  const ring=new THREE.Mesh(GEO.ring,new THREE.MeshBasicMaterial({color:col,transparent:true,opacity:.85,side:THREE.DoubleSide,depthWrite:false}));
  ring.rotation.x=-Math.PI/2; ring.position.y=.06; ring.scale.setScalar(1.05); g.add(ring);
  g.userData={icon,glow,ring,crate};
  dynGroup.add(g); return g;
}
// gloo wall crack textures (3 damage stages, shared)
const glooMats=[0,1,2].map(stage=>{
  const tex=canvasTex(128,96,(g,w,h)=>{
    const gr=g.createLinearGradient(0,0,0,h);
    gr.addColorStop(0,'rgba(190,240,255,.95)'); gr.addColorStop(1,'rgba(90,180,240,.9)');
    g.fillStyle=gr; g.fillRect(0,0,w,h);
    g.strokeStyle='rgba(255,255,255,.8)'; g.lineWidth=2;
    for(let i=0;i<7;i++){ g.beginPath(); g.moveTo(i*20,0); g.lineTo(i*20+14,h); g.stroke(); }
    if(stage>0){ g.strokeStyle='rgba(20,60,110,.85)'; g.lineWidth=2.4;
      const n=stage===1?6:14;
      for(let i=0;i<n;i++){ let x=Math.random()*w,y=Math.random()*h; g.beginPath(); g.moveTo(x,y);
        for(let k=0;k<4;k++){ x+=(Math.random()-.5)*44; y+=(Math.random()-.5)*34; g.lineTo(x,y); } g.stroke(); } }
  });
  return new THREE.MeshStandardMaterial({map:tex,transparent:true,opacity:.82,roughness:.2,metalness:.1,
    emissive:0x1a5a8a,emissiveIntensity:.35,side:THREE.DoubleSide});
});
function makeGloo(){
  const g=new THREE.Group();
  const wall=B(g,glooMats[0],0,1.15,0,3.4,2.3,.34); wall.castShadow=false;
  B(g,colorMat(0xbfeaff,.4),0,2.36,0,3.5,.14,.44).castShadow=false;
  B(g,colorMat(0x7fc8f0,.5),-1.66,1.15,0,.14,2.3,.44).castShadow=false;
  B(g,colorMat(0x7fc8f0,.5),1.66,1.15,0,.14,2.3,.44).castShadow=false;
  g.userData={wall};
  dynGroup.add(g); return g;
}
function makeGrenade(){
  const g=new THREE.Group();
  S(g,colorMat(0x3d5a34,.6,.3),0,0,0,.34,.42,.34);
  C(g,MAT.darkMetal,0,.26,0,.12,.14,.12);
  const ring=part(g,GEO.torus,MAT.darkMetal,.14,.32,0); ring.scale.setScalar(.22);
  const glow=new THREE.Sprite(new THREE.SpriteMaterial({map:glowTex('#ff9f43'),transparent:true,opacity:.8,depthWrite:false,blending:THREE.AdditiveBlending}));
  glow.scale.set(.9,.9,1); g.add(glow);
  dynGroup.add(g); return g;
}
// zone wall + rings (single reused meshes)
const zoneWall=new THREE.Mesh(GEO.cylOpen,new THREE.MeshBasicMaterial({color:0x3aa6ff,transparent:true,
  opacity:.20,side:THREE.DoubleSide,depthWrite:false}));
zoneWall.scale.set(10,22,10); zoneWall.position.y=11; zoneWall.visible=false; dynGroup.add(zoneWall);
const zoneRing=new THREE.Mesh(GEO.ring,new THREE.MeshBasicMaterial({color:0x53d5f9,transparent:true,
  opacity:.9,side:THREE.DoubleSide,depthWrite:false}));
zoneRing.rotation.x=-Math.PI/2; zoneRing.position.y=.09; zoneRing.visible=false; dynGroup.add(zoneRing);
const zoneTargetRing=new THREE.Mesh(GEO.ring,new THREE.MeshBasicMaterial({color:0xffffff,transparent:true,
  opacity:.65,side:THREE.DoubleSide,depthWrite:false}));
zoneTargetRing.rotation.x=-Math.PI/2; zoneTargetRing.position.y=.1; zoneTargetRing.visible=false; dynGroup.add(zoneTargetRing);
// airdrop plane + crate
function buildPlane(){
  const g=new THREE.Group();
  const body=colorMat(0x5a6b7a,.45,.55);
  C(g,body,0,0,0,1.7,11,1.7,Math.PI/2,0,0);
  S(g,body,0,0,5.4,1.65,1.65,2.2);
  B(g,MAT.glassDark,0,.55,4.6,1.3,.7,1.2);
  B(g,body,0,.25,.4,13.5,.28,2.3);                       // main wing
  B(g,body,0,.7,-5.2,5,.24,1.4);                         // tail wing
  B(g,MAT.red,0,1.7,-5.4,.24,2.2,1.5);                   // fin
  g.userData.props=[];
  for(const sx of [-4.4,4.4]){
    C(g,MAT.darkMetal,sx,-.25,1.2,.85,1.9,.85,Math.PI/2,0,0);
    const prop=new THREE.Group(); prop.position.set(sx,-.25,2.25); g.add(prop);
    B(prop,MAT.darkMetal,0,0,0,.18,3,.08); B(prop,MAT.darkMetal,0,0,0,3,.18,.08);
    g.userData.props.push(prop);
  }
  B(g,MAT.red,0,-.4,1.5,1.76,.5,4.5);
  g.traverse(m=>{ if(m.isMesh) m.castShadow=false; });
  return g;
}
const planeMesh=buildPlane(); planeMesh.visible=false; dynGroup.add(planeMesh);
const dropCrate=new THREE.Group();
B(dropCrate,colorMat(0xb03a2e,.6,.25),0,0,0,1.7,1.5,1.7);
B(dropCrate,MAT.white,0,0,.87,1.1,.4,.05); B(dropCrate,MAT.white,0,0,-.87,1.1,.4,.05);
B(dropCrate,MAT.darkMetal,0,.8,0,1.8,.16,1.8);
const dropChute=new THREE.Group(); dropChute.position.y=2.5; dropCrate.add(dropChute);
S(dropChute,colorMat(0xff5a4e,.8),0,.3,0,4.4,1.7,4.4).castShadow=false;
S(dropChute,MAT.white,0,.4,0,2.6,1.4,2.6).castShadow=false;
for(const [lx,lz] of [[-1.9,-1],[1.9,-1],[-1.9,1],[1.9,1]])
  C(dropChute,MAT.white,lx/2,-.8,lz/2,.03,2.7,.03,lz*.4,0,-lx*.4).castShadow=false;
const dropGlow=new THREE.Sprite(new THREE.SpriteMaterial({map:glowTex('#ff5a4e'),transparent:true,opacity:.8,depthWrite:false,blending:THREE.AdditiveBlending}));
dropGlow.scale.set(5,5,1); dropCrate.add(dropGlow);
const dropBeam=C(dropCrate,new THREE.MeshBasicMaterial({color:0xff5a4e,transparent:true,opacity:.28,depthWrite:false}),0,7,0,.5,14,.5);
dropBeam.castShadow=false;
dropCrate.visible=false; dynGroup.add(dropCrate);
function makeZipline(z){
  const g=new THREE.Group();
  const x1=W2X(z.x1),z1=W2Z(z.y1),x2=W2X(z.x2),z2=W2Z(z.y2);
  for(const [x,zz] of [[x1,z1],[x2,z2]]){
    C(g,MAT.darkMetal,x,3.4,zz,.34,6.8,.34);
    B(g,MAT.wood,x,6.9,zz,2.2,.24,2.2);
    B(g,MAT.sandbag,x,7.35,zz,1.8,.55,.5);
    const lamp=S(g,MAT.glassDark,x,7.9,zz,.4,.4,.4); lamp.castShadow=false;
  }
  const a=new THREE.Vector3(x1,6.8,z1), b=new THREE.Vector3(x2,6.8,z2);
  const len=a.distanceTo(b);
  const cable=C(g,MAT.darkMetal,(x1+x2)/2,6.8,(z1+z2)/2,.05,len,.05);
  cable.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),b.clone().sub(a).normalize());
  cable.castShadow=false;
  dynGroup.add(g); return g;
}
function makePet(){
  const g=new THREE.Group(); // small robot cat
  const body=colorMat(0xb8c4d4,.35,.75), accent=colorMat(0xff9f43,.5,.4);
  S(g,body,0,.42,0,.62,.52,.95);
  B(g,accent,0,.52,-.1,.5,.3,.6);
  const head=new THREE.Group(); head.position.set(0,.72,.48); g.add(head);
  S(head,body,0,0,0,.56,.5,.52);
  part(head,GEO.cone,accent,-.18,.34,0,.24,.34,.24); part(head,GEO.cone,accent,.18,.34,0,.24,.34,.24);
  const e1=S(head,new THREE.MeshBasicMaterial({color:0x53f9e0}),-.13,.05,.25,.11,.14,.06);
  const e2=S(head,new THREE.MeshBasicMaterial({color:0x53f9e0}),.13,.05,.25,.11,.14,.06);
  e1.castShadow=e2.castShadow=false;
  S(head,colorMat(0xff7ab6,.6),0,-.08,.27,.1,.08,.06);
  C(head,MAT.darkMetal,0,.42,-.1,.03,.4,.03);
  S(head,new THREE.MeshBasicMaterial({color:0xffdd46}),0,.64,-.1,.11,.11,.11).castShadow=false;
  const tail=C(g,accent,0,.62,-.62,.09,.75,.09,.9,0,0);
  g.userData={head,tail,legs:[]};
  for(const [lx,lz] of [[-.2,.3],[.2,.3],[-.2,-.32],[.2,-.32]]){
    const leg=C(g,body,lx,.16,lz,.15,.34,.15); g.userData.legs.push(leg);
  }
  g.traverse(m=>{ if(m.isMesh){ m.castShadow=true; } });
  dynGroup.add(g); return g;
}
const VEH_COLORS=[0xc23b2e,0x2e6fb0,0x2e9e5b,0xd98a2b,0x7a4fb0,0xe8e8e8];
let _dynStamp=0;
function syncMap(map,list,make,update,dt,now){
  _dynStamp++;
  if(list) for(const item of list){
    if(!item||item.id==null) continue;
    let g=map.get(item.id);
    if(!g){ g=make(item); map.set(item.id,g); }
    g._stamp=_dynStamp;
    update(g,item,dt,now);
  }
  for(const [id,g] of map) if(g._stamp!==_dynStamp){ dynGroup.remove(g); map.delete(id); }
}
function nearCam(x,y,dist){
  const dx=W2X(x)-camera3.position.x, dz=W2Z(y)-camera3.position.z;
  const d=dist||(Q[quality].view*perf.viewMul);
  return dx*dx+dz*dz<d*d;
}
function syncDynamic(dt,now){
  if(!snap) return;
  syncMap(lootMap,snap.loot,l=>makeLoot(l),(g,l)=>{
    g.visible=nearCam(l.x,l.y);
    if(!g.visible) return;
    g.position.set(W2X(l.x),0,W2Z(l.y));
    g.rotation.y=now*.0016+(+l.id||0);
    g.userData.icon.position.y=1.75+Math.sin(now*.005+(+l.id||0))*.16;
    const p=1+Math.sin(now*.006)*.18; g.userData.ring.scale.setScalar(1.05*p);
  },dt,now);
  syncMap(glooMap,snap.gloo,()=>makeGloo(),(g,w)=>{
    g.visible=nearCam(w.x,w.y);
    g.position.set(W2X(w.x),0,W2Z(w.y));
    g.rotation.y=Math.atan2(Math.cos(w.angle||0),Math.sin(w.angle||0));
    const frac=(w.maxHp?clamp((w.hp||0)/w.maxHp,0,1):1);
    g.userData.wall.material=glooMats[frac>.62?0:frac>.32?1:2];
  },dt,now);
  syncMap(grenMap,snap.grenades,()=>makeGrenade(),(g,gr)=>{
    g.position.set(W2X(gr.x),.35+hToY(gr.h||0),W2Z(gr.y));
    g.rotation.x+=dt*9; g.rotation.z+=dt*6;
    if(Math.random()<dt*14) burst(g.position.x,g.position.y,g.position.z,0xffc45c,1,.4,.4,.3);
  },dt,now);
  // zone
  const zn=snap.zone;
  if(zn&&zn.r>0){
    zoneWall.visible=zoneRing.visible=true;
    const zx=W2X(zn.x),zz=W2Z(zn.y),zr=zn.r/10;
    zoneWall.position.x=zx; zoneWall.position.z=zz; zoneWall.scale.set(zr,22,zr);
    zoneWall.material.opacity=.16+Math.sin(now*.004)*.05;
    zoneRing.position.x=zx; zoneRing.position.z=zz; zoneRing.scale.setScalar(zr);
    if(zn.targetR&&zn.targetR<zn.r-1){
      zoneTargetRing.visible=true;
      zoneTargetRing.position.x=zx; zoneTargetRing.position.z=zz;
      zoneTargetRing.scale.setScalar(zn.targetR/10);
    } else zoneTargetRing.visible=false;
  } else zoneWall.visible=zoneRing.visible=zoneTargetRing.visible=false;
  // airdrop plane + falling crate
  const ad=snap.airdrop;
  if(ad){
    if(ad.planeX!=null){
      planeMesh.visible=true;
      planeMesh.position.set(W2X(ad.planeX),19,W2Z(ad.planeY||ad.y));
      const pa=ad.angle||0;
      planeMesh.rotation.y=Math.atan2(Math.cos(pa),Math.sin(pa));
      planeMesh.rotation.z=Math.sin(now*.001)*.06;
      for(const pr of planeMesh.userData.props) pr.rotation.z+=dt*38;
    } else planeMesh.visible=false;
    const showCrate=ad.state!=='plane'&&ad.x!=null;
    dropCrate.visible=!!showCrate;
    if(showCrate){
      const ch=hToY(ad.h||0);
      dropCrate.position.set(W2X(ad.x),.8+ch,W2Z(ad.y));
      dropCrate.rotation.y=now*.0007;
      dropChute.visible=ch>.5;
      dropBeam.visible=ch<=.5;
      if(ch<=.5&&Math.random()<dt*3) burst(W2X(ad.x),1.6,W2Z(ad.y),0xff5a4e,3,1.2,2,.7);
    }
  } else planeMesh.visible=dropCrate.visible=false;
  syncMap(zipMap,snap.ziplines,z=>makeZipline(z),(g,z)=>{ g.visible=nearCam((z.x1+z.x2)/2,(z.y1+z.y2)/2,Q[quality].view*1.3); },dt,now);
  syncMap(vehMap,snap.vehicles,v=>v.type==='boat'?(()=>{const b=buildBoatMesh(VEH_COLORS[hashStr(String(v.id))%6]);dynGroup.add(b);return b;})()
      :(()=>{const c=buildCarMesh(VEH_COLORS[hashStr(String(v.id))%6]);dynGroup.add(c);return c;})(),
    (g,v)=>{
      g.visible=nearCam(v.x,v.y,Q[quality].view*1.15);
      const bob=v.type==='boat'?Math.sin(now*.0022+(+v.id||0))*.09:0;
      g.position.set(W2X(v.x),bob,W2Z(v.y));
      g.rotation.y=Math.atan2(Math.cos(v.angle||0),Math.sin(v.angle||0));
      if(v.type==='boat') g.rotation.z=Math.sin(now*.0018)*.03;
      if(g.userData.wheels) for(const w of g.userData.wheels) w.rotation.x+=(v.speed||0)*dt*.06;
      if(v.hp!=null&&v.hp<35&&Math.random()<dt*7)
        burst(g.position.x,1.4,g.position.z,0x555555,2,.7,1.8,.9);
    },dt,now);
  // pets follow their owners
  const petOwners=[];
  for(const p of (snap.players||[])) if(p.pet&&!p.dead) petOwners.push(p);
  for(const b of (snap.bots||[])) if(b.pet&&!b.dead) petOwners.push(b);
  syncMap(petMap,petOwners,p=>makePet(),(g,p)=>{
    const pet=p.pet;
    g.visible=nearCam(pet.x,pet.y);
    g.position.set(W2X(pet.x),Math.abs(Math.sin(now*.011))*.13,W2Z(pet.y));
    g.rotation.y=Math.atan2(Math.cos(pet.angle||0),Math.sin(pet.angle||0));
    g.userData.tail.rotation.z=Math.sin(now*.016)*.55;
    g.userData.head.rotation.y=Math.sin(now*.003)*.3;
    const legs=g.userData.legs;
    for(let i=0;i<legs.length;i++) legs[i].rotation.x=Math.sin(now*.016+i*Math.PI)*.55;
  },dt,now);
  // water + smoke drift
  if(waterMesh){
    waterMesh.material.opacity=.78+Math.sin(now*.0016)*.07;
    waterMesh.position.y=.07+Math.sin(now*.0013)*.025;
  }
  for(let i=0;i<smokePuffs.length;i++){
    const puff=smokePuffs[i];
    puff.position.x+=dt*.55; puff.position.y+=dt*.35;
    if(puff.position.y>26) puff.position.y-=7;
  }
}

// ---------- weather / time of day ----------
const starsGeo=new THREE.BufferGeometry();
{
  const N=700, pos=new Float32Array(N*3);
  for(let i=0;i<N;i++){
    const a=Math.random()*Math.PI*2, e=Math.random()*Math.PI*.46+.06, r=330;
    pos[i*3]=Math.cos(a)*Math.cos(e)*r; pos[i*3+1]=Math.sin(e)*r; pos[i*3+2]=Math.sin(a)*Math.cos(e)*r;
  }
  starsGeo.setAttribute('position',new THREE.BufferAttribute(pos,3));
}
const stars=new THREE.Points(starsGeo,new THREE.PointsMaterial({color:0xffffff,size:1.7,sizeAttenuation:false,transparent:true,opacity:0,depthWrite:false,fog:false}));
stars.frustumCulled=false; scene.add(stars);
const RAIN_MAX=800;
const rainGeo=new THREE.BufferGeometry();
const rainPos=new Float32Array(RAIN_MAX*3);
for(let i=0;i<RAIN_MAX;i++){ rainPos[i*3]=rnd(-34,34); rainPos[i*3+1]=rnd(0,30); rainPos[i*3+2]=rnd(-34,34); }
rainGeo.setAttribute('position',new THREE.BufferAttribute(rainPos,3));
const rainPoints=new THREE.Points(rainGeo,new THREE.PointsMaterial({color:0xaaccee,size:.34,transparent:true,opacity:.75,depthWrite:false}));
rainPoints.frustumCulled=false; rainPoints.visible=false; scene.add(rainPoints);
const headlamp=new THREE.SpotLight(0xffe9b8,0,42,.62,.45,1.2);
scene.add(headlamp); scene.add(headlamp.target);
const WEATHER={
  clear: {sky:0x87b5d9,fog:0xa8c4dc,sun:0xffe3b3,sunI:1.55,hemi:.75,fill:.3,stars:0,glow:0,rain:0,sunPos:[45,70,25]},
  sunset:{sky:0xf2a65c,fog:0xe8a06a,sun:0xff8a3c,sunI:1.35,hemi:.5,fill:.16,stars:.08,glow:.5,rain:0,sunPos:[-70,17,30]},
  night: {sky:0x0b1633,fog:0x14224a,sun:0x8fb4ff,sunI:.34,hemi:.22,fill:.1,stars:1,glow:1,rain:0,sunPos:[-35,65,-45]},
  rain:  {sky:0x6b7a88,fog:0x8a99a8,sun:0xc4d2de,sunI:.75,hemi:.5,fill:.2,stars:0,glow:.35,rain:1,sunPos:[30,62,18]},
};
let weatherName='clear', glowLevel=0;
const sunOff=[45,70,25];
const _skyC=new THREE.Color(), _fogC=new THREE.Color(), _sunC=new THREE.Color();
function currentWeather(){
  const env=snap&&snap.env;
  let w=(env&&(env.weather||env.timeOfDay))||(typeof save!=='undefined'&&save.weather)||'clear';
  w=String(w).toLowerCase();
  if(w==='day'||w==='morning') w='clear';
  if(w==='evening'||w==='dusk') w='sunset';
  if(w==='storm') w='rain';
  return WEATHER[w]?w:'clear';
}
function tickWeather(dt,now){
  weatherName=currentWeather();
  const t=WEATHER[weatherName], k=Math.min(1,dt*1.6);
  _skyC.set(t.sky); scene.background.lerp(_skyC,k);
  _fogC.set(t.fog); scene.fog.color.lerp(_fogC,k);
  _sunC.set(t.sun); sun.color.lerp(_sunC,k);
  sun.intensity=lerp(sun.intensity,t.sunI,k);
  hemi.intensity=lerp(hemi.intensity,t.hemi,k);
  fill.intensity=lerp(fill.intensity,t.fill,k);
  stars.material.opacity=lerp(stars.material.opacity,t.stars,k);
  sunOff[0]=lerp(sunOff[0],t.sunPos[0],k); sunOff[1]=lerp(sunOff[1],t.sunPos[1],k); sunOff[2]=lerp(sunOff[2],t.sunPos[2],k);
  glowLevel=lerp(glowLevel,t.glow,k);
  if(streetGlows.sharedMat) streetGlows.sharedMat.opacity=glowLevel*.9;
  for(const cl of clouds) cl.visible=weatherName!=='night';
  // rain around camera (pooled points, draw-range capped by perf)
  rainPoints.visible=t.rain>0;
  if(rainPoints.visible){
    const n=Math.floor(Q[quality].rain*perf.particleMul);
    rainPoints.geometry.setDrawRange(0,n);
    const cx=camera3.position.x, cz=camera3.position.z;
    for(let i=0;i<n;i++){
      rainPos[i*3+1]-=dt*34; rainPos[i*3]+=dt*3.2;
      if(rainPos[i*3+1]<0){ rainPos[i*3+1]=rnd(22,30); rainPos[i*3]=cx+rnd(-34,34); rainPos[i*3+2]=cz+rnd(-34,34); }
    }
    rainGeo.attributes.position.needsUpdate=true;
    if(Math.random()<dt*16) burst(cx+rnd(-13,13),.14,cz+rnd(-13,13),0xbfe6ff,2,1,.7,.35); // splash
  }
  // player headlamp at night / rain
  const lampOn=(weatherName==='night'||weatherName==='rain')&&inGame;
  headlamp.intensity=lerp(headlamp.intensity,lampOn?2.4:0,k);
  if(headlamp.intensity>.02){
    headlamp.position.set(W2X(myPos.x),2.3+playerJumpY,W2Z(myPos.y));
    headlamp.target.position.set(W2X(myPos.x)+Math.cos(camYaw)*17,.7,W2Z(myPos.y)+Math.sin(camYaw)*17);
  }
  stars.position.set(camera3.position.x,0,camera3.position.z);
}

// ---------- controls + camera ----------
let camYaw=-Math.PI/2, camPitch=.34, aiming=false, sprinting=false;
let playerJumpY=0, jumpVy=0, grounded=true, reloadQueued=false, wasInGame=false;
let myStance='stand', mySwimming=false, zipY=0, boostVx=0, boostVy=0, emoteIdx=0;
const EMOTES=['dance','wave','laugh'];
function act(name){
  const args=Array.prototype.slice.call(arguments,1);
  try{
    const A=window.__actions;
    if(A&&typeof A[name]==='function'){ A[name].apply(null,args); return true; }
  }catch(e){}
  return false;
}
function setStanceLocal(st){
  myStance=st;
  const m=me(); if(m) m.stance=st;
  if(!act('setStance',st)&&typeof solo!=='undefined'&&!solo.active&&typeof sendState==='function') sendState(true);
}
function toggleStance(st){ setStanceLocal(myStance===st?'stand':st); beep(st==='prone'?300:420,.06,'sine',.03); }
// local fallbacks only when the logic layer provides no __actions
function fallbackAction(name){
  const m=me(); if(!m||!snap) return;
  const now=performance.now();
  if(name==='gloo'&&(m.gloo==null||m.gloo>0)){
    if(m.gloo!=null)m.gloo--;
    (snap.gloo=snap.gloo||[]).push({id:'g'+now,x:myPos.x+Math.cos(camYaw)*46,y:myPos.y+Math.sin(camYaw)*46,angle:camYaw,hp:220,maxHp:220});
    burst(W2X(myPos.x)+Math.cos(camYaw)*4.6,1.2,W2Z(myPos.y)+Math.sin(camYaw)*4.6,0xbfeaff,14,2.4,2.6,.5);
    beep(880,.12,'sine',.05);
  } else if(name==='grenade'&&(m.grenades==null||m.grenades>0)){
    if(m.grenades!=null)m.grenades--;
    (snap.grenades=snap.grenades||[]).push({id:'n'+now,x:myPos.x,y:myPos.y,h:14,angle:camYaw});
    beep(520,.08,'square',.04);
  } else if(name==='medkit'&&(m.medkits==null||m.medkits>0)){
    if(m.medkits!=null)m.medkits--;
    m.hp=Math.min(m.maxHp||100,(m.hp||0)+45);
    burst(W2X(myPos.x),1.4,W2Z(myPos.y),0x75f94c,16,1.8,2.6,.7);
    beep(990,.14,'sine',.05);
  } else if(name==='ability'){
    m.shieldUntil=now+5000; m.revealUntil=now+6000; m.abilityCdUntil=now+20000;
    beep(1240,.16,'sine',.06);
  } else if(name==='emote'){
    m.emote=EMOTES[emoteIdx++%EMOTES.length]; m.emoteUntil=now+4200;
  }
}
function doAction(name){
  if(!inGame) return;
  const args=Array.prototype.slice.call(arguments,1);
  if(!act.apply(null,[name].concat(args))) fallbackAction(name);
}
// engine hum (own oscillator, respects mute)
let engineCtx=null,engineOsc=null,engineGain=null;
function engineHum(speed,on){
  try{
    const isMuted=(typeof muted!=='undefined'&&muted);
    if(on&&!isMuted){
      if(!engineCtx){
        engineCtx=new (window.AudioContext||window.webkitAudioContext)();
        engineOsc=engineCtx.createOscillator(); engineGain=engineCtx.createGain();
        engineOsc.type='sawtooth'; engineGain.gain.value=0;
        const filt=engineCtx.createBiquadFilter(); filt.type='lowpass'; filt.frequency.value=420;
        engineOsc.connect(filt).connect(engineGain).connect(engineCtx.destination);
        engineOsc.start();
      }
      if(engineCtx.state==='suspended') engineCtx.resume();
      engineOsc.frequency.setTargetAtTime(52+Math.abs(speed)*.17,engineCtx.currentTime,.08);
      engineGain.gain.setTargetAtTime(.016+Math.min(.02,Math.abs(speed)*.00003),engineCtx.currentTime,.1);
    } else if(engineGain){
      engineGain.gain.setTargetAtTime(0,engineCtx.currentTime,.08);
    }
  }catch(e){}
}
const SHOT_SOUND={pistol:[620,.05,'square',.026],smg:[540,.035,'square',.02],shotgun:[140,.16,'sawtooth',.06],
  rifle:[440,.05,'square',.03],sniper:[105,.22,'sawtooth',.065],minigun:[700,.03,'square',.018]};
function shotSound(weapon,silenced){
  const pr=SHOT_SOUND[weapon]||SHOT_SOUND.rifle;
  beep(silenced?pr[0]*1.7:pr[0],silenced?.035:pr[1],silenced?'sine':pr[2],silenced?.008:pr[3]);
  if(!silenced&&(weapon==='shotgun'||weapon==='sniper')) setTimeout(()=>beep(pr[0]*.55,.14,'triangle',.035),45);
}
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
  if(!inGame||e.repeat) return;
  if(k===' '){ e.preventDefault(); doJump(); }
  else if(k==='r') doReload();
  else if(k==='c') toggleStance('crouch');
  else if(k==='z') toggleStance('prone');
  else if(k==='g') doAction('gloo');
  else if(k==='f') doAction('ability');
  else if(k==='h') doAction('medkit');
  else if(k==='v') doAction('grenade');
  else if(k==='e') doAction('interact');
  else if(k==='b') doAction('emote');
  else if(k==='q'||k==='tab'){ e.preventDefault();
    if(!act('swapNext')){ const b=document.getElementById('swapBtn'); b&&b.click(); } }
  else if(k>='1'&&k<='6'){
    const m=me();
    const brSlots=m&&Array.isArray(m.slots)&&m.slots.length;
    if(brSlots&&k<='3'){ if(!act('swapSlot',+k-1)){ m.slot=+k-1;
      const sw=m.slots[m.slot]; if(sw) save.weapon=typeof sw==='string'?sw:(sw.key||sw.weapon||save.weapon); } }
    else { const w=WEAPONS[+k-1]; if(w&&save.owned.includes(w.key)){ save.weapon=w.key; persist(); if(!solo.active) sendState(true); } }
  }
});
addEventListener('keyup',e=>{ if(e.key.toLowerCase()==='shift') sprinting=false; });
function doJump(){
  if(!inGame) return;
  const m=me();
  if(m&&m.inVehicle){ doAction('interact'); return; }
  if(myStance==='prone'){ setStanceLocal('stand'); return; }
  if(grounded){ grounded=false; jumpVy=mySwimming?4.2:6.4; beep(340,.07,'sine',.03); }
}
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
[['glooBtn','gloo'],['grenadeBtn','grenade'],['medkitBtn','medkit'],['abilityBtn','ability'],
 ['interactBtn','interact'],['emoteBtn','emote']].forEach(([id,a])=>bindHold(id,()=>doAction(a)));
bindHold('crouchBtn',()=>toggleStance('crouch'));
bindHold('proneBtn',()=>toggleStance('prone'));
const qSel=document.getElementById('qualitySel');
if(qSel){ qSel.value=quality;
  qSel.onchange=()=>{ quality=qSel.value; save.quality=quality; persist(); applyQuality(); beep(760,.07,'square'); }; }

function updatePlayer(dt){
  const m=me(); if(!m) return;
  if(m.stance&&m.stance!==myStance) myStance=m.stance;
  if(window.__rocketJump){
    window.__rocketJump=false;
    grounded=false; jumpVy=13.5;
    boostVx=Math.cos(camYaw)*430; boostVy=Math.sin(camYaw)*430;
    burst(W2X(myPos.x),.5,W2Z(myPos.y),0xff9f43,30,4.5,4,.8);
    shake=Math.max(shake,9); beep(90,.3,'sawtooth',.07);
  }
  if(boostVx||boostVy){
    myPos.x+=boostVx*dt; myPos.y+=boostVy*dt;
    const decay=Math.pow(.12,dt); boostVx*=decay; boostVy*=decay;
    if(Math.abs(boostVx)<4)boostVx=0; if(Math.abs(boostVy)<4)boostVy=0;
    collideLocal(myPos,18);
  }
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
  // ---- zipline travel ----
  if(m.zipline&&snap&&snap.ziplines){
    const z=snap.ziplines.find(q=>q.id===m.zipline.id);
    if(z){
      const lineLen=Math.hypot(z.x2-z.x1,z.y2-z.y1)||1;
      const dir=m.zipline.dir||1;
      m.zipline.t=clamp((m.zipline.t||0)+dir*dt*540/lineLen,0,1);
      const t=m.zipline.t;
      myPos.x=lerp(z.x1,z.x2,t); myPos.y=lerp(z.y1,z.y2,t);
      zipY=5.0-Math.sin(t*Math.PI)*.85;
      myAngle=Math.atan2((z.y2-z.y1)*dir,(z.x2-z.x1)*dir);
      camYaw=angLerp(camYaw,myAngle,dt*2.2);
      if(Math.random()<dt*20) burst(W2X(myPos.x),zipY+2.4,W2Z(myPos.y),0xffc45c,1,.6,.6,.25);
      if(t>=1||t<=0){ m.zipline=null; zipY=0; grounded=true; playerJumpY=0;
        if(typeof solo!=='undefined'&&!solo.active) sendState(true); beep(760,.09,'sine',.04); }
      engineHum(0,false);
      return;
    }
    m.zipline=null; zipY=0;
  } else zipY=0;
  // ---- vehicle driving ----
  mySwimming=false;
  if(m.inVehicle&&snap&&snap.vehicles){
    const v=snap.vehicles.find(q=>q.id===m.inVehicle||q.driverId===myId);
    if(v){
      const isBoat=v.type==='boat';
      const wet=inWater(v.x,v.y);
      const maxSp=(isBoat?540:660)*(wet&&!isBoat?.34:1);
      v.speed=v.speed||0;
      v.speed+=fwd*(isBoat?300:420)*dt;
      v.speed-=v.speed*(fwd!==0?.35:.85)*dt;               // drag / coast
      v.speed=clamp(v.speed,-190,maxSp);
      if(Math.abs(v.speed)>6) v.angle=(v.angle||0)+strafe*dt*1.55*Math.sign(v.speed)*clamp(Math.abs(v.speed)/260,.35,1);
      const nx=v.x+Math.cos(v.angle)*v.speed*dt;
      const ny=v.y+Math.sin(v.angle)*v.speed*dt;
      if(isBoat&&!inWater(nx,ny)){ v.speed*=.25; }          // boat stays in water
      else { v.x=clamp(nx,26,WORLD.w-26); v.y=clamp(ny,26,WORLD.h-26);
        if(!isBoat) collideLocal(v,26); }
      myPos.x=v.x; myPos.y=v.y; myAngle=v.angle;
      m.x=v.x; m.y=v.y; m.angle=v.angle;
      if(Math.abs(v.speed)>90) camYaw=angLerp(camYaw,v.angle,dt*.85);
      if(isBoat&&Math.abs(v.speed)>70&&Math.random()<dt*22)
        burst(W2X(v.x-Math.cos(v.angle)*34),.25,W2Z(v.y-Math.sin(v.angle)*34),0xbfe6ff,4,2,1.6,.6);
      if(!isBoat&&wet&&Math.abs(v.speed)>50&&Math.random()<dt*16)
        burst(W2X(v.x),.3,W2Z(v.y),0xbfe6ff,4,2.2,1.8,.55);
      engineHum(v.speed,true);
      if(m.hp<prevHp){ shake=Math.max(shake,8); }
      prevHp=m.hp;
      return;
    }
  }
  engineHum(0,false);
  mySwimming=!!m.swimming||inWater(myPos.x,myPos.y);
  if(mySwimming&&Math.random()<dt*7)
    burst(W2X(myPos.x),.16,W2Z(myPos.y),0xbfe6ff,3,1.4,1.1,.5);
  const sprint=(sprinting||len>.92)&&myStance==='stand'&&!mySwimming&&!aiming;
  if(len>.1){
    const stanceMul=myStance==='prone'?.32:myStance==='crouch'?.55:1;
    const sp=245*(sprint?1.42:1)*(aiming?.52:1)*stanceMul*(mySwimming?.46:1)*Math.min(1,len);
    const fx=Math.cos(camYaw), fy=Math.sin(camYaw);
    const rx=-Math.sin(camYaw), ry=Math.cos(camYaw);
    myPos.x+=(fx*fwd+rx*strafe)/len*sp*dt*Math.min(1,len)* (len>1?1:1);
    myPos.y+=(fy*fwd+ry*strafe)/len*sp*dt*Math.min(1,len);
    myPos.x=clamp(myPos.x,18,WORLD.w-18); myPos.y=clamp(myPos.y,18,WORLD.h-18);
    collideLocal(myPos,18);
    if(!mySwimming&&Math.random()<dt*(sprint?7:4.5))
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
      muzzle(gx,(myStance==='prone'?.55:myStance==='crouch'?1.05:1.42)+playerJumpY,gz,save.weapon==='shotgun'||save.weapon==='sniper');
      ejectCasing(W2X(myPos.x),1.45+playerJumpY,W2Z(myPos.y),myAngle);
      shake=Math.max(shake,save.weapon==='sniper'||save.weapon==='shotgun'?5:1.6);
      shotSound(m.weapon||save.weapon,!!(m.attach&&m.attach.silencer));
    }
  }
  lastAmmo=m.ammo;
  if(m.hp<prevHp){ shake=Math.max(shake,8); beep(140,.15,'sawtooth',.08);
    const v=document.getElementById('dmgVin'); if(v){ v.style.opacity=.85; setTimeout(()=>v.style.opacity=0,160); } }
  prevHp=m.hp;
}
function updateCamera(dt,now){
  const px=W2X(myPos.x), pz=W2Z(myPos.y);
  const m=me();
  const victory=isVictory();
  if(victory){
    const a=now*.00045;
    _camTarget.set(px+Math.cos(a)*8.5,3.4+Math.sin(now*.001)*.7,pz+Math.sin(a)*8.5);
    camera3.position.lerp(_camTarget,.045);
    camera3.lookAt(px,1.5,pz);
    if(camera3.fov!==52){ camera3.fov=lerp(camera3.fov,52,.08); camera3.updateProjectionMatrix(); }
    sun.position.set(px+sunOff[0],sunOff[1],pz+sunOff[2]); sun.target.position.set(px,0,pz);
    return;
  }
  const driving=!!(m&&m.inVehicle);
  const slowmo=!!(snap&&snap.slowmoUntil&&now<snap.slowmoUntil);
  const dist=aiming?3.6:driving?10.5:slowmo?4.6:6.4, shoulder=aiming?.85:driving?.4:1.15;
  const fx=Math.cos(camYaw), fz=Math.sin(camYaw);
  const rx=-Math.sin(camYaw), rz=Math.cos(camYaw);
  const stanceH=myStance==='prone'?.75:myStance==='crouch'?1.45:mySwimming?1.25:2.1;
  const camH=stanceH+Math.sin(camPitch)*dist;
  const back=Math.cos(camPitch)*dist;
  let cx=px-fx*back+rx*shoulder, cz=pz-fz*back+rz*shoulder;
  let cy=camH+(playerJumpY+zipY)*.75;
  cy=Math.max(cy,.7);
  _camTarget.set(cx,cy,cz);
  camera3.position.lerp(_camTarget,inGame?.5:1);
  if(shake>0){ camera3.position.x+=(Math.random()-.5)*shake*.02;
    camera3.position.y+=(Math.random()-.5)*shake*.02; shake*=.86; if(shake<.4)shake=0; }
  camera3.lookAt(px+fx*7,(myStance==='prone'?.6:1.55)+(playerJumpY+zipY)*.8-Math.tan(camPitch)*2.2,pz+fz*7);
  const targetFov=aiming?(save.weapon==='sniper'?30:44):slowmo?46:58;
  if(Math.abs(camera3.fov-targetFov)>.2){ camera3.fov=lerp(camera3.fov,targetFov,.18); camera3.updateProjectionMatrix(); }
  sun.position.set(px+sunOff[0],sunOff[1],pz+sunOff[2]); sun.target.position.set(px,0,pz);
}

// ---------- HUD + minimap ----------
const mmCanvas=document.getElementById('minimap');
const mmCtx=mmCanvas?mmCanvas.getContext('2d'):null;
let hudEls=null, lastFeedSig='', lastMinimapAt=0;
const _hudTextCache={};
function setText(el,txt){ if(el&&_hudTextCache[el.id]!==txt){ _hudTextCache[el.id]=txt; el.textContent=txt; } }
function ensureHud(){
  if(hudEls) return hudEls;
  const host=document.getElementById('hud')||document.getElementById('game')||document.body;
  const mk=(id,css)=>{
    let el=document.getElementById(id);
    if(!el){ el=document.createElement('div'); el.id=id; el.style.cssText=css; host.appendChild(el); }
    return el;
  };
  const pillCss='position:absolute;background:rgba(8,12,34,.72);border:2px solid rgba(255,255,255,.25);'+
    'border-radius:999px;padding:5px 14px;font-size:15px;font-weight:800;color:#fff;pointer-events:none;z-index:5;display:none';
  hudEls={
    alive: mk('alivePill',pillCss+';top:52px;left:50%;transform:translateX(-50%)'),
    zone:  mk('zonePill',pillCss+';top:92px;left:50%;transform:translateX(-50%);color:#8fd8ff'),
    inv:   mk('invPill',pillCss+';bottom:168px;left:14px;font-size:14px'),
    ability:mk('abilityPill',pillCss+';bottom:212px;left:14px;font-size:14px;color:#ffdd46'),
    slots: mk('slotsPill',pillCss+';bottom:76px;left:50%;transform:translateX(-50%);font-size:17px;letter-spacing:2px'),
    feed:  mk('killFeed','position:absolute;top:132px;left:12px;z-index:5;pointer-events:none;'+
      'font-weight:800;font-size:13px;color:#fff;text-shadow:0 2px 3px #000;line-height:1.75;direction:rtl'),
    hit:   mk('hitmarker','position:absolute;left:50%;top:50%;width:34px;height:34px;margin:-17px;z-index:6;'+
      'pointer-events:none;opacity:0;color:#fff;font-size:30px;font-weight:900;text-align:center;line-height:34px;'+
      'text-shadow:0 0 6px #e93323;transition:opacity .18s'),
    barTop:mk('letterboxTop','position:fixed;left:0;right:0;top:0;height:0;background:#000;z-index:7;pointer-events:none;transition:height .45s'),
    barBot:mk('letterboxBot','position:fixed;left:0;right:0;bottom:0;height:0;background:#000;z-index:7;pointer-events:none;transition:height .45s'),
  };
  hudEls.hit.textContent='✕';
  // pooled floating damage numbers (no DOM creation per hit)
  hudEls.dmgPool=[];
  for(let i=0;i<24;i++){
    const d=document.createElement('div');
    d.style.cssText='position:fixed;z-index:6;pointer-events:none;font-weight:900;color:#fff;'+
      'text-shadow:0 2px 3px #000;opacity:0;transform:translate(-50%,-50%);transition:transform .65s ease-out,opacity .65s';
    host.appendChild(d); hudEls.dmgPool.push(d);
  }
  hudEls.dmgIdx=0;
  return hudEls;
}
const _seenHits=new Set();
function showHitEvents(now){
  const list=snap&&snap.hitEvents;
  if(!list||!list.length) return;
  const els=ensureHud();
  for(const h of list){
    if(!h||h.id==null||_seenHits.has(h.id)) continue;
    _seenHits.add(h.id);
    if(_seenHits.size>400) _seenHits.clear();
    els.hit.style.opacity=1;
    els.hit.style.color=h.head?'#ffdd46':'#fff';
    els.hit.style.transform=h.head?'scale(1.45)':'scale(1)';
    setTimeout(()=>{ els.hit.style.opacity=0; },130);
    beep(h.head?1500:1150,.045,'sine',.035);
    // project world -> screen for the damage number
    _projV.set(W2X(h.x),1.9,W2Z(h.y)).project(camera3);
    if(_projV.z>1) continue;
    const sx=(_projV.x*.5+.5)*innerWidth, sy=(-_projV.y*.5+.5)*innerHeight;
    const d=els.dmgPool[els.dmgIdx++%els.dmgPool.length];
    d.textContent=(h.head?'🎯 ':'')+Math.round(h.dmg||0);
    d.style.left=sx+'px'; d.style.top=sy+'px';
    d.style.fontSize=h.head?'27px':'20px';
    d.style.color=h.head?'#ffdd46':'#ffffff';
    d.style.transition='none'; d.style.opacity=1;
    d.style.transform='translate(-50%,-50%)';
    requestAnimationFrame(()=>{ d.style.transition='transform .65s ease-out,opacity .65s';
      d.style.transform='translate(-50%,-190%)'; d.style.opacity=0; });
  }
}
function isVictory(){
  if(!snap) return false;
  if(snap.winnerId!=null) return snap.winnerId===myId;
  const res=document.getElementById('results');
  const resVisible=res&&res.style.display&&res.style.display!=='none';
  const m=me();
  return !!(resVisible&&snap.mode==='br'&&m&&!m.dead);
}
function updateHud(){
  if(!snap) return;
  const els=ensureHud();
  const now=performance.now();
  const m=me();
  if(m){
    setText($('hpPill'),'❤️ '+Math.ceil(m.hp)+(m.vest?'  🦺'+m.vest:'')+(m.helmet?'  ⛑️'+m.helmet:''));
    $('hpFill').style.width=Math.max(0,m.hp/(m.maxHp||100)*100)+'%';
    setText($('scorePill'),'⭐ '+(m.score||0)+'   🪙 '+save.coins);
    const w=WEAPONS.find(x=>x.key===m.weapon);
    setText($('ammoPill'),(w?w.icon+' '+w.name+' ':'')+(m.reloading?'بيعمّر…':(m.ammo!=null?m.ammo:'∞')+' / ∞'));
    $('deadMsg').style.display=m.dead?'flex':'none';
    if(m.dead) setText($('deadMsg'),solo.active&&solo.mode==='zombie'
      ?'وقعت! زميلك جاي ينقذك…':(snap.mode==='br'?'وقعت! 💀':'متّ! هترجع بعد ثواني…'));
    const ch=document.getElementById('crosshair');
    if(ch) ch.style.display=m.dead?'none':'block';
    // inventory + ability + slots (BR extras, hidden when absent)
    const hasInv=m.gloo!=null||m.grenades!=null||m.medkits!=null;
    els.inv.style.display=hasInv?'block':'none';
    if(hasInv) setText(els.inv,'🧊 '+(m.gloo||0)+'   💣 '+(m.grenades||0)+'   🩹 '+(m.medkits||0)+
      (myStance==='crouch'?'   🧎 قاعد':myStance==='prone'?'   🛌 نايم':mySwimming?'   🏊 بيعوم':''));
    const hasAbility=!!(m.ability||m.abilityCdUntil);
    els.ability.style.display=hasAbility?'block':'none';
    if(hasAbility){
      let abName='قدرة',abIcon='⚡';
      try{ if(typeof ABILITIES!=='undefined'&&Array.isArray(ABILITIES)){
        const f=ABILITIES.find(a=>a&&(a.id===m.ability||a.name===m.ability));
        if(f){ abName=f.name||abName; abIcon=f.icon||abIcon; } } }catch(e){}
      const cd=m.abilityCdUntil?Math.max(0,Math.ceil((m.abilityCdUntil-now)/1000)):0;
      setText(els.ability,abIcon+' '+abName+(cd>0?'  ⏳ '+cd+'ث':'  ✅ جاهزة (F)'));
      els.ability.style.opacity=cd>0?.65:1;
    }
    const hasSlots=Array.isArray(m.slots)&&m.slots.length>0;
    els.slots.style.display=hasSlots?'block':'none';
    if(hasSlots){
      let txt='';
      for(let i=0;i<m.slots.length;i++){
        const sw=m.slots[i], key=typeof sw==='string'?sw:(sw&&(sw.key||sw.weapon));
        const wd=WEAPONS.find(x=>x.key===key);
        txt+=(i===(m.slot||0)?'【':' ')+(wd?wd.icon:'🔫')+(i===(m.slot||0)?'】':' ')+' ';
      }
      setText(els.slots,txt.trim());
    }
  }
  // alive count + zone status
  const aliveN=snap.alive!=null?snap.alive
    :((snap.players||[]).filter(p=>!p.dead).length+(snap.bots||[]).filter(b=>!b.dead).length);
  const showAlive=snap.mode==='br'||snap.alive!=null||snap.zone;
  els.alive.style.display=showAlive?'block':'none';
  if(showAlive) setText(els.alive,'👥 باقي '+aliveN);
  const zn=snap.zone;
  els.zone.style.display=zn?'block':'none';
  if(zn){
    let txt='🌀 الزون';
    if(zn.shrinksAt){
      const left=Math.max(0,Math.ceil((zn.shrinksAt-Date.now())/1000));
      txt+=left>0?' بيصغر بعد '+left+'ث':' بيصغر دلوقتي! 🏃';
    }
    if(zn.phase!=null) txt+='  • مرحلة '+zn.phase;
    const outside=m&&Math.hypot(myPos.x-zn.x,myPos.y-zn.y)>zn.r;
    if(outside) txt='⚠️ انت بره الزون! اجري للدايرة!';
    setText(els.zone,txt);
    els.zone.style.color=outside?'#ff8a80':'#8fd8ff';
    els.zone.style.borderColor=outside?'#e93323':'rgba(255,255,255,.25)';
  }
  // kill feed
  const feed=snap.feed;
  if(Array.isArray(feed)){
    const sig=feed.length+'|'+(feed.length?JSON.stringify(feed[feed.length-1]):'');
    if(sig!==lastFeedSig){
      lastFeedSig=sig;
      els.feed.innerHTML=feed.slice(-5).map(f=>{
        const t=typeof f==='string'?f:(f.text||((f.killer||'?')+' ⚔️ '+(f.victim||'?')+(f.weapon?' ('+f.weapon+')':'')));
        return '<div>'+String(t).replace(/</g,'&lt;')+'</div>';
      }).join('');
    }
  } else if(lastFeedSig){ lastFeedSig=''; els.feed.innerHTML=''; }
  showHitEvents(now);
  if(snap.mode==='zombie') setText($('wavePill'),'🧟 الموجة '+Math.max(1,snap.wave||1)+' — باقي '+((snap.zombies||[]).length));
  else if(snap.endsAt){ const left=Math.max(0,Math.ceil((snap.endsAt-Date.now())/1000));
    setText($('wavePill'),'⏱️ '+Math.floor(left/60)+':'+String(left%60).padStart(2,'0')); }
  // minimap throttled (~11fps is plenty, saves mobile CPU)
  if(!mmCtx||now-lastMinimapAt<90) return;
  lastMinimapAt=now;
  const MW=mmCanvas.width||128, MH=mmCanvas.height||96;
  const mm=mmCtx; mm.clearRect(0,0,MW,MH);
  const sx=MW/WORLD.w, sy=MH/WORLD.h;
  // quadrant tints
  mm.fillStyle='rgba(70,80,95,.95)'; mm.fillRect(MW/2,0,MW/2,MH/2);          // city NE
  mm.fillStyle='rgba(95,78,58,.95)'; mm.fillRect(0,0,MW/2,MH/2);             // factory NW
  mm.fillStyle='rgba(38,74,42,.95)'; mm.fillRect(0,MH/2,MW/2,MH/2);          // forest SW
  mm.fillStyle='rgba(110,96,66,.95)'; mm.fillRect(MW/2,MH/2,MW/2,MH/2);      // port SE
  const wr=waterRect();
  mm.fillStyle='#1e6f9e'; mm.fillRect(wr.x*sx,wr.y*sy,wr.w*sx,wr.h*sy);
  mm.fillStyle='rgba(255,255,255,.75)'; mm.font='bold 9px Tahoma'; mm.textAlign='center';
  mm.fillText('مدينة',MW*.75,MH*.14); mm.fillText('مصنع',MW*.25,MH*.14);
  mm.fillText('غابة',MW*.25,MH*.9); mm.fillText('ميناء',MW*.75,MH*.9);
  mm.fillStyle='#8a6b42';
  for(const o of OBSTACLES) mm.fillRect(o.x*sx,o.y*sy,Math.max(1,o.w*sx),Math.max(1,o.h*sy));
  if(snap.ziplines){ mm.strokeStyle='rgba(255,221,70,.8)'; mm.lineWidth=1;
    for(const z of snap.ziplines){ mm.beginPath(); mm.moveTo(z.x1*sx,z.y1*sy); mm.lineTo(z.x2*sx,z.y2*sy); mm.stroke(); } }
  if(snap.loot){ let n=0;
    for(const l of snap.loot){ if(n++>70) break;
      mm.fillStyle='#'+new THREE.Color(rarityColor(l.rarity)).getHexString();
      mm.fillRect(l.x*sx-1.5,l.y*sy-1.5,3,3); } }
  if(snap.airdrop&&snap.airdrop.x!=null){
    mm.fillStyle=Math.floor(now/300)%2?'#ff3b30':'#ffdd46';
    mm.beginPath(); mm.arc(snap.airdrop.x*sx,snap.airdrop.y*sy,4.5,0,7); mm.fill();
    mm.fillStyle='#fff'; mm.font='bold 8px Tahoma'; mm.fillText('📦',snap.airdrop.x*sx,snap.airdrop.y*sy+3);
  }
  if(snap.vehicles){ mm.fillStyle='#ffffff';
    for(const v of snap.vehicles) mm.fillRect(v.x*sx-2.5,v.y*sy-2.5,5,5); }
  mm.fillStyle='#75f94c';
  for(const z of (snap.zombies||[])){ mm.beginPath(); mm.arc(z.x*sx,z.y*sy,z.giant?4:2,0,7); mm.fill(); }
  const revealOn=m&&m.revealUntil&&now<m.revealUntil;
  mm.fillStyle='#ff5a4e';
  for(const b of (snap.bots||[])) if(!b.dead&&(snap.mode!=='br'||revealOn)){
    mm.beginPath(); mm.arc(b.x*sx,b.y*sy,3,0,7); mm.fill(); }
  for(const p of (snap.players||[])){
    if(p.id!==myId&&snap.mode==='br'&&!revealOn) continue;
    mm.fillStyle=p.id===myId?'#ffdd46':'#53b5f9';
    mm.beginPath(); mm.arc((p.id===myId?myPos.x:p.x)*sx,(p.id===myId?myPos.y:p.y)*sy,3.5,0,7); mm.fill();
  }
  if(zn){
    mm.strokeStyle='#53d5f9'; mm.lineWidth=2;
    mm.beginPath(); mm.arc(zn.x*sx,zn.y*sy,zn.r*sx,0,7); mm.stroke();
    if(zn.targetR&&zn.targetR<zn.r){
      mm.strokeStyle='rgba(255,255,255,.85)'; mm.lineWidth=1.2;
      mm.beginPath(); mm.arc(zn.x*sx,zn.y*sy,zn.targetR*sx,0,7); mm.stroke();
    }
    mm.fillStyle='rgba(20,60,160,.18)';
    mm.beginPath(); mm.rect(0,0,MW,MH); mm.arc(zn.x*sx,zn.y*sy,zn.r*sx,0,7,true); mm.fill();
  }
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
    demoGroup.userData.ents.push({ent,rec:{kind:'player',speed:0,angle:a,px:1200+x*10,py:900+z*10,prevHp:100,label:null},
      e:{id:'demo'+x,x:1200+x*10,y:900+z*10,angle:a,hp:100,maxHp:100,weapon:w}});
  }
  for(const [x,z] of [[-11,-4],[12,-7],[4,-13]]){
    const ent=buildZombie(x===4,x+20);
    ent.root.position.set(x,0,z); ent.root.rotation.y=rnd(0,6);
    demoGroup.add(ent.root);
    demoGroup.userData.ents.push({ent,rec:{kind:'zombie',speed:60,angle:0,px:1200+x*10,py:900+z*10,prevHp:100,label:null},
      e:{id:'demoz'+x,x:1200+x*10,y:900+z*10,angle:0,hp:100,maxHp:100,giant:x===4}});
  }
}

// ---------- main loop ----------
let lastT3=performance.now(), loopRunning=false, confettiAt=0;
function loop3(t){
  requestAnimationFrame(loop3);
  const dtRaw=Math.min(.05,(t-lastT3)/1000)||.016; lastT3=t;
  perfTick(dtRaw);
  const now=performance.now();
  const slowmo=!!(snap&&snap.slowmoUntil&&now<snap.slowmoUntil&&inGame);
  const dt=slowmo?dtRaw*.32:dtRaw;               // cinematic slow-mo for world/camera
  const els=ensureHud();
  const barH=slowmo?'7vh':'0';
  if(els.barTop.style.height!==barH){ els.barTop.style.height=barH; els.barBot.style.height=barH; }
  const gameVisible=document.getElementById('game').style.display==='block';
  if(inGame&&!wasInGame){
    camYaw=myAngle||-Math.PI/2; camPitch=.34; lastAmmo=-1; prevBullets.length=0;
    myStance='stand'; zipY=0; boostVx=boostVy=0; _seenHits.clear(); lastFeedSig='';
    if(demoGroup) demoGroup.visible=false;
  }
  wasInGame=inGame;
  if(gameVisible&&snap){
    if(demoGroup) demoGroup.visible=false;
    if(inGame){ updatePlayer(dtRaw); if(solo.active) tickSolo(dtRaw); else sendState(false); }
    syncEntities(dt,now);
    updateCamera(dt,now);
    updateHud();
    if(isVictory()&&now>confettiAt){
      confettiAt=now+380;
      const cols=[0xff5a4e,0xffdd46,0x75f94c,0x53b5f9,0xc56cf0,0xff9f43];
      for(let i=0;i<3;i++)
        burst(W2X(myPos.x)+rnd(-3,3),rnd(2.6,4.4),W2Z(myPos.y)+rnd(-3,3),cols[Math.floor(Math.random()*6)],22,3.4,3.4,1.3);
    }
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
  for(const cl of clouds){ cl.position.x+=dt*1.1; if(cl.position.x>300) cl.position.x=-300; }
  tickWeather(dtRaw,now);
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
window.__g3d={renderer,scene,camera3,entities,perf,syncDynamic,tickWeather,
  setQuality(q){quality=q;applyQuality();},get quality(){return quality;},
  get weather(){return weatherName;},get fps(){return perf.fps;}};
})();
