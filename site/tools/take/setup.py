"""在 App 的临时副本里换演示数据：时刻、分工、电脑画面和短片里的 Mac 对上。界面代码一行不动。"""
from pathlib import Path
root = Path(__file__).resolve().parents[3]
base = root/'dist/take/tmp/ios/Shoal'

def edit(file, a, b):
    p = base/(file+'.swift')
    s = p.read_text()
    assert a in s, (file, a)
    p.write_text(s.replace(a, b))

# 消息旁边的钟点跟着状态栏走
edit('Core/Words', 'let time = date.formatted(date: .omitted, time: .shortened)',
     'let time = Language.shared.code == "en" ? "9:41 AM" : "上午 9:41"')
# 电脑画面：短片里那台 Mac 同一时刻的真画面
edit('Core/Demo', '    func start(_ m:', '''    func desk() -> CGImage {
        let file = UserDefaults.standard.string(forKey: "frames")! + "/desk-" + (en ? "en" : "zh") + ".png"
        return UIImage(contentsOfFile: file)!.cgImage!
    }
    func start(_ m:''')
edit('Core/Demo', 'm.picture.demo(DemoDesk.draw(en))', 'm.picture.demo(desk())')
edit('Core/Demo', 'm.picture.demo(DemoDesk.draw(self.en))', 'm.picture.demo(self.desk())')
edit('Core/Demo', 'w: 1440, h: 900), Display', 'w: 1120, h: 720), Display')
edit('Core/Demo', 's.screen = CGSize(width: 1440, height: 900)', 's.screen = CGSize(width: 1120, height: 720)')
# 看电脑那一页：平常的样子，不开任何面板
edit('Look/Chat', '      if [.nochats, .sidebar, .progress].contains(shot) { page = -1 }', '''      if [.nochats, .sidebar, .progress].contains(shot) { page = -1 }
      if UserDefaults.standard.bool(forKey: "desk") { page = 1 }''')
# 派出去的四件，和 Mac 上那四件同名、同模型
edit('Look/Sample', '[1, 2, 0, 3, 1]', '[1, 2, 0, 3]')
edit('Look/Sample', 'let end = i == 1 || i == 2', 'let end = i == 2')
edit('Look/Sample', '"Opus 5.5"', '"Opus 5.6"')
edit('Look/Sample', '["写七天天气卡片", "查接口一次最多给几天", "把「明日」改成「明天」", "挑一挑七天卡片的设计", "检查预报数据"].map(T)',
     'en ? ["Build the seven-day weather card", "Check how many days the API returns", "Change “Next day” to “Tomorrow”", "Pick a layout for the card"] : ["写七天天气卡片", "查接口一次最多给几天", "把「明日」改成「明天」", "挑一挑卡片的排布"]')
edit('Look/Sample', '["修改 src/WeekCard.tsx", "能拿到七天的逐日预报。", "已换成「明天」。", "正在输出", "检查温度单位"].map(T)',
     'en ? ["Editing src/home/WeekCard.tsx", "Reading open-meteo.com/en/docs", "3 labels changed.", "Reading src/home/week.css"] : ["修改 src/home/WeekCard.tsx", "查询 open-meteo.com/en/docs", "3 处都改好了。", "读取 src/home/week.css"]')
edit('Look/Sample', 'let prompt = T("把首页改成能看七天的天气卡片")',
     'let prompt = en ? "PROMPT_EN" : "把首页改成能看七天的天气卡片"')
import json
tape = json.loads((root/'site/src/live/en.json').read_text())
edit('Look/Sample', 'PROMPT_EN', next(p['item']['text'] for _, p in tape['pre'] if p['t'] == 'item' and p['item']['t'] == 'me'))
edit('Look/Sample', 'date().timeIntervalSince1970 * 1000 - 58000'.replace('date','Date'), 'Date().timeIntervalSince1970 * 1000 - 21000')
edit('Look/Sample', 'start + 17000 + Double(i) * 3000', 'start + 6000 + Double(i) * 400')
edit('Look/Sample', 'to: end ? start + 31000 : nil', 'to: end ? start + 15000 : nil')
edit('Look/Sample', 'let now = start + 58000', 'let now = start + 21000')
edit('Look/Sample', 'ms: index == nil ? 58000 : nil', 'ms: index == nil ? 21000 : nil')
