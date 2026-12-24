"""對應表共用的資料型別，以及沒有調整紀錄時的同名對應。"""

from dataclasses import dataclass, field

JUMP_PEOPLE = 50
DRIFT = 0.20  # 同名里在兩次選舉間增減達此比例，可能有沒查到的里界調整，信心降為 low


@dataclass(frozen=True)
class Village:
    id: str
    code: str
    name: str
    town: str


@dataclass(frozen=True)
class Link:
    old: Village
    new: Village
    weight: float
    method: str
    confidence: str
    source: str


@dataclass
class Review:
    old: Village
    reason: str
    evidence: str
    options: list[Village] = field(default_factory=list)


def same_name(old: Village, new: Village, unit: str, n0: int | None, n1: int | None) -> Link:
    """同一區的同名村里，沒有查到任何調整公告。"""
    change = n1 / n0 - 1 if n0 and n1 else None
    if old.code == new.code:
        method, text = "code_name", "代碼與名稱相同；沒有同期界圖，未檢查界線"
    else:
        method, text = "rename", f"名稱相同，代碼由 {old.code} 改為 {new.code}"
    level = "medium"
    if change is None:
        text += f"；沒有可比較的{unit}"
        level = "medium" if method == "code_name" else "low"
    elif abs(change) >= DRIFT:
        text += f"；{unit} {n0:,}→{n1:,}（{change:+.0%}），可能有未查到的里界調整"
        level = "low"
    elif method == "rename":
        text += f"；{unit} {n0:,}→{n1:,} 相符"
    return Link(old, new, 1.0, method, level, text)
