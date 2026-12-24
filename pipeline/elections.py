"""各年份的檔案位置與選舉種類。解析、驗證、發布都從這裡讀設定。"""

from dataclasses import dataclass
from pathlib import Path

CEC = Path("data/raw/cec/votedata/votedata/votedata")
VOTEDATA = CEC / "voteData"

# 選舉種類: (名稱, 選舉區範圍)。範圍：nation 全國、county 縣市、area 縣市＋選區、
# town 鄉鎮市區、town_area 鄉鎮市區＋選區、village 村里
KINDS = {
    "president": ("總統", "nation"),
    "ly_party": ("立委：政黨票", "nation"),
    "ly_district": ("立委：區域", "area"),
    "ly_lowland": ("立委：平地原住民", "nation"),
    "ly_highland": ("立委：山地原住民", "nation"),
    "mayor": ("縣市長", "county"),
    "council_district": ("縣市議員：區域", "area"),
    "council_lowland": ("縣市議員：平地原住民", "area"),
    "council_highland": ("縣市議員：山地原住民", "area"),
    "township": ("鄉鎮市長與原住民區長", "town"),
    "rep_district": ("鄉鎮市民與原住民區民代表", "town_area"),
    "rep_lowland": ("鄉鎮市民代表：平地原住民", "town_area"),
    "village_chief": ("村里長", "village"),
}
# 應選名額固定的種類；議員與代表的名額不在得票檔內
SEATS = {
    "president": 1,
    "ly_party": 34,
    "ly_district": 1,
    "ly_lowland": 3,
    "ly_highland": 3,
    "mayor": 1,
    "township": 1,
    "village_chief": 1,
}


@dataclass(frozen=True)
class Year:
    year: int
    date: str
    root: str
    folders: dict[str, tuple[str, ...]]
    """選舉種類: 資料夾。直轄市與縣市分開時有兩個。"""
    official: dict[str, tuple[str, ...]]
    """選舉種類: 中選會選舉資料庫網站的路徑，只供核對。村里長沒有。"""
    legacy: bool = False
    """使用中選會自訂的行政區代碼，要先轉成戶政代碼。"""
    by_station: bool = False
    """官方得票檔（votedata.zip）還沒有這一年。票數來自專案擁有者的整理檔與官網逐投票所檔。"""
    counties_date: str | None = None
    """直轄市以外縣市的投票日（2009／2010 年分兩次投票）。"""

    @property
    def source(self) -> Path:
        return VOTEDATA / self.root

    def date_of(self, code: str) -> str:
        """某地區的投票日。code 是戶政代碼，至少 2 碼。"""
        return self.counties_date if self.counties_date and is_county_2009(code) else self.date

    @property
    def interim(self) -> Path:
        return Path(f"data/interim/{self.year}")


def _national(lowland: str = "平地立委", highland: str = "山地立委") -> dict[str, tuple[str, ...]]:
    return {
        "president": ("總統",),
        "ly_party": ("不分區政黨",),
        "ly_district": ("區域立委",),
        "ly_lowland": (lowland,),
        "ly_highland": (highland,),
    }


def _local(chief: tuple[str, ...]) -> dict[str, tuple[str, ...]]:
    return {
        "mayor": ("直轄市市長", "縣市市長"),
        "council_district": ("直轄市區域議員", "縣市區域議員"),
        "council_lowland": ("直轄市平原議員", "縣市平原議員"),
        "council_highland": ("直轄市山原議員", "縣市山原議員"),
        "township": ("直轄市區長", "縣市鄉鎮市長"),
        "rep_district": ("直轄市區民代表", "縣市鄉鎮市民代表"),
        "rep_lowland": ("縣市鄉鎮市民平原代表",),
        "village_chief": chief,
    }


def is_county_2009(code: str) -> bool:
    """2009 年 12 月投票的縣市。桃園（68）當時還是縣，不能只看代碼開頭是不是 6。"""
    return code[0] != "6" or code[:2] == "68"


MUNICIPAL_2010 = "20101127-五都市長議員及里長"
COUNTIES_2009 = "20091205-縣市長縣市議員及鄉鎮長"
# 沒有投票所資料的選舉：（種類, 資料夾, 投票日, 官網路徑）。只解析與核對，不放上地圖
COARSE_2010 = (
    ("village_chief", "2010村里長", "2010-06-12", "V0/00/3d7827876572fa694989a9c5a223ac8e"),
    ("rep", "2010鄉鎮市民代表", "2010-06-12", "R2/00/5e3ee29b4cd8a411caa08eb3d030b49b"),
)

YEARS = {
    y.year: y
    for y in (
        Year(
            2010,
            "2010-11-27",
            "",  # 兩次投票分放兩個資料夾，路徑寫在下面
            {
                "mayor": (f"{MUNICIPAL_2010}/市長", f"{COUNTIES_2009}/縣市長"),
                "council_district": (f"{MUNICIPAL_2010}/區域議員", f"{COUNTIES_2009}/區域議員"),
                "council_lowland": (f"{MUNICIPAL_2010}/平地議員", f"{COUNTIES_2009}/平地議員"),
                "council_highland": (f"{MUNICIPAL_2010}/山地議員", f"{COUNTIES_2009}/山地議員"),
                "township": (f"{COUNTIES_2009}/鄉鎮市長",),
                "village_chief": (f"{MUNICIPAL_2010}/里長",),
            },
            {
                "mayor": (
                    "C1/00/e613c42ee1eddb1fc8c7a75a420ef033",
                    "C2/00/ca9356e2d1cdde43ef4f7115f4898bf5",
                ),
                "council_district": (
                    "T1/T1/ff2fdc7573bd29b676f87b654d4fb474",
                    "T2/T1/6ca2d0e461edce590d76d0270575165c",
                ),
                "council_lowland": (
                    "T1/T2/666313f37989bfaa3275a8a6f5f051dc",
                    "T2/T2/aeee6c746ad3d5c9a58aa6f6289dec5d",
                ),
                "council_highland": (
                    "T1/T3/4a448c87ba7ac7757e9f266682935c99",
                    "T2/T3/98cb3b9425094191c481e6c467b3a26f",
                ),
                "township": ("D2/00/7c61e665a3315cc23d1c4b7896e6b0fb",),
            },
            legacy=True,
            counties_date="2009-12-05",
        ),
        Year(
            2012,
            "2012-01-14",
            "20120114-總統及立委",
            _national(),
            {
                "president": ("P0/00/fddf766f2a250a2e3688d644fda346d2",),
                "ly_district": ("L0/L1/081e3c257ceca0979fd3f92797ce4b8a",),
                "ly_lowland": ("L0/L2/316878eaf087d5393fa34250806f4f45",),
                "ly_highland": ("L0/L3/307d44476f8a7ef5d5d4b3c33ecf5c43",),
                "ly_party": ("L0/L4/49aafb9a733932d689dc0373a81b3966",),
            },
            legacy=True,
        ),
        Year(
            2014,
            "2014-11-29",
            "2014-103年地方公職人員選舉",
            _local(("村里長",)),
            {
                "mayor": (
                    "C1/00/45ca615ee3ff7b12238c79783524bd8f",
                    "C2/00/4d5371ae79267a6fd9bb78199c636cfb",
                ),
                "council_district": (
                    "T1/T1/e3d1446824fd2af8ca06ea6b60fd7981",
                    "T2/T1/11316a6845489f12a74b9a505e5212ab",
                ),
                "council_lowland": (
                    "T1/T2/0b204bae91d1fd3405f7e68702af8a4e",
                    "T2/T2/81672ee8570ed38d1e47c58ada741aed",
                ),
                "council_highland": (
                    "T1/T3/83b76fac63510ddaf4352feb649d1cb6",
                    "T2/T3/d0155fc4457d2a064541e6c9f22e6ecc",
                ),
                "township": (
                    "D1/00/1b8f18c70c1f8ec74267661230e652e8",
                    "D2/00/86cecbfc1f34decd0f283331496c1a75",
                ),
                "rep_district": (
                    "R1/R3/dfcf7f49379339437c8d0f37544f72c6",
                    "R2/R1/d461c713c805713027d0cf1af4ad5001",
                ),
                "rep_lowland": ("R2/R2/6cc5d920c3779d593668b91719f2d951",),
            },
        ),
        Year(
            2016,
            "2016-01-16",
            "2016總統立委",
            # 主資料夾的原住民立委缺 4,396 個投票所，改用 old/；區域立委則是主資料夾才正確
            _national("old/平地立委", "old/山地立委"),
            {
                "president": ("P0/00/61b4dda0ebac3332203ef3729a9a0ada",),
                "ly_district": ("L0/L1/d6a7beec795ae3988e9f8d5d6615d931",),
                "ly_lowland": ("L0/L2/b4eee69a891594ebf24bfbc8ae489542",),
                "ly_highland": ("L0/L3/2e5611eb0fe8cb38c412330cf829050f",),
                "ly_party": ("L0/L4/65210a966683a5012513f09648b9463d",),
            },
        ),
        Year(
            2018,
            "2018-11-24",
            "2018-107年地方公職人員選舉",
            _local(("直轄市村里長", "縣市村里長")),
            {
                "mayor": (
                    "C1/00/a0222f6529a3ff2192a1a04f209eaac3",
                    "C2/00/f75e94cad2958f8764f9d090e72b5567",
                ),
                "council_district": (
                    "T1/T1/1250b1f46d13d83f30143138454d28cd",
                    "T2/T1/0863f605f58b84d598be62fabc0b3a7f",
                ),
                "council_lowland": (
                    "T1/T2/53c908d0b8c39a46823606c95bdd1d1f",
                    "T2/T2/cc1e43f0b40e734ff16bed7faf4b5d91",
                ),
                "council_highland": (
                    "T1/T3/0d1b4e88e63a9ea60fbf1b0611476a97",
                    "T2/T3/aae1cbd3ea7b8fa21db2497250115e75",
                ),
                "township": (
                    "D1/00/8bb3e865d882c719da6b2bad8d8dc1bc",
                    "D2/00/e34d0b6d7e29a5d82fec3aeb226f4a2f",
                ),
                "rep_district": (
                    "R1/R3/53e5c0160ee86073f56dc2b19ba79cf4",
                    "R2/R1/ce8e721f94e70dca972a09b71fc4058b",
                ),
                "rep_lowland": ("R2/R2/f7c4c5f9be0da1f660ebb54aa51c43a1",),
            },
        ),
        Year(
            2020,
            "2020-01-11",
            "2020總統立委",
            _national(),
            {
                "president": ("P0/00/1f7d9f4f6bfe06fdaf4db7df2ed4d60c",),
                "ly_district": ("L0/L1/be404784efb488c1004009663c892e18",),
                "ly_lowland": ("L0/L2/199e3ebf417ddbebac3a19c0befd306f",),
                "ly_highland": ("L0/L3/e898416abb40b6d7704945aab529d34e",),
                "ly_party": ("L0/L4/e002307160cbb898376da0c9cbb9ba16",),
            },
        ),
        Year(
            2022,
            "2022-11-26",
            "2022-111年地方公職人員選舉",
            {
                "mayor": ("C1/prv", "C1/city"),
                "council_district": ("T1/prv", "T1/city"),
                "council_lowland": ("T2/prv", "T2/city"),
                "council_highland": ("T3/prv", "T3/city"),
                "township": ("D1", "D2"),
                "rep_district": ("R1", "R3"),
                "rep_lowland": ("R2",),
                "village_chief": ("V1",),
            },
            {
                "mayor": (
                    "C1/00/05cc7b904c7a30cc7c88d5b10898c98e",
                    "C2/00/63615098f5afa8ec53159c4a86fc01d3",
                    "C2/00/1275d73551f2c0caf202e803b1766057",  # 嘉義市重行選舉
                ),
                "council_district": (
                    "T1/T1/25e12c45f9f5641aab4193598d5aff6e",
                    "T2/T1/72976331a1ea6b85cfb1ed3380ae5f35",
                ),
                "council_lowland": (
                    "T1/T2/44cf35b1708568b94bb3b4c38a3fc74c",
                    "T2/T2/c8f4dc82f282bed4ebcdf0f52552cf58",
                ),
                "council_highland": (
                    "T1/T3/699b1ece9739edf4ec4662cea25a0bb3",
                    "T2/T3/4ad215cf6c4ef28b25278bd1a13bc7bf",
                ),
                "township": (
                    "D1/00/4adab8fcd6f5426b4f0347fbc985fbab",
                    "D2/00/664d46a37f4f38296ad0b9d0f24adab4",
                ),
                "rep_district": (
                    "R1/R3/d2aa09058066659f5b69af53ed16ccfa",
                    "R2/R1/ca0467b0c2645f87fa3589a51eccc221",
                ),
                "rep_lowland": ("R2/R2/17d56dd1b9d6a5cac41513c443ca1569",),
            },
        ),
        Year(
            2024,
            "2024-01-13",
            "2024總統立委",
            _national(),
            {
                "president": ("P0/00/4d83db17c1707e3defae5dc4d4e9c800",),
                "ly_district": ("L0/L1/9c96a2080bfc199c590ec54f3a2bda7b",),
                "ly_lowland": ("L0/L2/9f382748c91a4096d8a4f203530a57ab",),
                "ly_highland": ("L0/L3/7fbfcdb409c14531893107df396133cb",),
                "ly_party": ("L0/L4/e753a8e7a7bcc09fa51d1aea0024a843",),
            },
        ),
        Year(
            2026,
            "2026-11-28",
            "",
            # 沒有 votedata 資料夾，見 pipeline/parse/y2026.py
            dict.fromkeys(_local(()), ()),
            {
                "mayor": (
                    "C1/00/30c6d409ffd4adbb8c006ce93b1527a1",
                    "C2/00/a6c6cd25c412b6f615fd67cf86a33ca1",
                ),
                "council_district": (
                    "T1/T1/7b2f866651534cb46df965eb46833293",
                    "T2/T1/af8aa609f3922c09826ebcb168ed305f",
                ),
                "council_lowland": (
                    "T1/T2/3709c6d73552f68548a6630a55e6171e",
                    "T2/T2/2f43badcf08a92fee858a8d637b268a4",
                ),
                "council_highland": (
                    "T1/T3/bdfe8872c2e3e64185a1ce0f2c6c3e19",
                    "T2/T3/a6b41318d92cf5f8157207739b01910b",
                ),
                "township": (
                    "D1/00/42a30ef9836076765d94370770b437e7",
                    "D2/00/963d06082ea06183fbd462d78381dd0a",
                ),
                "rep_district": (
                    "R1/R3/eddda7e948f78780e1c0f7067ca904b7",
                    "R2/R1/b551bbe594ad36f8711619f71c26be74",
                ),
                "rep_lowland": ("R2/R2/b3f57bf6b94a5069d533e85b8951bff6",),
                "village_chief": ("V0/00/ffcfd135381c913e22ef212718621958",),
            },
            by_station=True,
        ),
    )
}

# 村里對應表、界圖、村里檔案與選區重畫都以這一年的村里為準（D036）。
# 之後的選舉換算回這一年，不必每次選舉都重做一次還原。
BASE = 2024
PAST = tuple(sorted(y for y in YEARS if y <= BASE))
LATER = tuple(sorted(y for y in YEARS if y > BASE))
