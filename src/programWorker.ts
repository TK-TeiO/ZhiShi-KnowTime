import {
  newQuickJSWASMModuleFromVariant,
  type QuickJSContext,
} from "quickjs-emscripten-core";
import variant from "@jitl/quickjs-singlefile-browser-release-sync";
// Vite serves the standalone virtual DOM as text, never a host DOM.
import virtualSource from "linkedom/worker?raw";
import { dependencies } from "./offlineLibraries.ts";
import { guestSource } from "./programGuest.ts";

let vm: QuickJSContext;
let deadline = 0;
function run(code: string, wantText = false) {
  const result = vm.evalCode(code, "demo.js", { type: "global" });
  if (result.error) {
    result.error.dispose();
    throw Error("script");
  }
  const value = result.value;
  try {
    if (!wantText) return "";
    if (vm.typeof(value) !== "string") throw Error("type");
    const s = vm.getString(value);
    if (s.length > 650000) throw Error("limit");
    return s;
  } finally {
    value.dispose();
  }
}

// No host functions, network, filesystem, module loader or Tauri bindings.
// Every request has a VM interrupt budget and an independent host watchdog.
self.onmessage = async ({ data }) => {
  try {
    if (!vm) {
      const offline=dependencies(data.html).length ? await import("./offlineRuntime.ts") : null;
      const lib = await newQuickJSWASMModuleFromVariant(variant);
      vm = lib.newContext();
      vm.runtime.setMemoryLimit((offline ? 48 : 24) * 1024 * 1024);
      vm.runtime.setMaxStackSize(512 * 1024);
      vm.runtime.setInterruptHandler(() => performance.now() > deadline);
      deadline = performance.now() + 1300;
      const source = run(
        guestSource(virtualSource, data.html, data.width, data.theme, data.seed),
        true,
      );
      if(offline){
        deadline=performance.now()+2100;
        offline.installLibraries(data.html,run);
      }
      deadline = performance.now() + (offline ? 1000 : 600);
      run(source);
      run("__ready()");
    } else deadline = performance.now() + (data.boxes?.length || data.events?.length ? 340 : 180);
    const jobs = vm.runtime.executePendingJobs(40);
    if (jobs.error) {
      jobs.error.dispose();
      throw Error("jobs");
    }
    const result = run(
      "__step(" +
        JSON.stringify({
          time: data.time,
          width: data.width,
          events: data.events,
          boxes: data.boxes,
        }) +
        ")",
      true,
    );
    self.postMessage(result);
  } catch {
    self.postMessage(null);
  }
};
