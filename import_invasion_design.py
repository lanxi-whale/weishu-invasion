"""Generate the versioned invasion roster and rules catalogue from the approved workbook.

Run: python import_invasion_design.py /path/to/侵略阵营怪物羁绊与特质设计修订稿.xlsx
Pass --check to compare with the committed catalogue without writing it.
"""

import argparse
from collections import Counter, defaultdict
from hashlib import sha256
import json
from pathlib import Path

from openpyxl import load_workbook


ROOT = Path(__file__).resolve().parent
OUTPUT = ROOT / "data" / "invasion-design-v2.json"
VERSION = "invasion-v2"
CHESS_DIR = ROOT / "game" / "data"
SUMMON_ONLY = ("enemy_9025_aclts", "enemy_9026_acltm")
# IDs are gameplay keys, independent of localized display names and workbook row order.
BOND_KEYS = {
    "炎": "yan",
    "海嗣": "seaborn",
    "虫群": "slug",
    "王庭": "court",
    "血裔": "bloodline",
    "枯朽": "decay",
    "魂灵": "souls",
    "盾线掩进": "shieldline",
    "空中校射": "airstrike",
    "合奏": "ensemble",
    "假想敌": "simulant",
    "裂殖群": "budding",
    "深池": "dublinn",
    "猎犬": "hounds",
    "押运": "convoy",
    "节日狂欢": "carnival",
    "萨科塔": "sankta",
    "猩红剧场": "theater",
    "越狱": "jailbreak",
    "换防": "relief",
    "访问团": "delegation",
    "莱茵生命": "rhine",
    "引航": "navigation",
    "寻路者": "pathfinder",
    "冲阵": "rush",
    "余火": "embers",
    "猎隙": "pursuit",
    "护运": "escort",
    "冻原": "tundra",
    "再生": "rebirth",
    "攻坚测距": "ranging",
    "先声": "vanguard",
    "互保": "mutual",
    "烟幕掩进": "smoke",
}
KINDS = {"主羁绊": "main", "协作": "cooperation"}


def rows(book, sheet):
    return list(book[sheet].iter_rows(min_row=5, values_only=True))


def require(condition, message):
    if not condition:
        raise ValueError(message)


def unique(names, label):
    require(len(names) == len(set(names)), f"duplicate {label}")


def names_of(value):
    return [] if value == "—" else value.split("、")


def key_of_bond(name):
    if name not in BOND_KEYS:
        raise ValueError(f"missing stable id for bond {name}")
    return "mon_v2_" + BOND_KEYS[name]


def catalogue(workbook):
    with workbook.open("rb") as file:
        book = load_workbook(file, read_only=True, data_only=True)
        try:
            original = rows(book, "原生机制对照")
            overview = rows(book, "羁绊总表")
            stages = rows(book, "分档效果")
            units = rows(book, "逐怪特质")
            growth = rows(book, "成长特质")
        finally:
            book.close()

    ids = {name: (enemy, tier) for name, tier, _, _, _, enemy in original}
    enemy_ids = [enemy for enemy, _ in ids.values()]
    require(len(ids) == len(original) == 187, "expected 187 distinct original monster names")
    unique(enemy_ids, "enemy id")
    require(not set(enemy_ids).intersection(SUMMON_ONLY), "summon-only enemy was left in the recruit list")

    stage_rows = defaultdict(list)
    for name, kind, members, rank, threshold, label, desc in stages:
        require(all(isinstance(value, str) and value for value in (name, label, desc)), f"incomplete stage for {name}")
        require(rank == len(stage_rows[name]) + 1, f"unexpected stage order for {name}")
        stage_rows[name].append(dict(threshold=threshold, name=label, desc=desc))
        stage_rows[name][-1].update(kind=kind, memberCount=members)

    unique([row[0] for row in overview], "bond")
    require(set(BOND_KEYS) == set(stage_rows) == {row[0] for row in overview}, "bond lists disagree")
    bonds = {}
    for name, kind, count, thresholds, first_desc, example, unit_names in overview:
        key = key_of_bond(name)
        counts = [int(n.strip()) for n in str(thresholds).split("/")]
        members = [ids[m][0] for m in names_of(unit_names)]
        thresholds = [s["threshold"] for s in stage_rows[name]]
        require(thresholds == counts == sorted(set(counts)) and 1 < counts[0] <= counts[-1] <= count,
                f"invalid thresholds for {name}")
        require(len(members) == count, f"member count disagrees for {name}")
        unique(members, f"member in {name}")
        require(all(stage["kind"] == kind and stage["memberCount"] == count for stage in stage_rows[name]),
                f"stage disagrees with its overview for {name}")
        require(first_desc == stage_rows[name][0]["desc"], f"first stage text disagrees for {name}")
        bonds[key] = dict(id=key, name=name, kind=KINDS[kind], thresholds=counts, members=members,
                          stages=[dict(threshold=s["threshold"], name=s["name"], desc=s["desc"])
                                  for s in stage_rows[name]], example=example)
    kinds = Counter(bond["kind"] for bond in bonds.values())
    require(kinds == {"main": 31, "cooperation": 3}, "expected 31 main and 3 cooperation bonds")
    require(len(stages) == 66 and sum(len(bond["thresholds"]) > 1 for bond in bonds.values()) == 23,
            "expected 66 stages and 23 multi-stage bonds")

    unique([row[0] for row in growth], "growth unit")
    growth_rows = {}
    for unit, tier, name, trigger, start, first, cap, last in growth:
        require(unit in ids and tier == ids[unit][1], f"growth unit or tier mismatch for {unit}")
        require(isinstance(start, int) and isinstance(cap, int) and 0 < start < cap and all((trigger, first, last)),
                f"invalid growth for {unit}")
        growth_rows[unit] = (name, dict(thresholds=[start, cap], trigger=trigger, upgrades=[first, last]))
    require(len(growth_rows) == 8, "expected eight growth traits")

    traits = {}
    unique([row[0] for row in units], "trait unit")
    for unit, tier, main, cooperation, name, desc, points, partner, link in units:
        enemy, expected_tier = ids[unit]
        require(expected_tier == tier and all((name, desc, link)), f"invalid trait for {unit}")
        require(partner in ids and partner != unit, f"invalid partner for {unit}")
        membership = [key_of_bond(b) for b in names_of(main) + names_of(cooperation)]
        actual = [key for key, bond in bonds.items() if enemy in bond["members"]]
        require(set(membership) == set(actual), f"membership disagrees for {unit}")
        trait = dict(id="mon_trait_" + enemy.removeprefix("enemy_"), unitName=unit, tier=tier, name=name,
                     desc=desc, partner=ids[partner][0], link=link, bonds=actual)
        if unit in growth_rows:
            growth_name, definition = growth_rows[unit]
            require(name == growth_name and points == " / ".join(map(str, definition["thresholds"])) + " 点",
                    f"growth stages disagree for {unit}")
            trait["growth"] = definition
        else:
            require(points == "—", f"missing growth rule for {unit}")
        traits[enemy] = trait

    require(set(traits) == set(enemy_ids), "original monster IDs and traits disagree")
    require({id for id, trait in traits.items() if sum(bonds[b]["kind"] == "main" for b in trait["bonds"]) != 1}
            == {"enemy_1104_lfkght_3"}, "Left Hand must be the only dual-main recruit")
    require(traits["enemy_1104_lfkght_3"]["bonds"] == ["mon_v2_relief", "mon_v2_rebirth"],
            "Left Hand must count for both 换防 and 再生")
    return dict(version=VERSION, summonOnly=list(SUMMON_ONLY), bonds=bonds, traits=traits)


def apply_weakness_update(design):
    """The December rules supersede the workbook's original weakness refreshes."""
    traits = design["traits"]
    caster = traits["enemy_1023_jmage"]
    caster["desc"] = "首次攻击时令目标法术抗性降低8点，持续4秒。若目标已有破绽，再施加一层破绽。每个干员每波一次。"
    caster["link"] = "侦察兵给攻击者施加破绽，术师再补上一层。"
    scout = traits["enemy_1402_tgshd_2"]
    scout["desc"] = "被原生攻击命中后，首次使攻击者暴露时，同时给该干员施加一层破绽。若侦察兵处于数值护盾保护下，改为施加两层。每个干员每波一次。"
    scout["link"] = "侦察兵的护盾使它能更快叠加攻击者的破绽。"
    boar = traits["enemy_1309_mhboar_2"]["growth"]
    boar["trigger"] = "本体连续前进至少2格后，首次冲撞实际命中一名阻挡者并施加破绽。"
    boar["upgrades"] = [
        "长坡蓄势每次施加两层破绽。",
        "仍施加两层破绽。冲撞前目标已有破绽时，护盾由自身最大生命的10%提高至14%，持续4秒。",
    ]
    for stage in design["bonds"]["mon_v2_pursuit"]["stages"]:
        stage["desc"] = stage["desc"].replace("并刷新破绽", "并额外施加一层破绽")


def apply_reunion_update(design):
    """Keep the bond ID and stage settings when updating the Reunion roster."""
    bond_id = key_of_bond("盾线掩进")
    reunion = design["bonds"][bond_id]
    reunion["name"] = "整合运动"
    for enemy in ("enemy_10124_uashld_2", "enemy_1402_tgshd_2", "enemy_1403_gunsho"):
        reunion["members"].remove(enemy)
        design["traits"][enemy]["bonds"].remove(bond_id)


# Add-on thresholds and effects reflect the approved December revision. Numbers in the
# generated descriptions and the balance editor are resolved from these same parameters.
ADDONS = {
    "special": ([3, 5, 7], dict(radius=2, shieldPct=[8, 12, 12], shieldSeconds=4, controlReductionPct=[0, 0, 30]), [
        "每枚特异棋子每回合首次解除眩晕、冻结或束缚时，为同路{radius}格内生命比例最低的另一名怪物提供其最大生命{shieldPct}%的护盾，持续{shieldSeconds}秒。没有其他目标时给自己。",
        "", "持盾期间，下一次受到的眩晕、冻结或束缚持续时间缩短{controlReductionPct}%。"]),
    "fly": ([3, 4, 6], dict(approachRadius=1, radius=2, duration=[4, 6, 6], speedPct=[0, 20, 20],
                            speedSeconds=3, attackSpeedReduction=[0, 0, 15], slowSeconds=3), [
        "每席每个红门每回合首次有飞行成员接近到一名干员{approachRadius}格内时，校准该干员脚下地块{duration}秒。",
        "同路{radius}格内最近的一名地面友军移速提高{speedPct}%，持续{speedSeconds}秒。",
        "同路任意怪物首次命中该校准格上的干员时，使其攻击速度降低{attackSpeedReduction}点，持续{slowSeconds}秒。"]),
    "times": ([2, 4], dict(hitCount=2, radius=2, healPct=[6, 10], encourageSeconds=[0, 4]), [
        "每枚频次棋子每回合产生的首个按受击次数结算的原生器物、余烬或傀儡，第{hitCount}次有效受伤时，为同路{radius}格内生命比例最低的友军回复其最大生命的{healPct}%。",
        "受治者另获鼓舞{encourageSeconds}秒。"]),
    "element": ([3, 5], dict(attackCount=2, elementPct=[20, 35], encourageSeconds=[0, 4]), [
        "每回合分别统计每名干员受到本席元素成员攻击的次数，同一棋子可重复计数。从第{attackCount}次起，该次攻击造成的元素损伤提高{elementPct}%。",
        "该次攻击引发元素损伤爆发时，攻击者获得鼓舞{encourageSeconds}秒。"]),
    "dot": ([2, 3], dict(damagePct=[25, 40]), ["持续成员造成的持续伤害提高{damagePct}%。", ""]),
    "invisible": ([2, 4], dict(damagePct=[50, 80]), [
        "隐匿成员每次进入或失去隐匿时，对自身周围八格内的干员造成自身攻击力{damagePct}%的真实伤害。入场自带隐匿也会触发。", ""]),
    "reflection": ([2, 4], dict(radius=2, shieldPct=[6, 10], shieldSeconds=4, cooldown=8,
                               resReduction=[0, 8], resSeconds=3), [
        "原生折射生效期间，受到干员直接法术攻击命中时，为同路{radius}格内最近的另一名折射成员提供其最大生命{shieldPct}%的法术护盾，持续{shieldSeconds}秒。没有其他目标时给自己。每枚棋子冷却{cooldown}秒。",
        "干员击破该盾时，其法术抗性降低{resReduction}点，持续{resSeconds}秒。"]),
    "critic": ([3, 5, 7], dict(windowSeconds=4, cooldown=6, weaknessLayers=[1, 2, 3]), [
        "同路两枚不同致命棋子在{windowSeconds}秒内先后直接命中同一干员时，后一次命中施加{weaknessLayers}层破绽。每席对同一干员冷却{cooldown}秒。", "", ""]),
    "reborn": ([3, 4, 6], dict(radius=2, healPct=[6, 10, 10], shieldPct=[0, 0, 8], shieldSeconds=4), [
        "每枚复苏棋子每回合首次完成原生重生、分裂或死亡召唤时，为同路{radius}格内生命比例最低的另一名怪物回复其最大生命的{healPct}%。",
        "", "重生者或首只子体另获自身最大生命{shieldPct}%的护盾，持续{shieldSeconds}秒。"]),
}


def apply_addon_update(design):
    # Preserve real exceptions in the old recruit records (e.g. innate flight is not the same as membership).
    cards = json.loads((CHESS_DIR / "chess.json").read_bytes())
    legacy = json.loads((CHESS_DIR / "bonds.json").read_bytes())
    bonds, traits = design["bonds"], design["traits"]
    for key in [key for key, bond in bonds.items() if bond["kind"] != "main"]:
        del bonds[key]
    for trait in traits.values():
        trait["bonds"] = [key for key in trait["bonds"] if key in bonds]
    for slug, (thresholds, parameters, effects) in ADDONS.items():
        key, old_key = "mon_v2_addon_" + slug, "mon_sub_" + slug
        members = [enemy for enemy in traits if old_key in cards["chess_mon_" + enemy]["bonds"]]
        require(thresholds == sorted(set(thresholds)) and thresholds[-1] <= len(members),
                f"unreachable add-on thresholds for {key}")
        levels = {key: value if isinstance(value, list) else [value] for key, value in parameters.items()}
        require(all(len(values) in (1, len(thresholds)) for values in levels.values()), f"incomplete levels for {key}")
        template = ""
        stages, templates = [], []
        for i, (threshold, effect) in enumerate(zip(thresholds, effects, strict=True)):
            template += effect
            templates.append(template)
            values = {key: vs[0] if len(vs) == 1 else vs[i] for key, vs in levels.items()}
            stages.append(dict(threshold=threshold, name=("一档", "二档", "三档")[i], desc=template.format(**values)))
        bonds[key] = dict(id=key, name=legacy[old_key]["name"], kind="addon", thresholds=thresholds,
                          members=members, stages=stages, parameters=levels, stageTemplates=templates)
        for enemy in members:
            traits[enemy]["bonds"].append(key)


def apply_monster_membership_update(design):
    additions = {
        "mon_v2_rush": ("enemy_1072_dlancer", "enemy_1413_mmstck"),
        "mon_v2_airstrike": ("enemy_1407_hummbd",),
    }
    bonds, traits = design["bonds"], design["traits"]
    for key, enemies in additions.items():
        require(not set(enemies).intersection(bonds[key]["members"]), f"duplicate members for {key}")
        bonds[key]["members"].extend(enemies)
        for enemy in enemies:
            traits[enemy]["bonds"] = [id for id, bond in bonds.items() if enemy in bond["members"]]


def apply_main_bond_classification(design):
    for bond in design["bonds"].values():
        if bond["kind"] == "main" and bond["id"] != "mon_v2_rush" and len(bond["stages"]) < 3:
            bond["kind"] = "minor"


def apply_faction_update(design):
    """Keep the original workbook keys and the add-on roster stable."""
    bonds, traits = design["bonds"], design["traits"]
    names = {
        "relief": "骑士团", "rhine": "哥伦比亚", "ranging": "校射",
        "court": "萨卡兹", "bloodline": "鲜血王庭", "slug": "源石虫", "souls": "死魂灵",
        "airstrike": "无人机", "ensemble": "巫王余响", "budding": "变异生物",
        "convoy": "鸭爵金币", "carnival": "狂欢节", "theater": "蓝卡坞",
        "jailbreak": "曼斯菲尔德", "pursuit": "追猎", "escort": "盾援", "rebirth": "遗泽",
    }
    for key, name in names.items():
        bonds["mon_v2_" + key]["name"] = name
    # The four film units can still reach both camera stages without the troupe spectator.
    theater = bonds["mon_v2_theater"]
    theater["members"].remove("enemy_2009_csaudc")
    theater["thresholds"][1] = theater["stages"][1]["threshold"] = 4
    bonds["mon_v2_pathfinder"]["members"].remove("enemy_1406_chghmr")
    # The LT guards now share the electric field with the four Rhine Lab units.
    guards = ("enemy_1328_cbjedi", "enemy_1329_cbshld")
    arena = bonds["mon_v2_relief"]
    for guard in guards:
        arena["members"].remove(guard)
    arena["thresholds"][1] = arena["stages"][1]["threshold"] = 3
    arena["stages"][1]["desc"] = arena["stages"][1]["desc"].replace("触发换防", "触发「骑士团」")
    arena["example"] = ("锋盔骑士团学徒独自入场时给自己加盾。护盾被击破时，附近生命比例最低的沸血骑士团精锐会获得鼓舞和治疗，"
                        "若正在被阻挡，还能触发接替决斗。三种骑士上阵时，学徒会再获得一层护盾。")
    bonds["mon_v2_rhine"]["example"] = ("弧光镜卫承伤获得护盾，护盾被击破后在脚下留下电场。"
                                       "弧光锋卫持盾普攻降低目标法术抗性，让电场造成更多伤害。")
    additions = {
        "rhine": guards,
        "dublinn": ("enemy_1172_dugago",),     # 守墓石像
        "bloodline": ("enemy_1360_dfello",),   # 新生血裔
        "decay": ("enemy_1270_nhstlk",),       # 逐腐兽
        "delegation": ("enemy_1388_wingnt",),  # “投石机”
        "hounds": ("enemy_1165_duhond",),      # 深池侦察犬
        "shieldline": ("enemy_1026_aghost", "enemy_1000_gopro_2"),  # 幽灵组长、猎狗pro
        "ranging": ("enemy_1406_chghmr",),     # 战线推进者
        "pursuit": ("enemy_2009_csaudc", "enemy_1403_gunsho", "enemy_1402_tgshd_2"),
        "escort": ("enemy_10124_uashld_2",),   # 集团军中坚盾卫
    }
    for key, members in additions.items():
        bonds["mon_v2_" + key]["members"].extend(members)
    for key, bond in bonds.items():
        unique(bond["members"], key)
        require(set(bond["members"]) <= traits.keys(), f"unknown recruit for {key}")
        require(bond["thresholds"][-1] <= len(bond["members"]), f"unreachable tier for {key}")
    for enemy, trait in traits.items():
        trait["bonds"] = [key for key, bond in bonds.items() if enemy in bond["members"]]
        require(any(bonds[key]["kind"] != "addon" for key in trait["bonds"]), f"missing pool bond for {enemy}")
        trait["link"] = trait["link"].replace("押运护盾", "「鸭爵金币」的护盾")
    # Keep suggested partners in the same draw after the transfers.
    traits["enemy_1328_cbjedi"].update(partner="enemy_1329_cbshld",
        link="锋卫持盾时普攻降低目标的法术抗性，镜卫破盾后留下的电场能对该目标造成更多伤害。")
    traits["enemy_1329_cbshld"].update(partner="enemy_1328_cbjedi",
        link="镜卫承伤获得护盾，破盾后在脚下留下电场。让锋卫在附近持盾攻击，降低电场内目标的法术抗性。")
    traits["enemy_1104_lfkght"].update(partner="enemy_1103_wdkght_2",
        link="学徒先行入场给自己加盾，破盾时可鼓舞附近低血的沸血骑士，使其在受阻挡时反击。")
    traits["enemy_1103_wdkght_2"].update(partner="enemy_1104_lfkght",
        link="让沸血骑士在学徒身边接敌。学徒破盾时若鼓舞到被阻挡的沸血骑士，可触发接替决斗。")
    traits["enemy_1252_lysytb_2"]["link"] = "复制体给动力装甲补盾，护盾被击破后可再次触发过载并刷新电场。"
    traits["enemy_1254_lypa_2"]["link"] = "复制体补的护盾被击破时，动力装甲能发动过载，并在脚下留下持续伤害的电场。"
    traits["enemy_2009_csaudc"].update(partner="enemy_1403_gunsho",
        link="看客被阻挡时给干员施加破绽，速射轻弩手可以追击该目标，并用直击波及另一名干员。")
    traits["enemy_10094_crstf"].update(partner="enemy_10097_crshd",
        link="设计师被阻挡时施加破绽，收音师即使位于摄影区域内，也能对相邻干员造成伤害。")
    traits["enemy_1213_mtrsnp"].update(partner="enemy_1219_mtrbty",
        link="信使打空弹匣后标记目标，狙击手用带弹普攻追击，忽略部分防御并补回弹药。")
    traits["enemy_1406_chghmr"].update(partner="enemy_10162_mnctpt",
        link="推进者普攻阻挡者时可校准其地块，自制投石机随后攻击该格，溅射周围干员。")
    final_stage = bonds["mon_v2_bloodline"]["stages"][-1]
    final_stage["desc"] = final_stage["desc"].replace("受伤原生血裔", "受伤的鲜血王庭原生成员")


def validate_cards(design):
    for name in CHESS_DIR.glob("**/chess.json"):
        chess = json.loads(name.read_bytes())
        monsters = {i.removeprefix("chess_mon_") for i, record in chess.items()
                    if i.startswith("chess_mon_") and record["visible"] and not record["isGolden"]}
        require(monsters == set(design["traits"]).union(SUMMON_ONLY), f"workbook monster IDs disagree with {name}")
        for enemy, trait in design["traits"].items():
            card = chess["chess_mon_" + enemy]
            require(trait["tier"] == card["tier"] == chess[card["goldenId"]]["tier"],
                    f"tier differs from {name} for {enemy}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workbook", type=Path)
    parser.add_argument("--out", type=Path, default=OUTPUT)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    design = catalogue(args.workbook)
    apply_weakness_update(design)
    apply_reunion_update(design)
    apply_monster_membership_update(design)
    apply_addon_update(design)
    apply_main_bond_classification(design)
    apply_faction_update(design)
    validate_cards(design)
    design_hash = json.dumps(design, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    final = { "version": design.pop("version"), "revision": sha256(design_hash.encode("utf-8")).hexdigest(), **design }
    data = (json.dumps(final, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    if args.check:
        require(args.out.read_bytes() == data, "the versioned invasion catalogue is out of date")
    else:
        args.out.write_bytes(data)
    print(f"{args.out}: {len(final['traits'])} recruits, {len(final['bonds'])} bonds")


if __name__ == "__main__":
    main()

