"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Zap,
  Search,
  Bell,
  Sparkles,
  ArrowRight,
  Star,
  Users,
  Headphones,
  TrendingUp,
  Database,
  Video,
  Copy,
  Bot,
  FileText,
  MessageSquare,
  Play,
  Info,
  Mail,
  Hash,
  Table,
} from "lucide-react";
import "./dashboard.css";

const CHIPS = [
  { label: "For you", icon: Star },
  { label: "Lead management", icon: Users },
  { label: "Customer support", icon: Headphones },
  { label: "Marketing & growth", icon: TrendingUp },
  { label: "Data sync", icon: Database },
];

const TABS = [
  { label: "New Recording", sub: "Capture workflow", icon: Video },
  { label: "Create from Template", sub: "Pre-built flows", icon: Copy },
  { label: "My Agents", sub: "AI assistants", icon: Bot },
  { label: "Form", sub: "Data collection", icon: FileText },
  { label: "Chatbot", sub: "AI-powered", icon: MessageSquare },
];

const DRAFTS = [
  {
    badge: "Missing authorization",
    badgeType: "warning" as const,
    platforms: [
      { cls: "gmail", icon: Mail },
      { cls: "slack", icon: Hash },
      { cls: "sheets", icon: Table },
    ],
    date: "Edited 2 hours ago",
    name: "Lead Routing Pipeline",
  },
  {
    badge: "Draft",
    badgeType: "neutral" as const,
    platforms: [{ cls: "slack", icon: Hash }],
    date: "Edited yesterday",
    name: "Slack Notification Bot",
  },
];

export default function DashboardDemo() {
  const router = useRouter();
  const [activeChip, setActiveChip] = useState(0);
  const [activeTab, setActiveTab] = useState(0);

  return (
    <div className="dashboard">
      {/* ── Top Banner ── */}
      <div className="banner">
        <div className="banner-left">
          <span>Professional Trial</span>
          <span className="banner-dot"> · </span>
          <a className="banner-link">
            Upgrade anytime for as low as $19/mo
          </a>
        </div>
        <div className="banner-right">
          <a>Help</a>
          <a>Explore apps</a>
          <a>Contact Sales</a>
        </div>
      </div>

      {/* ── Navbar ── */}
      <nav className="navbar">
        <div className="nav-left">
          <div className="logo-area">
            <div className="logo-mark">
              <Zap size={14} />
            </div>
            <span className="logo-text">Zapier AI</span>
          </div>
          <div className="nav-links">
            <a className="active">My Zaps</a>
            <a>Templates</a>
            <a>History</a>
          </div>
        </div>
        <div className="nav-right">
          <button className="icon-btn" aria-label="Search">
            <Search size={20} />
          </button>
          <button className="icon-btn" aria-label="Notifications">
            <Bell size={20} />
          </button>
          <div className="avatar">AE</div>
        </div>
      </nav>

      {/* ── Hero Section ── */}
      <section className="hero">
        <h1 className="hero-title">What would you like to automate?</h1>

        <div className="search-bar">
          <div className="search-left">
            <div className="copilot-badge">
              <Sparkles size={14} />
              Copilot
            </div>
            <span className="search-placeholder">
              Describe a workflow or paste a recording link...
            </span>
          </div>
          <button className="search-btn" aria-label="Submit">
            <ArrowRight size={16} />
          </button>
        </div>

        <div className="chips-row">
          {CHIPS.map((chip, i) => (
            <button
              key={chip.label}
              className={`chip${activeChip === i ? " active" : ""}`}
              onClick={() => setActiveChip(i)}
            >
              <chip.icon size={14} />
              {chip.label}
            </button>
          ))}
        </div>
      </section>

      {/* ── Start from Scratch ── */}
      <div className="scratch-section">
        <h2 className="scratch-title">Start from scratch</h2>
        <div className="tabs-row">
          {TABS.map((tab, i) => (
            <button
              key={tab.label}
              className={`tab${activeTab === i ? " active" : ""}`}
              onClick={() => setActiveTab(i)}
            >
              <tab.icon size={16} />
              <span className="tab-label">{tab.label}</span>
              <span className="tab-sub">{tab.sub}</span>
            </button>
          ))}
        </div>
      </div>

      {/* ── Bottom Content ── */}
      <div className="bottom-area">
        {/* Left Card — click to open Workflow Editor */}
        <div
          className="left-card"
          style={{ cursor: "pointer" }}
          onClick={() => router.push("/workflow-editor")}
        >
          <div className="thumb-area">
            <div className="thumb-overlay">
              <div className="thumb-play">
                <Play size={22} />
              </div>
            </div>
          </div>
          <div className="card-content">
            <span className="card-meta">
              Based on your apps · 3 min setup
            </span>
            <h3 className="card-title">Invoice Processing Bot</h3>
            <p className="card-desc">
              Watches Gmail for invoices, extracts the PDF data, and adds
              rows to Google Sheets.
            </p>
          </div>
          <div className="card-footer">
            <span>Recommended for you</span>
            <span>1 of 3</span>
          </div>
        </div>

        {/* Right Column — Recent Drafts */}
        <div className="right-col">
          <div className="right-header">
            <h3 className="right-title">Recent Drafts</h3>
          </div>

          {DRAFTS.map((draft) => (
            <div key={draft.name} className="draft-item">
              <div className="draft-top">
                <span className={`draft-badge ${draft.badgeType}`}>
                  {draft.badge}
                </span>
                <Info size={16} className="draft-info-icon" />
              </div>
              <div className="draft-platforms">
                {draft.platforms.map((p, j) => (
                  <div key={j} className={`platform-icon ${p.cls}`}>
                    <p.icon size={12} />
                  </div>
                ))}
              </div>
              <div className="draft-meta">
                <span className="draft-date">{draft.date}</span>
                <span className="draft-name">{draft.name}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
