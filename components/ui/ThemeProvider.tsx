"use client";
import { useEffect } from "react";
import { readTheme } from "@/lib/theme-storage";

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    if (readTheme() === "dark") {
      document.documentElement.classList.add("dark");
    }
  }, []);

  return <>{children}</>;
}
