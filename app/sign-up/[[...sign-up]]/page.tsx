"use client";

import { useSignUp } from "@clerk/nextjs";
import { usePathname } from "next/navigation";
import { AuthenticateWithRedirectCallback } from "@clerk/nextjs";
import { Flame } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

function GoogleIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
      <path
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"
        fill="#4285F4"
      />
      <path
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
        fill="#34A853"
      />
      <path
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18A11.96 11.96 0 0 0 1 12c0 1.94.46 3.77 1.18 5.07l3.66-2.84z"
        fill="#FBBC05"
      />
      <path
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
        fill="#EA4335"
      />
    </svg>
  );
}

export default function SignUpPage() {
  const pathname = usePathname();

  if (pathname?.includes("sso-callback")) {
    return (
      <div style={styles.page}>
        <AuthenticateWithRedirectCallback />
      </div>
    );
  }

  return <CustomSignUp />;
}

function CustomSignUp() {
  const { signUp, isLoaded } = useSignUp();
  const [loading, setLoading] = useState(false);

  const handleGoogleSignUp = async () => {
    if (!isLoaded || !signUp) return;
    setLoading(true);
    try {
      await signUp.authenticateWithRedirect({
        strategy: "oauth_google",
        redirectUrl: "/sign-up/sso-callback",
        redirectUrlComplete: "/start",
      });
    } catch (err) {
      console.error("OAuth error:", err);
      setLoading(false);
    }
  };

  return (
    <div style={styles.page}>
      <div style={styles.card}>
        {/* Logo */}
        <div style={styles.logoArea}>
          <div style={styles.logoMark}>
            <Flame size={20} color="#FFFFFF" fill="#FFFFFF" />
          </div>
          <span style={styles.logoText}>Snappier</span>
        </div>

        {/* Heading */}
        <div style={styles.headingGroup}>
          <h1 style={styles.heading}>Create your account</h1>
          <p style={styles.subtext}>Sign up to get started with Snappier</p>
        </div>

        {/* Google Sign-Up */}
        <button
          onClick={handleGoogleSignUp}
          disabled={loading || !isLoaded}
          style={{
            ...styles.googleButton,
            opacity: loading ? 0.7 : 1,
            cursor: loading ? "not-allowed" : "pointer",
          }}
        >
          <GoogleIcon />
          <span>{loading ? "Redirecting..." : "Continue with Google"}</span>
        </button>

        {/* Footer */}
        <p style={styles.footerText}>
          Already have an account?{" "}
          <Link href="/sign-in" style={styles.footerLink}>
            Sign in
          </Link>
        </p>

        {/* Terms */}
        <p style={styles.terms}>
          By continuing, you agree to our Terms of Service and Privacy Policy.
        </p>
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  page: {
    minHeight: "100dvh",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    background: "var(--color-bg)",
  },
  card: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: 32,
    width: 420,
    maxWidth: "calc(100vw - 32px)",
    padding: "48px 40px",
    background: "var(--color-bg-white)",
    borderRadius: 16,
    border: "1px solid var(--color-stone-200)",
    boxShadow: "0 4px 24px -4px rgba(28, 25, 23, 0.03)",
  },
  logoArea: {
    display: "flex",
    alignItems: "center",
    gap: 10,
  },
  logoMark: {
    width: 36,
    height: 36,
    borderRadius: 9,
    background: "var(--color-primary)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
  },
  logoText: {
    fontFamily: "var(--font-heading)",
    fontSize: 20,
    fontWeight: 700,
    color: "var(--color-stone-900)",
    letterSpacing: 0.5,
  },
  headingGroup: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: 10,
  },
  heading: {
    fontFamily: "var(--font-heading)",
    fontSize: 28,
    fontWeight: 700,
    color: "var(--color-stone-900)",
    margin: 0,
  },
  subtext: {
    fontFamily: "var(--font-body)",
    fontSize: 15,
    color: "var(--color-stone-500)",
    margin: 0,
    textAlign: "center",
  },
  googleButton: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    width: "100%",
    height: 52,
    borderRadius: 10,
    background: "var(--color-stone-900)",
    color: "#FFFFFF",
    fontFamily: "var(--font-body)",
    fontSize: 15,
    fontWeight: 600,
    border: "none",
    transition: "opacity 0.15s ease",
  },
  footerText: {
    fontFamily: "var(--font-body)",
    fontSize: 14,
    color: "var(--color-stone-500)",
    margin: 0,
  },
  footerLink: {
    color: "var(--color-primary)",
    fontWeight: 600,
  },
  terms: {
    fontFamily: "var(--font-body)",
    fontSize: 12,
    color: "var(--color-stone-400)",
    margin: 0,
    textAlign: "center",
    lineHeight: 1.5,
    maxWidth: "100%",
  },
};
