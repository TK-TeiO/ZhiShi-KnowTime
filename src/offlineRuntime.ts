import three from "../node_modules/three/build/three.min.js?raw";
import controls from "../node_modules/three/examples/jsm/controls/OrbitControls.js?raw";
import chart from "../node_modules/chart.js/dist/chart.umd.js?raw";
import matter from "../node_modules/matter-js/build/matter.min.js?raw";
import { threeGuest } from "./threeGuest.ts";
import { dependencies } from "./offlineLibraries.ts";

const orbit = controls
  .replace(/import\s*\{([^}]+)\}\s*from 'three';/, "const {$1}=globalThis.THREE;")
  .replace(/export \{ OrbitControls \};/, "globalThis.OrbitControls=THREE.OrbitControls=OrbitControls;");

// Chart.js needs a browser-sized container and a minimal CSSStyleDeclaration.
// Use the library's own layout, event, dataset and animation code.
const chartEnv=String.raw`
globalThis.MutationObserver=class {observe(){}disconnect(){}takeRecords(){return []}};
if(!document.defaultView?.getComputedStyle)
 Object.defineProperty(document,"defaultView",{value:globalThis});
`;
export function installLibraries(html:string,run:(code:string)=>void){
  for(const id of dependencies(html)){
    switch(id){
      case "three":run(three);run(threeGuest);break;
      case "orbit":run("(()=>{"+orbit+"})();");break;
      case "chart":run(chartEnv);run(chart);break;
      case "matter":run(matter);break;
    }
  }
}
