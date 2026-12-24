import Foundation

struct Span: Equatable, Encodable, Sendable {
  var s: String
  var b, i, d, c: Bool?
  var u: String?
  var h: Bool?
  var f: String?
}

enum Block: Equatable, Encodable, Sendable {
  case p([Span])
  case h(Int, [Span])
  case li(Int, Int?, Bool?, [Span])
  case code(String?, String)
  case table([[Span]], [[[Span]]])
  case quote([Block])
  case hr

  private enum Key: CodingKey { case t, x, n, deep, tick, lang, s, head, rows }
  func encode(to encoder: Encoder) throws {
    var o = encoder.container(keyedBy: Key.self)
    let type: String
    switch self {
    case .p(let x):
      type = "p"
      try o.encode(x, forKey: .x)
    case .h(let n, let x):
      type = "h"
      try o.encode(n, forKey: .n)
      try o.encode(x, forKey: .x)
    case .li(let deep, let n, let tick, let x):
      type = "li"
      try o.encode(deep, forKey: .deep)
      try o.encodeIfPresent(n, forKey: .n)
      try o.encodeIfPresent(tick, forKey: .tick)
      try o.encode(x, forKey: .x)
    case .code(let lang, let s):
      type = "code"
      try o.encodeIfPresent(lang, forKey: .lang)
      try o.encode(s, forKey: .s)
    case .table(let head, let rows):
      type = "table"
      try o.encode(head, forKey: .head)
      try o.encode(rows, forKey: .rows)
    case .quote(let x):
      type = "quote"
      try o.encode(x, forKey: .x)
    case .hr: type = "hr"
    }
    try o.encode(type, forKey: .t)
  }
}

func latin(_ text: String) -> Bool {
  !text.unicodeScalars.contains {
    switch $0.value {
    case 0x2e80...0x9fff, 0xac00...0xd7af, 0xff00...0xffef: true
    default: false
    }
  }
}

// ICU 的 \w 包含汉字，原规则里的 \w 和 \d 只认 ASCII。
private struct Pattern {
  let re: NSRegularExpression
  init(_ pattern: String) { re = try! NSRegularExpression(pattern: pattern) }
  func first(_ text: String) -> [String]? {
    let s = text as NSString
    guard let m = re.firstMatch(in: text, range: NSRange(location: 0, length: s.length)) else {
      return nil
    }
    return groups(m, s)
  }
  func groups(_ m: NSTextCheckingResult, _ s: NSString) -> [String] {
    (0..<m.numberOfRanges).map {
      let r = m.range(at: $0)
      return r.location == NSNotFound ? "" : s.substring(with: r)
    }
  }
  func replace(_ text: String, _ template: String = "") -> String {
    re.stringByReplacingMatches(
      in: text, range: NSRange(location: 0, length: text.utf16.count), withTemplate: template)
  }
  func map(_ text: String, _ body: ([String]) -> String) -> String {
    let s = text as NSString
    var start = 0
    var out = ""
    for m in re.matches(in: text, range: NSRange(location: 0, length: s.length)) {
      out += s.substring(with: NSRange(location: start, length: m.range.location - start))
      out += body(groups(m, s))
      start = NSMaxRange(m.range)
    }
    return start == 0 ? text : out + s.substring(from: start)
  }
}

private enum Syntax {
  static let controls = [
    #"(?:\x1b\]|\x9d)[\s\S]*?(?:\x07|\x1b\\|\x9c|\z)"#,
    #"\x1b(?:P|X|\^|_)[\s\S]*?(?:\x1b\\|\z)"#,
    #"(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]"#, #"\x1b[@-_]"#,
    #"\[(?:\??[0-9]{1,4}(?:;[0-9]{0,4})*)[ABCDEFGHJKSTfhilmnsu]|\[(?:m|\?[0-9;]*[A-Za-z])"#,
    #"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]"#,
  ].map(Pattern.init)
  static let breaks = Pattern(#"\r\n?|[\u2028\u2029]"#)
  static let scheme = Pattern(#"(?i)^(?!file:///)[a-z][a-z0-9+.-]*:|^//|^#"#)
  static let file = Pattern(#"(?i)^file://"#)
  static let line = Pattern(#"(?:#L[0-9]+.*|:[0-9]+(?::[0-9]+)?)$"#)
  static let bare = Pattern(
    #"(?im)(^|[\s（「，。、；："'“(])((?:file:///|~/|/(?!/)|\.\.?/)(?:(?! +(?:~?/|\.\.?/))[^\n\r\x01，。：；、）】」"“”<>`|]){1,1500}?\.[a-z0-9]{1,12}(?:#L[0-9]+|:[0-9]+(?::[0-9]+)?)?)(?=$|[\s，。；、）】」),;!"”<>])"#
  )
  static let code = Pattern(#"(`+)(.+?)\1(?!`)"#)
  static let path = Pattern(#"^(?:[./~]|[A-Za-z0-9_\u4e00-\u9fff-]+[./])[^\n|;*?=]*$"#)
  static let command = Pattern(#"^[A-Za-z0-9_]+\s+-"#)
  static let links = [
    #"!?\[([^\]]*)\]\(<([^>\n]+)>\)"#,
    #"!?\[([^\]]*)\]\(((?:[^()\s]|\([^()\s]*\))+)(?:\s+".*?")?\)"#,
    #"!?\[([^\]]*)\]\(([^()\n]{1,1500}\.[A-Za-z0-9_]{1,10}(?:#L[0-9]+)?)\)"#,
  ].map(Pattern.init)
  static let angle = Pattern(#"(?i)<(https?://[^\s]+?)>"#)
  static let url = Pattern(#"(?i)(?<![a-z0-9_])https?://[^\s<>\x01，。；、）】」』！？“”‘’"']+"#)
  static let bold = Pattern(#"\*\*(?=\S)(.+?)(?<=\S)\*\*"#)
  static let under = Pattern(#"(^|[\s(（])__(?=\S)(.+?)(?<=\S)__"#)
  static let italic = Pattern(
    #"(^|[^*a-zA-Z0-9_])\*(?=[^\s*])([^*\n]+?)(?<=\S)\*(?![*a-zA-Z0-9_])"#)
  static let strike = Pattern(#"~~(.+?)~~"#)
  static let part = Pattern(#"\x01([0-9]+)\x01|([\x02-\x07])|([^\x01-\x07]+)"#)
  static let list = Pattern(#"^(\s*)([-*+•]|[0-9]{1,3}[.)])\s+(.*)$"#)
  static let box = Pattern(#"^\[([ xX])\]\s+(.*)$"#)
  static let fence = Pattern(#"^\s*(`{3,}|~{3,})\s*([a-zA-Z0-9_+#.-]*)"#)
  static let head = Pattern(#"^(#{1,6})\s+(.+?)\s*#*$"#)
  static let rule = Pattern(#"^\s*([-*_])(\s*\1){2,}\s*$"#)
  static let quote = Pattern(#"^\s*>\s?"#)
  static let table = Pattern(#"^\s*\|?\s*:?-{2,}"#)
  static let pipe = Pattern(#"(?<!\\)\|"#)
  static let edge = Pattern(#"^\||\|$"#)
  static let stop = Pattern(#"^\s*(`{3,}|~{3,}|>|#{1,6}\s)"#)
  static let tail = Pattern(#"\s+\z"#)
}

extension String {
  fileprivate var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
}

private func inline(_ src: String) -> [Span] {
  typealias R = Syntax
  var held = [[Span]]()
  func put(_ x: [Span]) -> String {
    held.append(x)
    return "\u{1}\(held.count - 1)\u{1}"
  }
  func scan(_ input: String) -> [Span] {
    var s = input
    if s.contains("*") {
      s = R.bold.replace(s, "\u{2}$1\u{3}")
    }
    if s.contains("__") { s = R.under.replace(s, "$1\u{2}$2\u{3}") }
    if s.contains("*") { s = R.italic.replace(s, "$1\u{4}$2\u{5}") }
    if s.contains("~~") { s = R.strike.replace(s, "\u{6}$1\u{7}") }
    var on = [0, 0, 0]
    var out = [Span]()
    func add(_ span: Span) {
      var v = span
      if on[0] != 0 { v.b = true }
      if on[1] != 0 { v.i = true }
      if on[2] != 0 { v.d = true }
      if let last = out.last, last.b == v.b, last.i == v.i, last.d == v.d,
        last.c == v.c, last.u == v.u, last.h == v.h, last.f == v.f
      {
        out[out.count - 1].s += v.s
      } else if !v.s.isEmpty {
        out.append(v)
      }
    }
    _ = R.part.map(s) { m in
      if let index = Int(m[1]) {
        held[index].forEach(add)
      } else if let flag = m[2].utf8.first {
        on[Int(flag / 2) - 1] += flag % 2 == 0 ? 1 : -1
      } else {
        add(Span(s: m[3]))
      }
      return ""
    }
    return out
  }
  func link(_ url: String, _ label: String, code: Bool = false) -> String {
    var x = code ? [Span(s: label, c: true)] : scan(label)
    if url.contains("\u{1}") { return put(x) }
    if url.lowercased().hasPrefix("http://") || url.lowercased().hasPrefix("https://") {
      guard let address = URL(string: url), var host = address.host, !host.isEmpty,
        (address.user ?? "").isEmpty, (address.password ?? "").isEmpty
      else { return put(x) }
      host = host.lowercased()
      let standard = address.scheme?.lowercased() == "https" ? 443 : 80
      if let port = address.port, port != standard {
        guard port <= 65535 else { return put(x) }
        host += ":\(port)"
      }
      let said = x.map(\.s).joined()
      for i in x.indices { x[i].u = url }
      if said != url && said != host { x.append(Span(s: host, u: url, h: true)) }
    } else if R.scheme.first(url) == nil {
      let path = R.line.replace(R.file.replace(url))
      for i in x.indices { x[i].f = path.removingPercentEncoding ?? path }
    }
    return put(x)
  }
  var s = src
  if s.contains("`") {
    s = R.code.map(s) { m in
      let c = m[2]
      return R.path.first(c) != nil && R.command.first(c) == nil
        ? link(c, c.trimmed, code: true) : put([Span(s: c.trimmed, c: true)])
    }
  }
  if s.contains("](") {
    for re in R.links { s = re.map(s) { link($0[2], $0[1].isEmpty ? $0[2] : $0[1]) } }
  }
  if s.contains("://") {
    s = R.angle.map(s) { link($0[1], $0[1]) }
    s = R.url.map(s) { m in
      var raw = m[0]
      var balance = 0
      for c in raw { if c == "(" { balance += 1 } else if c == ")" { balance -= 1 } }
      while let c = raw.last {
        if c == ")" && balance < 0 { balance += 1 } else if !".,;:!?".contains(c) { break }
        raw.removeLast()
      }
      return link(raw, raw) + m[0].dropFirst(raw.count)
    }
  }
  if s.contains("/") { s = R.bare.map(s) { $0[1] + link($0[2], $0[2]) } }
  return scan(s)
}

func prose(_ src: String, level: Int = 0) -> [Block] {
  typealias R = Syntax
  var clean = src
  for re in R.controls { clean = re.replace(clean) }
  clean = R.breaks.replace(clean, "\n")
  if level > 16 { return [.code(nil, clean)] }
  let lines = clean.components(separatedBy: "\n")
  var out = [Block]()
  var i = 0
  var cache = [String: [Span]]()
  func spans(_ s: String) -> [Span] {
    if let x = cache[s] { return x }
    let x = inline(s)
    cache[s] = x
    return x
  }
  func cells(_ line: String) -> [[Span]] {
    R.pipe.replace(R.edge.replace(line.trimmed), "\n").components(separatedBy: "\n").map {
      spans($0.trimmed.replacingOccurrences(of: "\\|", with: "|"))
    }
  }
  func list() {
    var stack = [(at: Int, ordered: Bool, n: Int)]()
    while i < lines.count {
      let l = lines[i]
      guard let m = R.list.first(l) else {
        if !stack.isEmpty, !l.trimmed.isEmpty, l.prefix(while: \.isWhitespace).count >= 2,
          case .li(let depth, let num, let tick, let x) = out.last
        {
          out[out.count - 1] = .li(depth, num, tick, x + [Span(s: "\n")] + spans(l.trimmed))
        } else if !(l.trimmed.isEmpty && i + 1 < lines.count && R.list.first(lines[i + 1]) != nil) {
          break
        }
        i += 1
        continue
      }
      let at = m[1].utf16.count
      let num = Int(m[2].dropLast())
      let ordered = num != nil
      let entry = (at, ordered, max(1, num ?? 1))
      while stack.count > 1 && at < stack.last!.at { stack.removeLast() }
      if stack.isEmpty || (at > stack.last!.at + 1 && stack.count < 20) {
        stack.append(entry)
      } else if stack.last!.ordered != ordered {
        stack[stack.count - 1] = entry
      }
      let depth = stack.count - 1
      let box = R.box.first(m[3])
      out.append(
        .li(depth, ordered ? stack[depth].n : nil, box.map { $0[1] != " " }, spans(box?[2] ?? m[3]))
      )
      if ordered { stack[depth].n += 1 }
      i += 1
    }
  }
  while i < lines.count {
    let l = lines[i]
    if l.trimmed.isEmpty {
      i += 1
      continue
    }
    if let fence = R.fence.first(l) {
      i += 1
      let start = i
      while i < lines.count && !lines[i].trimmed.hasPrefix(fence[1]) { i += 1 }
      out.append(
        .code(
          fence[2].isEmpty ? nil : fence[2],
          R.tail.replace(lines[start..<i].joined(separator: "\n"))))
      i += 1
    } else if let h = R.head.first(l) {
      out.append(.h(min(3, h[1].count), spans(h[2])))
      i += 1
    } else if R.rule.first(l) != nil {
      out.append(.hr)
      i += 1
    } else if R.quote.first(l) != nil {
      var q = [String]()
      while i < lines.count && R.quote.first(lines[i]) != nil {
        q.append(R.quote.replace(lines[i]))
        i += 1
      }
      out.append(.quote(prose(q.joined(separator: "\n"), level: level + 1)))
    } else if R.list.first(l) != nil {
      list()
    } else if l.contains("|") && i + 1 < lines.count && R.table.first(lines[i + 1]) != nil {
      let head = cells(l)
      var rows = [[[Span]]]()
      i += 2
      while i < lines.count && lines[i].contains("|") {
        let row = cells(lines[i])
        rows.append(head.indices.map { $0 < row.count ? row[$0] : [] })
        i += 1
      }
      out.append(.table(head, rows))
    } else {
      var x = [Span]()
      let start = i
      while i < lines.count, !lines[i].trimmed.isEmpty {
        if start != i {
          if R.stop.first(lines[i]) != nil || R.list.first(lines[i]) != nil { break }
          x.append(Span(s: "\n"))
        }
        x += spans(lines[i])
        i += 1
      }
      out.append(.p(x))
    }
  }
  return out
}
