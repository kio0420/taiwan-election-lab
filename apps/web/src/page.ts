import { useEffect } from "react";

/** 分頁標題，也是換頁時螢幕報讀器先唸的內容。 */
export function useTitle(title: string) {
  useEffect(() => {
    document.title = title;
  }, [title]);
}

/** 把鍵盤焦點移到內容的標題。 */
export function focusContent() {
  const heading = document.querySelector<HTMLElement>("main h2");
  if (!heading) return;
  heading.tabIndex = -1;
  heading.focus();
}
