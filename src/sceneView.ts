import {
  AmbientLight, BufferGeometry, Color, DirectionalLight, Float32BufferAttribute, HemisphereLight,
  Line, LineBasicMaterial, LineLoop, LineSegments, Material, Mesh, MeshBasicMaterial,
  MeshLambertMaterial, Object3D, OrthographicCamera, PerspectiveCamera, PointLight,
  Points, PointsMaterial, Scene, WebGLRenderer, type Side,
} from "three";

// The guest never supplies code, shader source, URLs, or renderer options here.
// Reconstruct a bounded subset of the scene with the bundled trusted renderer.
function guard(ok:unknown): asserts ok {if(!ok) throw Error("3d")}
function array(value:unknown,max:number) {
  guard(Array.isArray(value)&&value.length<=max);
  return value;
}
function scalar(v:unknown,min:number,max:number){
  guard(typeof v==="number"&&Number.isFinite(v)&&v>=min&&v<=max);
  return v;
}
function numbers(value:unknown,size:number){
  const a=array(value,size);
  guard(a.length===size);
  for(const v of a)scalar(v,-1e7,1e7);
  return a as number[];
}
function integer(value:unknown,max=1e9){
  guard(Number.isSafeInteger(value));return scalar(value,0,max);
}
function rgb(value:unknown){return new Color().fromArray(numbers(value,3))}
function place(o:Object3D,world:unknown){
  o.matrixAutoUpdate=false;o.matrix.fromArray(numbers(world,16));o.matrixWorldNeedsUpdate=true;
}
function makeGeometry(raw:Record<string,unknown>){
  const geo=new BufferGeometry();
  const n=array(raw.pos,66000).length;
  guard(n>0&&n%3===0);
  for(const [name,data] of [["position",raw.pos],["normal",raw.normal],["color",raw.colors]] as const){
    if(data!==undefined)geo.setAttribute(name,new Float32BufferAttribute(numbers(data,n),3));
  }
  if(raw.index!==undefined){
    const index=array(raw.index,90000);
    for(const i of index)integer(i,n/3-1);
    geo.setIndex(index);
  }
  return geo;
}

export function createScene(canvas:HTMLCanvasElement) {
  const renderer=new WebGLRenderer({canvas,antialias:true,alpha:true,preserveDrawingBuffer:true});
  renderer.setPixelRatio(1);
  const buffers=new Map<number,BufferGeometry>();
  let materials:Material[]=[];
  let width=0,height=0;

  function render(value:unknown){
    guard(value&&typeof value==="object");
    const data=value as Record<string,unknown>;
    const scene=new Scene();
    const camera=data.ortho?new OrthographicCamera():new PerspectiveCamera();
    place(camera,data.world);
    camera.projectionMatrix.fromArray(numbers(data.projection,16));
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    if(width!==canvas.width||height!==canvas.height){
      width=integer(canvas.width,2048);height=integer(canvas.height,2048);
      guard(width*height>0&&width*height<=3200000);
      renderer.setSize(width,height,false);
    }
    renderer.setClearColor(rgb(data.bg),scalar(data.alpha,0,1));

    for(const light of array(data.lights,8)){
      const power=scalar(light.power,0,1e6),c=rgb(light.rgb);
      const source=light.kind==="DirectionalLight"?new DirectionalLight(c,power):
        light.kind==="HemisphereLight"?new HemisphereLight(c,rgb(light.ground),power):
        light.kind==="PointLight"||light.kind==="SpotLight"?new PointLight(c,power):new AmbientLight(c,power);
      source.position.fromArray(numbers(light.pos,3));scene.add(source);
    }
    for(const asset of array(data.assets,128)){
      const id=integer(asset.id);
      buffers.get(id)?.dispose();
      buffers.set(id,makeGeometry(asset));
    }
    const keep=new Set<number>();
    const previous=materials;
    materials=[];
    let total=0;
    try{
      for(const item of array(data.items,256)){
        const id=integer(item.key);
        const geo=buffers.get(id);
        guard(geo);
        keep.add(id);
        const n=geo.index?.count??geo.attributes.position.count;
        total+=n;guard(total<=600000);
        geo.setDrawRange(integer(item.start),integer(item.count??n));
        const opacity=scalar(item.opacity,0,1);
        const args={color:rgb(item.rgb),opacity,transparent:opacity<1,vertexColors:!!item.colors};
        let obj:Mesh|Line|Points;
        if(item.kind==="mesh"){
          const params={...args,wireframe:!!item.wire,side:integer(item.side,2) as Side};
          if(!item.flat&&!geo.attributes.normal)geo.computeVertexNormals();
          const mat=item.flat?new MeshBasicMaterial(params):
            new MeshLambertMaterial({...params,emissive:rgb(item.glow)});
          obj=new Mesh(geo,mat);
        }else if(item.kind==="points"){
          obj=new Points(geo,new PointsMaterial({...args,size:scalar(item.size,0,256)}));
        }else{
          const Type=item.kind==="segments"?LineSegments:item.kind==="loop"?LineLoop:Line;
          obj=new Type(geo,new LineBasicMaterial(args));
        }
        materials.push(obj.material as Material);
        place(obj,item.world);scene.add(obj);
      }
      for(const [id,geo] of buffers) if(!keep.has(id)){geo.dispose();buffers.delete(id)}
      renderer.render(scene,camera);
    }finally{
      for(const m of previous)m.dispose();
    }
  }
  function dispose(){
    for(const g of buffers.values())g.dispose();
    for(const m of materials)m.dispose();
    renderer.dispose();renderer.forceContextLoss();
  }
  return {render,dispose};
}
