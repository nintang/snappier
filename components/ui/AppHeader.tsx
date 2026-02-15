"use client";

import Link from "next/link";
import { UserButton } from "@clerk/nextjs";
import styles from "./AppHeader.module.css";

type AppHeaderProps = {
  activeNav: "start" | "runs" | "connections";
};

export function AppHeader({ activeNav }: AppHeaderProps) {
  return (
    <header className={styles.header}>
      <div className={styles.left}>
        <Link href="/start" className={styles.logoArea}>
          <div className={styles.logoMark}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path d="M3 8L7 4L11 8L7 12L3 8Z" fill="white" />
            </svg>
          </div>
          <span className={styles.logoText}>Snappier</span>
        </Link>
        <nav className={styles.nav}>
          <Link
            href="/start"
            className={`${styles.navLink} ${activeNav === "start" ? styles.navLinkActive : ""}`}
          >
            New
          </Link>
          <Link
            href="/runs"
            className={`${styles.navLink} ${activeNav === "runs" ? styles.navLinkActive : ""}`}
          >
            Workflows
          </Link>
          <Link
            href="/connections"
            className={`${styles.navLink} ${activeNav === "connections" ? styles.navLinkActive : ""}`}
          >
            Connections
          </Link>
        </nav>
      </div>
      <div className={styles.right}>
        <UserButton
          appearance={{
            elements: {
              avatarBox: { width: 34, height: 34 },
            },
          }}
        />
      </div>
    </header>
  );
}
