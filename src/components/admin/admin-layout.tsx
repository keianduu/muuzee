import type { ReactNode, Ref } from "react";
import { cn } from "@/lib/utils";

export function AdminPage({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("admin-page", className)}>{children}</div>;
}

export function AdminPageHeader({
  eyebrow,
  title,
  description,
  actions,
  className,
}: {
  eyebrow: string;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return <header className={cn("admin-page-header", className)}>
    <div className="admin-page-header-copy">
      <p className="eyebrow">{eyebrow}</p>
      <h1>{title}</h1>
      {description ? <p className="muted">{description}</p> : null}
    </div>
    {actions ? <div className="admin-page-header-actions">{actions}</div> : null}
  </header>;
}

export function AdminSection({ children, className, surface = false }: { children: ReactNode; className?: string; surface?: boolean }) {
  return <section className={cn("admin-section", surface && "admin-section--surface", className)}>{children}</section>;
}

export function AdminDrawerHeader({
  eyebrow,
  title,
  titleId,
  status,
  description,
  closeLabel,
  closeRef,
  onClose,
}: {
  eyebrow: string;
  title: ReactNode;
  titleId: string;
  status?: ReactNode;
  description?: ReactNode;
  closeLabel: string;
  closeRef: Ref<HTMLButtonElement>;
  onClose: () => void;
}) {
  return <header className="master-drawer-header">
    <div className="admin-drawer-header-copy">
      <p className="eyebrow">{eyebrow}</p>
      <h1 id={titleId}>{title}</h1>
      {status}
      {description ? <p className="muted">{description}</p> : null}
    </div>
    <button ref={closeRef} className="drawer-close" type="button" aria-label={closeLabel} onClick={onClose}>×</button>
  </header>;
}

export function AdminDrawerBody({ children, secondary = false }: { children: ReactNode; secondary?: boolean }) {
  return <div className={cn("master-drawer-body", secondary && "master-drawer-body--secondary")}>{children}</div>;
}
