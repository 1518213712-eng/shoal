// 小组件也编进这一份，所以不依赖连接和界面。
import Foundation

/** 各家的图标、颜色和鱼种，和桌面端一样。 */
struct Face {
    let key: String, color: UInt32, day: UInt32, kind: SharkKind
    /** 纯黑透明底的图标，夜里要反色才看得见。 */
    var invert: Bool { key == "openai" || key == "xai" }

    private static let all: [String: Face] = {
        let list: [(String, UInt32, UInt32, SharkKind)] = [
            ("claude", 0xe07a55, 0xe07a55, .hammer), ("openai", 0x12ab86, 0x0f8f70, .mako), ("antigravity", 0x4186f5, 0x4186f5, .thresher), ("gemini", 0x4186f5, 0x4186f5, .thresher),
            ("opencode", 0xb5ab94, 0x857a63, .tiger), ("xai", 0xdfe2ea, 0x4c505c, .classic), ("kimi", 0x27b2ff, 0x128fd6, .zebra), ("qwen", 0x7466ff, 0x7466ff, .whale), ("minimax", 0xf0416f, 0xf0416f, .nurse),
            ("workbuddy", 0x6be0b0, 0x1aa67a, .hammer), ("zcode", 0xc3c9d6, 0x5f6675, .zebra), ("zhipu", 0x3f6bff, 0x3f6bff, .classic), ("doubao", 0x36c5d8, 0x1590a2, .nurse), ("deepseek", 0x5a78ff, 0x5a78ff, .whale),
            ("openrouter", 0x9aa4ff, 0x5964d8, .thresher), ("siliconflow", 0xa66bff, 0x8a4ae8, .mako), ("api", 0x8fa3b8, 0x5d7186, .zebra),
        ]
        return Dictionary(uniqueKeysWithValues: list.map { ($0.0, Face(key: $0.0, color: $0.1, day: $0.2, kind: $0.3)) })
    }()
    private static let alias = ["anthropic": "claude", "codex": "openai", "stitch": "gemini", "grok": "xai", "moonshot": "kimi", "千问": "qwen", "智谱": "zhipu", "豆包": "doubao", "硅基流动": "siliconflow"]

    static func of(_ face: String) -> Face {
        let raw = face.trimmingCharacters(in: .whitespaces).lowercased()
        return all[alias[raw] ?? raw] ?? all["api"]!
    }
    /** 请求里只有名字：认得出是哪家才配图标，免得配错。 */
    static func known(_ name: String) -> Face? {
        let f = of(String(name.prefix { !" ·（(".contains($0) }))
        return f.key == "api" ? nil : f
    }
}
