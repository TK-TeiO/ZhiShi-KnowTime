import type { Diagram } from "./diagramSpec.ts";

// Only the controls needed to reconstruct a view belong here. Content always
// comes from the original diagram. Playback is deliberately never resumed.
export type NativeSnapshot =
  | { kind: "steps"; index: number; speed: number; expanded: boolean }
  | { kind: "tcp"; index: number; speed: number; client: number; server: number; loss: boolean }
  | { kind: "scale"; qty: number }
  | { kind: "trend"; selected: number }
  | { kind: "compare"; sorted: boolean };

export const playbackSpeeds = [0.5, 1, 1.5, 2];
export const maxQuantity = (base: number) => Math.max(12, base * 5);

function integer(n: unknown, min: number, max: number): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= min && n <= max;
}

export function readNativeSnapshot(raw: unknown, spec: Diagram): NativeSnapshot | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
  const data = raw as Record<string, unknown>;
  if (spec.kind !== data.kind) return;
  // Rebuild the object rather than retaining arbitrary fields from an import.
  switch (spec.kind) {
    case "steps":
    case "tcp": {
      const { index, speed, expanded, client, server, loss } = data;
      const last = spec.kind === "steps" ? spec.sequence.steps.length - 1 : 2;
      if (!integer(index, 0, last) || typeof speed !== "number" || !playbackSpeeds.includes(speed)) return;
      if (spec.kind === "steps") {
        if (typeof expanded !== "boolean" || (expanded && last < 8)) return;
        return { kind: "steps", index, speed, expanded };
      }
      if (!integer(client, 0, 0xffffffff) || !integer(server, 0, 0xffffffff) || typeof loss !== "boolean") return;
      return { kind: "tcp", index, speed, client, server, loss };
    }
    case "scale":
      if (integer(data.qty, 1, maxQuantity(spec.base))) return { kind: "scale", qty: data.qty };
      return;
    case "trend":
      if (integer(data.selected, 0, spec.values.length - 1)) return { kind: "trend", selected: data.selected };
      return;
    case "compare":
      if (typeof data.sorted === "boolean") return { kind: "compare", sorted: data.sorted };
      return;
  }
}
