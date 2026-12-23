import type { ReactNode } from "react";

/** 兩個頁面共用的頁首。 */
export function Header({
  page,
  subtitle,
  children,
}: {
  page: "map" | "lab";
  subtitle: string;
  children?: ReactNode;
}) {
  return (
    <header>
      <h1>{page === "map" ? "台灣選舉地圖" : "選制實驗室"}</h1>
      <p>{subtitle}</p>
      <nav className="pages" aria-label="頁面">
        <a href="#c=president" aria-current={page === "map" ? "page" : undefined}>
          選舉地圖
        </a>
        <a href="#lab" aria-current={page === "lab" ? "page" : undefined}>
          選制實驗室
        </a>
      </nav>
      {children}
    </header>
  );
}
