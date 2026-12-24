// 由 ios/tools/fish.mjs 生成。鱼身取自 ascii-sharks，MIT，版权 2026 drewdi。
enum SharkKind: String, CaseIterable {
    case classic, mako, hammer, thresher, tiger, zebra, nurse, whale
    static let nodes = 14
    var profile: Profile {
        switch self {
        case .classic: Profile(w: [0,0.01,0.04,0.045,0.13,0.09,0.3,0.106,0.5,0.07,0.7,0.034,0.84,0.019,1,0.008], pec: [0.15,0.43,0.55,0.26], dorsal: [0.33,0.47], tail: 0.12, head: nil)
        case .mako: Profile(w: [0,0.004,0.06,0.036,0.17,0.088,0.32,0.1,0.52,0.058,0.7,0.028,0.86,0.014,1,0.006], pec: [0.18,0.4,0.5,0.21], dorsal: [0.34,0.45], tail: 0.16, head: nil)
        case .hammer: Profile(w: [0,0.045,0.06,0.042,0.3,0.11,0.5,0.07,0.7,0.034,0.84,0.018,1,0.008], pec: [0.16,0.38,0.49,0.24], dorsal: [0.24,0.45], tail: 0.14, head: [0.21,0.085])
        case .thresher: Profile(w: [0,0.02,0.08,0.07,0.2,0.09,0.34,0.046,0.48,0.016,0.8,0.014,1,0.006], pec: [0.12,0.27,0.36,0.22], dorsal: [0.24,0.32], tail: 0, head: nil)
        case .tiger: Profile(w: [0,0.05,0.04,0.085,0.13,0.1,0.3,0.114,0.5,0.075,0.7,0.036,0.84,0.019,1,0.008], pec: [0.15,0.42,0.53,0.25], dorsal: [0.33,0.46], tail: 0.13, head: nil)
        case .zebra: Profile(w: [0,0.03,0.1,0.075,0.28,0.1,0.42,0.055,0.55,0.024,1,0.012], pec: [0.12,0.3,0.36,0.19], dorsal: [0.36,0.44], tail: 0, head: nil)
        case .nurse: Profile(w: [0,0.055,0.08,0.085,0.3,0.105,0.5,0.062,0.72,0.024,1,0.012], pec: [0.16,0.34,0.4,0.17], dorsal: [0.5,0.58], tail: 0.05, head: nil)
        case .whale: Profile(w: [0,0.075,0.06,0.115,0.22,0.128,0.5,0.096,0.74,0.05,0.88,0.024,1,0.012], pec: [0.17,0.36,0.52,0.3], dorsal: [0.47,0.57], tail: 0.2, head: nil)
        }
    }
}
