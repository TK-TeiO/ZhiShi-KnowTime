import {
  SlidersHorizontal,
  MessagesSquare,
  PawPrint,
  ShieldCheck,
  HardDrive,
  Languages,
} from "lucide-react";
import "./settingsNavigation.css";
const pages = [
  { title: "通用", icon: SlidersHorizontal },
  { title: "AI 服务中心", icon: MessagesSquare },
  { title: "桌宠与陪伴", icon: PawPrint },
  { title: "隐私", icon: ShieldCheck },
  { title: "数据与备份", icon: HardDrive },
  { title: "学习与英语", icon: Languages },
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
      {[0,1,2,5,3,4].map(i => {
        const {title,icon:Icon}=pages[i];
        return (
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
      )})}
    </nav>
  );
}
