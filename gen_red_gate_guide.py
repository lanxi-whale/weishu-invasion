"""Generate the player guide using the same Chinese rules as the offline catalogue."""
from collections import Counter
from pathlib import Path
import json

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


lines = ["""# 卫戍协议：侵略 v2.7.0　双红门布阵与怪物成长

**先看谁进门，再决定培养谁。** 右侧的 A 轴是上方红门，B 轴是下方红门。换一张卡的位置，留意它前后的受益者、对门搭档，以及这回合能练出的属性。

[布阵入门](#布阵入门)　[六卡示例](#六卡示例)　[主羁绊](#主羁绊)　[小羁绊](#小羁绊)　[附加羁绊](#附加羁绊)　[单位索引](#单位索引)　[设计参考](#设计参考)

## 布阵入门

1. **看顺序。** 移动棋子后，两条轴会重排。头像旁的序号按每只怪物计算，时间用秒表示。◆ 标出每张卡的首只，金色连线表示同刻。两轴分别紧凑排列，精确时间看数字。对门同位比较两边的卡序，和两门是否同时进门无关。
2. **看去向。** 点头像，查看进门属性、本回合成长条件、收到和送出的加成。← 是收到，→ 是送出，◆ 是自身效果。每条接力旁的编号指向对方卡牌的首只，例如 B#04 代表下门第 4 只。点这条接力就能跳过去，适合区分同名卡。点「查看详情」展开单位资料。点问号查规则，点标题折叠。时间轴上的 ↑ 指上回合练出的数值。
3. **排前后位。** 同门首只决定卡序。一张卡出多只、拆分出发或产生子体，都不会占用多个接力位。前位可以受后位保护，后位也能继承前位给出的属性。指定的接收位置为空、指向自己，或首击增益给了不能攻击的单位时，那次传递无效。接力在出发前锁定，前位阵亡不会让队列重排。
4. **凑羁绊。** 同阵营内按本玩家上场的不同怪物种类判断门槛。普通卡与同种金卡合算一种。只用达到的最高档，升档会替换低档。指挥官和盟约方沿用各自原有规则。
5. **串起三类羁绊。** 已激活的主羁绊成员把特质传给已激活的小羁绊成员，或反向传递，双方只要有一个已激活的附加羁绊，就有机会再给接收者一项临时效果。优先用传递者的第一个已激活附加羁绊，然后看接收者。具体效果见附加羁绊表的「主小接力」。
6. **看成长。** 发生真实命中、首次受伤、走够距离、阵亡等指定事件后，这张卡下回合起保留成长。有效范围为本局持有期间。每卡每回合最多一次，多只出场、子体、多路战斗都不能重复领取。升金保留合成材料中的最高值，卖掉再买从零开始。

### 哪些数值会留到下一回合

只有卡上的个人成长会保留。所属羁绊中任意一项激活，就按加强值结算，到上限时只补足剩余差额。生命和攻击按当轮基础数值计算，防御、法抗和攻速按点数计算。
""", header("个人属性", "常规成长", "所属羁绊激活", "本局上限")]
lessons = {m["trait"]["lesson"]["stat"]: m["trait"]["lesson"] for m in units.values()}
for key in ("hp", "atk", "def", "res", "aspd"):
    item = lessons[key]
    lines.append(row(item["label"], *("+" + str(item[field]) + item["unit"] for field in ("base", "linked", "cap"))))
lines.append("""
接力读取已经应用个人成长的面板。直接加到属性上的数值可以相加，临时赠礼中同一效果只取最高值。别人给你的加成不会作为第二次传递的基数。每张卡的战斗特质每回合至多发动一次，行进类特质走够距离后若范围内无人，会在行进中等到首次找到目标。炮击按落点命中判定。

## 六卡示例

选「炎」「源石虫」「频次」均可激活的阵容。按右侧卡序摆出下面两路，时间以你的地图、回合和指令为准。

| 红门 | 第 1 张 | 第 2 张 | 第 3 张 |
| --- | --- | --- | --- |
| A 上方 | 磨砻 | 源石虫 | 身观 |
| B 下方 | 俗心 | 高能源石虫 | 灼热源石虫 |

- 磨砻用「成双落印」把 36 点防御送给身观。身观用「照身返伤」回护前位源石虫，给它 4 点法抗。
- 身观属于炎，源石虫属于同名小羁绊。频次已激活时，这次回护还会让源石虫首次命中后获得 12 点攻速，持续 6 秒。
- 俗心让后两张卡各得 5 点攻速。高能源石虫倒下会在身边破甲，还能在出发前给灼热源石虫一面护盾。
- 灼热源石虫照应对门第 3 张的身观，让它首击降低目标 6 点法抗，持续 4 秒。把磨砻和身观交换，受益者也会改变。

### 还有三种排法

- 想让前排扛住第一波，试试让飞行成员排在地面卡后面。「掠翼」寻找前面最近的地面卡，中间夹一张地面卡会改变护盾归属。
- 想让两路互相照应，把骑士团成员分到两门。各门最先入场的骑士可用对方的攻击力决定比武伤害。
- 想架起远程交叉火力，把高准度伦蒂尼姆城防自行炮放在一门，另一门让两名远程怪物领队。它们首击每隔一格追加攻击力 13% 的物理伤害，最多计算 3 格。
- 想专练寻仇者，让它有机会在半血时活下来。「背水复仇」先给前位收割机会，自己跌到半血后短时间同时提高攻击和攻速。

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
target = ROOT / "怪物羁绊与特质设计-v2.7.0.md"
target.write_text("\n".join(lines), encoding="utf-8")
print(target.name, len(units), len(bonds), target.stat().st_size)
