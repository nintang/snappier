"use client";

import Link from "next/link";
import { Search, Bell } from "lucide-react";
import styles from "./AppHeader.module.css";

type AppHeaderProps = {
  activeNav: "dashboard" | "studio" | "runs";
};

export function AppHeader({ activeNav }: AppHeaderProps) {
  return (
    <header className={styles.header}>
      <div className={styles.left}>
        <Link href="/dashboard" className={styles.logoArea}>
          <div className={styles.logoMark}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path d="M3 8L7 4L11 8L7 12L3 8Z" fill="white" />
            </svg>
          </div>
          <span className={styles.logoText}>Workflow Studio</span>
        </Link>
        <nav className={styles.nav}>
          <Link
            href="/dashboard"
            className={`${styles.navLink} ${activeNav === "dashboard" ? styles.navLinkActive : ""}`}
          >
            Dashboard
          </Link>
          <Link
            href="/studio/demo"
            className={`${styles.navLink} ${activeNav === "studio" ? styles.navLinkActive : ""}`}
          >
            Studio
          </Link>
          <Link
            href="/runs"
            className={`${styles.navLink} ${activeNav === "runs" ? styles.navLinkActive : ""}`}
          >
            Runs
          </Link>
        </nav>
      </div>
      <div className={styles.right}>
        <button className={styles.iconBtn} aria-label="Search">
          <Search size={20} />
        </button>
        <button className={styles.iconBtn} aria-label="Notifications">
          <Bell size={20} />
        </button>
        <div className={styles.avatar}>
          <span>AE</span>
        </div>
      </div>
    </header>
  );
}
