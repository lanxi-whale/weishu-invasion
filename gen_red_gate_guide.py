"""Generate the player guide using the same Chinese rules as the offline catalogue."""
from collections import Counter
from pathlib import Path
import json
import subprocess

ROOT = Path(__file__).resolve().parent
data = json.loads((ROOT / "怪物图鉴/data.js").read_text("utf-8").strip().removeprefix("window.MONSTERS = ").removesuffix(";"))
sections = {"主羁绊": "mainBonds", "小羁绊": "minorBonds", "附加羁绊": "subBonds"}
bonds = {r["key"]: r for field in sections.values() for r in data[field]}
units = {m["id"]: m for g in data["groups"] for m in g["items"] if m["recruit"]}
roles = ["输出", "防护", "辅助", "控制", "削弱", "突进", "续航"]
counts = Counter(m["trait"]["role"] for m in units.values())
assert set(roles) == set(counts) and len(units) == 187 and len(bonds) == 40
assert sum(len(b["stages"]) for b in bonds.values()) == 80
for field in ("name", "supportText", "growthText", "skillText"):
    assert len({m["trait"][field] for m in units.values()}) == len(units), field
assert len({(m["trait"]["relay"]["to"], m["trait"]["relay"]["effect"]) for m in units.values()}) == len(units)
assert len({tuple(m["trait"]["skill"][key] for key in ("trigger", "target", "action")) for m in units.values()}) == len(units)


def row(*values):
    return "| " + " | ".join(str(v).replace("|", "\\|").replace("\n", "<br>") for v in values) + " |"


def header(*values):
    return row(*values) + "\n" + row(*(["---"] * len(values)))


# Use the same catalog as the draft. The guide must never have a separate
# copy of the costs, descriptions or monster names.
leaders = json.loads(subprocess.check_output(["node", "--input-type=module", "-e", """
import { MONSTER_LEADERS, monsterLeaderBand } from './game/shared/monsterLeaders.js';
import { strategyTerms } from './game/shared/redGateLeaders.js';
console.log(JSON.stringify(MONSTER_LEADERS.map(({bandIds})=>{
  const band = monsterLeaderBand({bandId:bandIds[0]}, {}, 'red-gates');
  const s = band.invasionStrategy;
  return { name:band.name, terms:strategyTerms(s), ...s };
})));
"""], cwd=ROOT, encoding="utf-8"))
assert len({s["title"] for s in leaders}) == 17 and sum(s["active"] for s in leaders) == 5

lines = ["""# 卫戍协议：侵略 v2.8.0　首领策略、双红门布阵与怪物成长

**先看谁进门，再决定培养谁。** 右侧的 A 轴是上方红门，B 轴是下方红门。换一张卡的位置，留意它前后的受益者、对门搭档，以及这回合能练出的属性。

[布阵入门](#布阵入门)　[首领策略](#首领策略)　[六卡示例](#六卡示例)　[主羁绊](#主羁绊)　[小羁绊](#小羁绊)　[附加羁绊](#附加羁绊)　[单位索引](#单位索引)　[设计参考](#设计参考)

## 布阵入门

1. **一格就是一组。** 上门看 A 列，下门看 B 列。每个单位排一个号，带几只怪就叠几层头像。右上角显示数量，旁边是第一只进门的时间。比如 A01 有 3 只，标着 2 秒，就会在 2、2.2、2.4 秒连续进门。A02 最早在 2.6 秒开始。两门各排各的。
2. **看谁帮谁。** 假如你点了 A02，上一个单位是 A01，下一个是 A03，对门同号是 B02，对门大一号是 B03。即使 A02 带 3 只怪，它们也都算 A02。哪怕 A03 和 A02 名字相同，两组仍然分开算。点加成旁的编号就能找到对方。← 是收到，→ 是送出，◆ 是自己。↑ 表示上回合有成长。
3. **看时间。** 金色的时间表示两组同时开始进门。号码相同也可以不同步。同组后面的怪不会触发另一轮接力。接力在出发前就定好，前一组倒下也不会重排。没有合适对象时加成不会转给自己。「换道突袭」和「牵丝并进」会移动整组。只写一次的触发条件按整组判定。
4. **凑羁绊。** 同阵营内按本玩家上场的不同怪物种类判断门槛。普通卡与同种金卡合算一种。只用达到的最高档，升档会替换低档。指挥官和盟约方沿用各自原有规则。
5. **多拿一项加成。** 主羁绊和小羁绊都亮起时，让它们的成员互相接力。如果送出方或接收方还亮起了附加羁绊，就能再给接收方一项加成。先看送出方，再看接收方，只取第一个亮起的附加羁绊。
6. **看成长。** 发生真实命中、首次受伤、走够距离、阵亡等指定事件后，这张卡下回合起保留成长。有效范围为本局持有期间。每卡每回合最多一次，多只出场、子体、多路战斗都不能重复领取。升金通常保留合成材料中的最高值。选「回收改装」可合并成长。卖掉再买从零开始。

### 哪些数值会留到下一回合

只有卡上的个人成长会保留。所属羁绊中任意一项激活，就按加强值结算，到上限时只补足剩余差额。生命和攻击按当轮基础数值计算，防御、法抗和攻速按点数计算。
""", header("个人属性", "常规成长", "所属羁绊激活", "本局上限")]
lessons = {m["trait"]["lesson"]["stat"]: m["trait"]["lesson"] for m in units.values()}
for key in ("hp", "atk", "def", "res", "aspd"):
    item = lessons[key]
    lines.append(row(item["label"], *("+" + str(item[field]) + item["unit"] for field in ("base", "linked", "cap"))))
lines.append("""
固定属性和整组加成都给目标单位里的每只怪。写明“第一次”的技能每回合整组只触发一次。写明“一只”的技能只帮满足条件的那只怪。走够距离却没找到目标时，会边走边等。炮弹落地打中才算命中。

计算接力时会算上本局成长，不会再转送他人给的加成。直接加到属性上的数值可以相加，同名临时效果取最高值。

## 首领策略

**新手先试「重盾开路」。** 上门依次放磨砻、源石虫。点红门轴上的策略名，点上门任意一组，确认花费 1 资金。磨砻每只获得自身生命上限 20% 的护盾，跟在后面的源石虫每只获得 10%。两组各自进场时开始计时。要是最前面还有飞行怪，就从第一组地面怪算起。

金色「主动」每个备战回合最多确认一次。点亮起的目标，确认后才扣费。也能从原来的策略按钮拖到目标上。「牵丝并进」先选领队，再选同门靠后的另一组，重复点击已选目标可重选。棋子升金会继承已下达的指令。卖掉指定目标、把一对拆到两门或让顺序失效时，本回合可以免费重选。下回合重新选择，资金不会退回。

「被动」满足条件就生效。红门编号上的王冠标出策略涉及的组。点该组可以看条件和接力去向。只在合成或刷新时生效的策略不用选红门。进入联防时不会再领一次单独战斗的开场效果或奖励。

""")
for active, label in ((True, "主动策略"), (False, "被动策略")):
    lines += ["", "### " + label, "", header("首领", "策略", "作用", "使用条件", "效果", "用法")]
    for s in leaders:
        if s["active"] == active:
            lines.append(row(s["name"], "**" + s["title"] + "**", s["role"], s["terms"], s["desc"], s["tip"]))
lines.append("""
### 怎么排更合适

- **想打两路**　选「双线合击」。先让 A01 和 B01 同时进门，再尝试 A02 和 B02。两门单位数量无需完全相同。
- **想养一张主力**　选「回收改装」。两张同名源石虫分别练出 3% 和 5% 生命，第三张没练过也没关系。升金再送一次 3% 的基础成长，最后得到 11%。
- **只想走一路**　选「接枝再战」。前排倒下时，把当时攻击力的 20% 临时送给下一组。前排有 390 点攻击时，下一组每只都能多拿 78 点攻击，持续 8 秒。
- **想换门或提速**　换道突袭改变整组走的门，牵丝并进把整组往前拉。两种操作都会重排同门前后关系和对门同号关系。点王冠检查新的受益者。

## 六卡示例

选「炎」「源石虫」「频次」均可激活的阵容。按右侧卡序摆出下面两路，时间以你的地图、回合和指令为准。

| 红门 | 第 1 张 | 第 2 张 | 第 3 张 |
| --- | --- | --- | --- |
| A 上方 | 磨砻 | 源石虫 | 身观 |
| B 下方 | 俗心 | 高能源石虫 | 灼热源石虫 |

- 磨砻用「成双落印」把 36 点防御送给身观。身观用「照身返伤」保护同门上一个单位源石虫，给它 4 点法抗。
- 身观属于炎，源石虫属于同名小羁绊。频次已激活时，这次回护还会让源石虫首次命中后获得 12 点攻速，持续 6 秒。
- 俗心让后两张卡各得 5 点攻速。高能源石虫倒下会在身边破甲，还能在出发前给灼热源石虫一面护盾。
- 灼热源石虫照应对门第 3 张的身观，让它首击降低目标 6 点法抗，持续 4 秒。把磨砻和身观交换，受益者也会改变。

### 还有四种排法

- 想让前排扛住第一波，试试让飞行成员排在地面卡后面。「掠翼」寻找前面最近的地面卡，中间夹一张地面卡会改变护盾归属。
- 想让两路互相照应，把骑士团成员分到两门。各门最先入场的骑士可用对方的攻击力决定比武伤害。
- 想架起远程交叉火力，把高准度伦蒂尼姆城防自行炮放在一门，另一门让两名远程怪物领队。它们首击每隔一格追加攻击力 13% 的物理伤害，最多计算 3 格。
- 想专练寻仇者，让它有机会在半血时活下来。「背水复仇」先帮上一个单位补伤害，自己跌到半血后短时间同时提高攻击和攻速。

## 羁绊速查

下表每行对应一个激活档位。成员数只统计可招募怪物种类，便于在图鉴中选卡。""")
for title, field in sections.items():
    lines.extend(["", "## " + title, "", header("羁绊", "成员数", "激活种数", "效果名", "本档效果")])
    for b in data[field]:
        member_count = sum(b["key"] in m["trait"]["bonds"] for m in units.values())
        for stage in b["stages"]:
            lines.append(row(b["name"], member_count, stage["threshold"], stage["name"], stage["desc"]))

lines.extend(["", "## 单位索引", "",
              "　".join(f"[{role} {counts[role]}](#{role})" for role in roles), "",
              "按主要战斗职责分类。每张卡还各有一项接力和一项成长，接力对象与战斗技能目标可以不同。在游戏的「侵略报告」中选择羁绊，再点成员区右上角的「全部职能」筛选。要找全阵营同一职能的怪物，可在浏览器中打开同目录的 [离线怪物图鉴](怪物图鉴/index.html)，按名称、职责和羁绊查找。"])
for role in roles:
    lines.extend(["", "### " + role, "", header("怪物", "阶", "羁绊", "特质", "进门接力", "战斗效果", "个人成长")])
    for m in sorted(units.values(), key=lambda r: (r["tier"], r["name"])):
        t = m["trait"]
        if t["role"] == role:
            lines.append(row(m["name"], m["tier"], "、".join(bonds[k]["name"] for k in t["bonds"]), t["name"],
                             t["supportText"], t["skillText"], t["growthText"]))

lines.extend(["", """## 设计参考

- 《三国演弈》把行动次序和队友互助放进战法，也有通过击杀获取个人数值的设计。本版把决策放在双门出发顺序，成长条件按怪物原有行为分别设定。[陈仓战法与行动次序](https://news.17173.com/content/05112026/211925577.shtml) · [武将机制调整](https://news.17173.com/content/02112025/170301381.shtml)
- 《炉石传说》酒馆战棋的相邻单位配合、永久强化提供了区分本回合赠礼和长期培养的思路。[酒馆战棋机制介绍](https://hearthstone.blizzard.com/en-gb/news/23714527/battlegrounds-revamp-coming-tomorrow)
- 《云顶之弈》以绪塔尔利用元素格影响站位。这里让同一张怪物随卡序改变受益者，布阵时直接显示结果。[以绪塔尔元素格](https://teamfighttactics.leagueoflegends.com/en-gb/news/game-updates/runeterra-reforged-horizonbound-gameplay-overview/)
- Super Auto Pets 的退场触发和后位选择，启发了接力以及阵亡时给队友留下收益的设计。[触发条件与对象示例](https://superautopets.wiki.gg/wiki/Glossary)

本版的双门判定、单位特质、数值与上限均为本项目设计。""", "", "规则校验值 " + data["revision"], ""])
target = ROOT / "怪物羁绊与特质设计-v2.8.0.md"
target.write_text("\n".join(lines), encoding="utf-8")
print(target.name, len(units), len(bonds), target.stat().st_size)
