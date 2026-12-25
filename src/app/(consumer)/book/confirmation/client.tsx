"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { clearFunnelAction } from "./actions";

export function AutoRefresh({ seconds }: { seconds: number }) {
  const router = useRouter();
  useEffect(() => {
    let n = 0;
    const t = setInterval(() => { if (++n > 36) clearInterval(t); else router.refresh(); }, seconds * 1000);
    return () => clearInterval(t);
  }, [router, seconds]);
  return null;
}

export function ClearFunnel() {
  useEffect(() => { void clearFunnelAction(); }, []);
  return null;
}
