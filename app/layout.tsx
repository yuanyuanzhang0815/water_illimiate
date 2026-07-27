import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "净图 · 本地图片修复工具",
  description: "在浏览器中框选或涂抹不需要的画面内容，并在本地完成修复。",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
