"""村里名的異體字與缺字。各資料檔寫法不同，比對前先轉成同一種寫法。"""

import re
import unicodedata

# 得票檔與界圖的異體字、缺字寫法，已逐一比對過所有名稱不同的村里
SAME_WRITING = [
    *(("𥕢", "[曹]"), ("𦰡", "[那]"), ("濂", "濓"), ("槺", "槊"), ("瑤", "瑶"), ("瑤", "磘")),
    *(("峰", "峯"), ("臺", "台"), ("箔", "萡"), ("晉", "晋"), ("垻", "埧"), ("瓊", "欍")),
    *(("壳", "売"), ("廈", "厦"), ("廈", "徦")),
    # 2009 至 2012 年與 2014 年寫法不同，選舉人數相近，逐一比對過
    *(("館", "舘"), ("腳", "脚"), ("雙", "双"), ("果葉", "菓葉"), ("槺榔", "糠榔")),
    *(("五穀", "五谷"), ("玉榖", "玉谷")),
    # 官網 2026 年合併投票所的名稱，和同一鄉鎮的村里名寫法不同
    *(("揖村", "楫村"), ("豊稠", "豐稠")),
]
# 戶政司人口檔的私用區字元；依相同區域代碼的得票檔里名逐一對出
RIS_PRIVATE = {
    "\U000fffa8": "瑤",
    "\U000fffb5": "獇",
    "\U000fcc79": "嵵",
    "\U000fb56f": "塭",
    "\U000fffc0": "箔",
    "\U00023424": "瓊",
}


def canonical(name: str) -> str:
    """同一村里的不同寫法會得到相同結果。相容字先正規化。只供比對，不供顯示。"""
    name = unicodedata.normalize("NFC", name)
    for a, b in SAME_WRITING:
        name = name.replace(b, a)
    for private, char in RIS_PRIVATE.items():
        name = name.replace(private, char)
    return re.sub(r"\[(.)\]", r"\1", name)  # 官方界圖把罕用字寫成 [字]


def same_village(ours: str, theirs: str) -> bool:
    """名稱相同，或只差已人工確認的異體字，或只是鄉鎮改制後「村」改稱「里」。"""
    return canonical(ours)[:-1] == canonical(theirs)[:-1]
