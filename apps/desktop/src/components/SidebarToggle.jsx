// Hides the sidebar and brings it back. It sits at the sidebar's top right
// and, with the sidebar away, beside the window's own buttons, where the
// toolbar has made room (index.css, .sidebar-toggle).
import { PanelLeft } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ToolbarIconButton } from "./managerChrome";
import { sidebarSlide, useSidebarShown } from "./sidebarSlide";

export default function SidebarToggle() {
  const { t } = useTranslation("nav");
  const shown = useSidebarShown();
  const label = t(shown ? "sidebar.hide" : "sidebar.show");
  return (
    <div className="sidebar-toggle absolute left-0 z-50">
      <ToolbarIconButton data-testid="sidebar-toggle" aria-label={label} title={label} aria-expanded={shown} onClick={sidebarSlide.toggle}>
        <PanelLeft className="h-4 w-4 stroke-[1.6]" />
      </ToolbarIconButton>
    </div>
  );
}
