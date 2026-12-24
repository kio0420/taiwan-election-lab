import { type ReactNode, useEffect, useRef, useState } from "react";

/** 太寬時可左右捲動的表格。真的需要捲動才讓鍵盤停留，否則只是多按一次 Tab。 */
export function Scroll({ label, children }: { label: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const watch = new ResizeObserver(() => setWide(el.scrollWidth > el.clientWidth));
    watch.observe(el);
    if (el.firstElementChild) watch.observe(el.firstElementChild);
    return () => watch.disconnect();
  }, []);
  const reach = wide ? { tabIndex: 0, role: "region", "aria-label": `${label}，可左右捲動` } : {};
  return (
    <div className="scroll" ref={box} {...reach}>
      {children}
    </div>
  );
}
