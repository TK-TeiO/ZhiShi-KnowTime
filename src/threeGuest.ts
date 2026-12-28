// This adapter runs only inside QuickJS, after the bundled Three.js build.
// It does not expose WebGL. Export numeric buffers once, and send matrices
// and colors each frame. The renderer independently validates all fields.
export const threeGuest = String.raw`
(()=>{
  const T=globalThis.THREE;
  const color=c=>c?.isColor?c.toArray():[0,0,0];
  function buffer(attr){
    if(!attr)return;
    if(attr.itemSize!==3||attr.count>22000)throw Error("geometry");
    const out=[];
    for(let i=0;i<attr.count;i++){
      out.push(Math.fround(attr.getX(i)),Math.fround(attr.getY(i)),Math.fround(attr.getZ(i)));
    }
    return out.map(n=>Math.round(n*1e5)/1e5);
  }
  class OfflineRenderer{
    constructor(opts={}){
      this.domElement=opts.canvas||document.createElement("canvas");
      this.ctx=this.domElement.getContext("2d");
      this.clearColor=new T.Color(0);
      this.alpha=opts.alpha?0:1;
      this.shadowMap={enabled:false};
      this.ratio=1;
      this.cache=new Map();
    }
    setClearColor(c,a=1){this.clearColor.set(c);this.alpha=a}
    setClearAlpha(a){this.alpha=a}
    getClearColor(c){return c.copy(this.clearColor)}
    setPixelRatio(p){this.ratio=Math.min(2,Math.max(.25,p))}
    getPixelRatio(){return this.ratio}
    getSize(out){return out.set(this.domElement.width/this.ratio,this.domElement.height/this.ratio)}
    setSize(w,h,style=true){
      const canvas=this.domElement;
      canvas.width=Math.min(2048,Math.max(1,Math.floor(w*this.ratio)));
      canvas.height=Math.min(2048,Math.max(1,Math.floor(h*this.ratio)));
      if(style){canvas.style.width=w+"px";canvas.style.height=h+"px"}
    }
    setAnimationLoop(fn){
      cancelAnimationFrame(this.task);
      if(fn){const frame=t=>{this.task=requestAnimationFrame(frame);fn(t)};this.task=requestAnimationFrame(frame)}
    }
    dispose(){this.setAnimationLoop(null);this.cache.clear()}
    render(scene,camera){
      if(scene.background&&!scene.background.isColor||scene.environment)throw Error("texture");
      scene.updateMatrixWorld();camera.updateWorldMatrix(true,false);
      const assets=[],items=[],lights=[],seen=new Map();
      scene.traverseVisible(o=>{
        if(o.isLight){
          if(lights.length>=8)throw Error("lights");
          const pos=o.getWorldPosition(new T.Vector3());
          if(o.isDirectionalLight)pos.sub(o.target.getWorldPosition(new T.Vector3()));
          lights.push({kind:o.type,rgb:color(o.color),power:o.intensity,pos:pos.toArray(),ground:color(o.groundColor)});
          return;
        }
        if(o.isSprite||o.isInstancedMesh||o.isSkinnedMesh)throw Error("mesh");
        if(!o.isMesh&&!o.isLine&&!o.isPoints)return;
        const g=o.geometry,m=o.material;
        if(m?.visible===false)return;
        if(!g?.attributes?.position||!m||Array.isArray(m)||m.isShaderMaterial||m.map||m.normalMap||m.envMap||m.alphaMap)throw Error("material");
        if(items.length>=256)throw Error("instances");
        const key=g.id;
        const rev=[g.attributes.position.version,g.index?.version,g.attributes.normal?.version,g.attributes.color?.version].join(",");
        if(!seen.has(key)&&this.cache.get(key)!==rev){
          if(g.index?.count>90000)throw Error("indices");
          assets.push({id:key,pos:buffer(g.attributes.position),normal:buffer(g.attributes.normal),
            colors:buffer(g.attributes.color),index:g.index?Array.from(g.index.array):undefined});
        }
        seen.set(key,rev);
        items.push({key,world:o.matrixWorld.toArray(),kind:o.isLineSegments?"segments":o.isLineLoop?"loop":o.isLine?"line":o.isPoints?"points":"mesh",
          flat:m.isMeshBasicMaterial,side:m.side,opacity:m.opacity,wire:!!m.wireframe,rgb:color(m.color),glow:color(m.emissive),size:m.size,
          colors:!!m.vertexColors,start:g.drawRange.start,count:Number.isFinite(g.drawRange.count)?g.drawRange.count:undefined});
      });
      this.cache=seen;
      this.ctx.scene({assets,items,lights,projection:camera.projectionMatrix.toArray(),world:camera.matrixWorld.toArray(),
        ortho:!!camera.isOrthographicCamera,bg:color(scene.background||this.clearColor),alpha:scene.background?1:this.alpha});
    }
  }
  T.WebGLRenderer=OfflineRenderer;
})();
`;
