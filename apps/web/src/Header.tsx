import type { ReactNode } from "react";
import { focusContent } from "./page";

const TITLE = {
  map: "台灣選舉地圖",
  lab: "選制實驗室",
  village: "村里檔案",
  draw: "選區重畫",
  about: "資料與方法",
};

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
      <button type="button" className="skip" onClick={focusContent}>
        跳到內容
      </button>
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
        <a href="#about" aria-current={page === "about" ? "page" : undefined}>
          資料與方法
        </a>
      </nav>
      {children}
    </header>
  );
}
