import {
  SlidersHorizontal,
  MessagesSquare,
  PawPrint,
  ShieldCheck,
  HardDrive,
} from "lucide-react";
import "./settingsNavigation.css";
const pages = [
  { title: "通用", icon: SlidersHorizontal },
  { title: "AI 问答", icon: MessagesSquare },
  { title: "桌宠与语音", icon: PawPrint },
  { title: "隐私", icon: ShieldCheck },
  { title: "数据与备份", icon: HardDrive },
];
export function SettingsNavigation({
  active,
  select,
  compact,
}: {
  active: number;
  select: (i: number) => void;
  compact: boolean;
}) {
  return (
    <nav
      className={"settings-nav" + (compact ? " compact" : "")}
      aria-label="设置分类"
    >
      {!compact && <h2>设置</h2>}
      {pages.map(({ title, icon: Icon }, i) => (
        <button
          key={title}
          aria-label={title}
          title={title}
          onClick={() => select(i)}
          aria-current={active === i ? "page" : undefined}
        >
          <Icon />
          {!compact && <span>{title}</span>}
        </button>
      ))}
    </nav>
  );
}
