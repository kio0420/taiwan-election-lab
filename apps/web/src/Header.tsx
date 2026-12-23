import type { ReactNode } from "react";

const TITLE = { map: "台灣選舉地圖", lab: "選制實驗室", village: "村里檔案", draw: "選區重畫" };

/** 各頁面共用的頁首。 */
export function Header({
  page,
  subtitle,
  children,
}: {
  page: keyof typeof TITLE;
  subtitle: string;
  children?: ReactNode;
}) {
  return (
    <header>
      <h1>{TITLE[page]}</h1>
      <p>{subtitle}</p>
      <nav className="pages" aria-label="頁面">
        <a href="#y=2024" aria-current={page === "map" ? "page" : undefined}>
          選舉地圖
        </a>
        <a href="#lab" aria-current={page === "lab" ? "page" : undefined}>
          選制實驗室
        </a>
        <a href="#draw" aria-current={page === "draw" ? "page" : undefined}>
          選區重畫
        </a>
      </nav>
      {children}
    </header>
  );
}
