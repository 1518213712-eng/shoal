#!/usr/bin/env python3
"""从 app/fonts/source 生成桌面字体和 unicode-range。运行 python3 tools/fonts.py。"""
from concurrent.futures import ProcessPoolExecutor
from io import BytesIO
from pathlib import Path
from unicodedata import name

from fontTools import subset
from fontTools.otlLib.builder import buildCoverage, buildLookup
from fontTools.ttLib.tables import otTables as ot
from fontTools.ttLib import TTFont

APP = Path(__file__).resolve().parents[1] / "app"
FONTS = APP / "fonts"
OUT = FONTS / "slices"
# 固定界面和词典的字频快照，避免改文案时打乱已有分片。
COMMON = (
    "的一在不用时是对里接个话和已有开面下件到上文这了能后行回同没度点着来目动只与字项中分成重出总看本那入控写会口子就天新按换"
    "条选正格模自可段做过查标页复录画要先几它前家去改机哪图多单型数步连活地派边鱼未理手认还屏工色名水再最次定收完每游读问额加"
    "位当方都发等整记台留全排网置主首鲨进或放池给从表原样么取示以由除务变打说也列己保存得技小任关各起两停内处并底片码把端输头"
    "建断推设试预移交作命为你式态无确览部请档窄安算线明清走什群速间份掉窗经才亮候共别右夹强检界空装制谁题余儿应框照版状令卡让"
    "跑量容带快流现块大法结路限切删失统七号据源直备消登跟体布更独续三句实恢调人所显气种组启址外待择此白光免向少左构桌近送钮阅"
    "器径测第败区层往指提比展计颜事剩载配代另归慢旧生道长需高使好引真缓见其官密序持果横类终补该键闭压常报效秒规遍仍决参合局找"
    "拖搜权止沿答避默仅跳退静二住允刚始幕求离脑订许运钥于准击占员尾浏深管继编节宽帧日添然电绝被链齐侧像公周固导我拿暗核致询身"
    "转副张操栏立系则审怎截折滚索缩者语达错修半域将扫拒支相程考刻包化忆户案稿络落超附随之功叠套思执拆浅演焦盖盘耗词越通顺例供"
    "围息撤淡素至草角言阵隔优元减散暂期析滑满眼维账追钟验助即弹意挑摆早短级英访返东久储创反商均太环站缘西覆视解资辅鼠些产今厂"
    "圈场基填尽形影很挂范轮但刷又圆平微性授描板率知符筛紧约细菜负远途销防顶便兜叫增干挪校私积翻衬观证轴适镜队靠骤义互他传低值"
    "双含如尚巴异弯弱想挤替服束架染温漫省矩签贴辑迹透隐难且估假具典历响声壳心批插晚末渲碎称简裁论责软针闪丢依偏六冲史否尺居情"
    "承抢护括挡敲旁智树梳概永波浮混碰糊纹缺航识误谱费车轻际降露黑串临们信偶充十千及告因够寸射属差律志擎景朝松某注泳玻璃研纠缝"
    "罩聊背花藏觉述释闲乙书介匹受吸四堆媒尔嵌库循必忙感懂携摊术杂楚死毛汇沉漏灯灰热物珀琥甲略百硅硬禁稍穿突篇缸肩脚触讲评详迁"
    "逐阴音频鳍万丙九付何倍划判却司吃吧呼品团坐塞境夜央奏帮幂延担拉拼掩播敛月栅渐滤牌病稳笔箭精纯绘老联脉脊膀获议豹赖跨迟遥采"
    "钱阶阻零须餐馈驻骨鿿严乎乐乱云五伸似借傍克冗凭函办匀匙协南危呐咬哈唯垫墨士封岸峰希废弃弧患扣抖拍拐拦拽挖挥搭撑故料易星昨"
    "晨普晰桥棵椎母毫汉汰浓海淘渡潜瀑灭炼盏监督矮砌碍社竞章策粒粗绍绑绪缀署美而聚股脸若茬荡虚裸警诉赶趁足距践逃逸逻遮邮铺锚锤"
    "闹险隙障隧雨雷领飘飞食饼驱鲭鲸丁丝举予伴兑况净刀剧剪力勾升印吞喊坏墙壬客宣尝岛币弄彼忽悔您戊戳戴托扩抗抬抵拟拢拨拱挨损掐"
    "搞摸撞攒斜斯晴曲曾极枚柔根梯棱椭槽欠污泡浪涅火灵烈熄甚畅皮眠睛睡磁竖繁纸绕罚职腾舍苹荐蔽虎衣裹讯译豆质贯贵辨逗造逼邻金钛"
    "锁锯镇阿集非饰饱马黄齿"
)


def groups(chars):
    han = {c for c in chars if 0x4E00 <= c <= 0x9FFF}
    # 拉丁和标点放在一起，以保留跨字符的定位和替换。
    text = {c for c in chars - han if c < 0x2400 or 0x3000 <= c <= 0x303F or 0xFF01 <= c <= 0xFF65}
    yield "text", sorted(text)
    yield "symbols", sorted(chars - han - text)
    common = [ord(c) for c in COMMON if ord(c) in han]
    for name, codes in [("common", common), ("han", sorted(han - set(common)))]:
        count = round(len(codes) / 215)
        for i in range(count):
            part = codes[i * len(codes) // count:(i + 1) * len(codes) // count]
            # 这段汉字笔画较多，整片压缩后会超过 120 KB。
            if name == "han" and i == 18:
                yield "han-18a", part[:len(part) // 2]
                yield "han-18b", part[len(part) // 2:]
            else:
                yield f"{name}-{i:02}", part


def ranges(codes):
    spans = []
    for c in sorted(codes):
        if spans and spans[-1][1] + 1 == c:
            spans[-1][1] = c
        else:
            spans.append([c, c])
    return ", ".join(f"U+{a:04X}" if a == b else f"U+{a:04X}-{b:04X}" for a, b in spans)


def narrow_apostrophe(font):
    cmap = font.getBestCmap()
    order = font.getReverseGlyphMap()
    gsub = font["GSUB"].table
    features = {r.FeatureTag: r.Feature for r in gsub.FeatureList.FeatureRecord}
    # 复用来源的比例字形，避免复制轮廓或改变中文引号的默认宽度。
    pwid, = features["pwid"].LookupListIndex
    latin = {glyph for c, glyph in cmap.items()
             if 48 <= c <= 57 or (chr(c).isalpha() and name(chr(c), "").startswith("LATIN "))}
    # CoreText 会先用 locl 换掉数字，原始字形和本地化字形都要认。
    for rec in gsub.FeatureList.FeatureRecord:
        if rec.FeatureTag == "locl":
            for index in rec.Feature.LookupListIndex:
                for sub in gsub.LookupList.Lookup[index].SubTable:
                    if hasattr(sub, "mapping"):
                        latin.update(dst for src, dst in sub.mapping.items() if src in latin)

    def rule(quotes, before, after):
        sub = ot.ChainContextSubst()
        sub.Format = 3
        sub.BacktrackCoverage = [buildCoverage(before, order)]
        sub.InputCoverage = [buildCoverage({cmap[ord(c)] for c in quotes}, order)]
        sub.LookAheadCoverage = [buildCoverage(after, order)]
        record = ot.SubstLookupRecord()
        record.SequenceIndex = 0
        record.LookupListIndex = pwid
        sub.SubstLookupRecord = [record]
        return sub

    # 只收窄两个拉丁字母中间的撇号，这种一定不是引号。成对的引号这里不碰：各家排版引擎切段不一样，
    # 会一边宽一边窄。整段没有汉字的回复由界面打开 pwid，连引号和省略号一起变窄。
    lookup = buildLookup([rule("’", latin, latin)])
    features["ccmp"].LookupListIndex.append(len(gsub.LookupList.Lookup))
    gsub.LookupList.Lookup.append(lookup)


def generate(weight):
    source = TTFont(FONTS / "source" / f"shoalserif-{weight}.woff2", recalcTimestamp=False)
    chars = set(source.getBestCmap())
    # 只解压一次，裁每片前从内存取得独立的字体表。
    source.flavor = None
    narrow_apostrophe(source)
    output = APP.parent / "dist/fonts"
    output.mkdir(parents=True, exist_ok=True)
    source.save(output / f"ShoalSerif-{weight}.otf")
    raw = BytesIO()
    source.save(raw)
    options = subset.Options()
    options.layout_features = ["*"]
    options.name_IDs = ["*"]
    options.name_languages = ["*"]
    options.name_legacy = True
    options.desubroutinize = True
    covered = set()
    css = []
    for label, codes in groups(chars):
        font = TTFont(raw, recalcTimestamp=False)
        cutter = subset.Subsetter(options=options)
        cutter.populate(unicodes=codes)
        cutter.subset(font)
        font.flavor = "woff2"
        path = OUT / f"shoalserif-{weight}-{label}.woff2"
        font.save(path)
        size = path.stat().st_size
        if not 40960 <= size <= 120000:
            raise ValueError(f"{path.name}: {size} bytes")
        actual = set(TTFont(path).getBestCmap())
        if actual != set(codes) or covered & actual:
            raise ValueError(path)
        covered.update(actual)
        css.append(f'@font-face {{ font-family: "Shark Serif"; font-weight: {weight} {weight+100}; '
                   f'font-display: swap; src: url("../fonts/slices/{path.name}") format("woff2");\n'
                   f'  unicode-range: {ranges(actual)}; }}')
    if covered != chars:
        raise ValueError(weight)
    print(weight, len(covered), "个字符，覆盖一致")
    return "\n".join(css)


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    with ProcessPoolExecutor(max_workers=2) as pool:
        faces = list(pool.map(generate, [400, 600]))
    for old in OUT.glob("shoalserif-*.woff2"):
        if not any(old.name in face for face in faces):
            old.unlink()
    header = """/* 由 tools/fonts.py 生成，字体许可见 app/fonts/README.md。 */
@font-face { font-family: "Shark Sans"; font-weight: 400; font-display: swap; src: local("AlibabaPuHuiTi_3_55_Regular"), local("Alibaba PuHuiTi 3 55 Regular"); }
@font-face { font-family: "Shark Sans"; font-weight: 500; font-display: swap; src: local("AlibabaPuHuiTi_3_65_Medium"), local("Alibaba PuHuiTi 3 65 Medium"); }
@font-face { font-family: "Shark Sans"; font-weight: 600 700; font-display: swap; src: local("AlibabaPuHuiTi_3_75_SemiBold"), local("Alibaba PuHuiTi 3 75 SemiBold"); }
@font-face { font-family: "Shark Mono"; font-weight: 100 800; font-display: swap; src: url("../fonts/jetbrainsmono.woff2") format("woff2"); }
"""
    (APP / "src/fonts.css").write_text(header + "\n".join(faces) + "\n", encoding="utf-8")
