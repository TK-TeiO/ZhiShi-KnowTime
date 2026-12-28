// 主题值沿用原来的设置。四个色块依次为左页、右页、沙漏、沙流。
type Palette = readonly [string, string, string, string];
export const themeColors = [
  ["松林", "#226c58", ["#1BA181","#1BA181","#133F40","#1BA181"]],
  ["海湾", "#275fa3", ["#007EAD","#14C6BF","#103859","#09ACA9"]],
  ["暮紫", "#7052a2", ["#805BCB","#BB90EE","#4B3476","#9769D6"]],
  ["琥珀", "#995216", ["#FFAC12","#FFD141","#443126","#F39B12"]],
  ["莓果", "#a53359", ["#B72240","#EF445A","#581633","#E1354E"]],
] as const;

export function resolveTheme(value?: string) {
  if (value === "day" || value === "night") return value;
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value)
    ? value.toLowerCase()
    : themeColors[0][1];
}

export function iconPalette(value?: string): Palette {
  const theme = resolveTheme(value);
  if (theme === "day") return ["#373F49","#727F8E","#1D232B","#3C4752"];
  if (theme === "night") return ["#222326","#222326","#222326","#E8A128"];
  const preset = themeColors.find(([, hex]) => hex === theme);
  if (preset) return preset[2];

  // 自定义色只改变图标的色调和明度。限制最亮通道，白色主题色也能在白底上读清。
  const rgb = theme.slice(1).match(/../g)!.map((v) => parseInt(v, 16));
  function shade(factor: number, lift: number) {
    return "#" + rgb.map((c) =>
      Math.round(c * factor + lift).toString(16).padStart(2, "0")
    ).join("");
  }
  const left = shade(0.59, 28);
  return [left, shade(0.6, 53), shade(0.32, 12), left];
}

// 细流版的矢量母版，32 像素及以下使用加宽书缝和沙流的光学小图稿。
const tile = "M 81 4 H 175 C 227 4 252 29 252 81 V 175 C 252 227 227 252 175 252 H 30 C 12 252 4 244 4 226 V 81 C 4 29 29 4 81 4 Z";
const full = [
  "M49 60 Q49 54 56 54 C86 54 108 63 122 78 V123 C104 108 82 101 56 100 Q49 100 49 93Z",
  "M134 123V79 C134 60 155 42 177 34 Q184 31 184 39 V82 C184 86 182 88 177 90 Q153 100 134 123Z",
  "M195 62Q209 57 209 65V93Q209 99 203 99Q179 100 159 113 Q171 102 188 96 Q195 93 195 87Z",
  "M45 111 C74 111 99 117 119 132 Q128 139 137 132 C157 117 182 111 211 111 Q219 111 216 119 C211 133 144 134 144 151 C144 163 198 174 198 212 Q198 220 189 220H67 Q58 220 58 212 C58 174 112 163 112 151 C112 134 45 133 40 119 Q37 111 45 111Z",
  "M75 205 C84 183 111 176 128 159 C145 176 172 183 181 205Z",
  "M82 205 C107 198 125.5 191 125.5 179 V161.36 L128 159 L130.5 161.36 V179 C130.5 191 149 198 174 205Z",
];
const compact = [
  "M49 60 Q49 54 56 54 C86 54 108 63 119 78 V115 C104 102 82 94 56 94 Q49 94 49 87Z",
  "M137 115V79 C137 60 155 42 172 34 Q179 31 179 39 V82 C179 86 177 88 172 90 Q153 100 137 115Z",
  "M195 61Q210 55 210 65V94Q190 94 168 103L195 87Z",
  "M45 114 C74 111 99 117 119 132 Q128 139 137 132 C157 117 182 111 211 114 Q219 113 216 119 C211 133 144 134 144 151 C144 163 198 174 198 212 Q198 220 189 220H67 Q58 220 58 212 C58 174 112 163 112 151 C112 134 45 133 40 119 Q37 113 45 114Z",
  "M74 204 C84 182 110 175 128 158 C146 175 172 182 182 204Z",
  "M80 204 C105 196 123.5 190 123.5 175 V161.96 L128 158 L132.5 161.96 V175 C132.5 190 151 196 176 204Z",
];

export function iconLayers(palette: Palette, size: number) {
  const [left, right, frame, sand] = palette;
  const fills = ["#fff", left, right, frame, frame, "#fff", sand];
  return [tile, ...(size <= 32 ? compact : full)].map((d, i) => ({
    d, fill: fills[i],
  }));
}
