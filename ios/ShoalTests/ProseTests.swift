import XCTest

@testable import Shoal

final class ProseTests: XCTestCase {
  func testExamples() throws {
    let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "prose", withExtension: "json"))
    let cases = try XCTUnwrap(
      JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [[String: Any]])
    XCTAssertFalse(cases.isEmpty)
    for (index, sample) in cases.enumerated() {
      let text = try XCTUnwrap(sample["text"] as? String)
      let result =
        try JSONSerialization.jsonObject(with: JSONEncoder().encode(prose(text))) as? NSArray
      XCTAssertTrue(result == sample["blocks"] as? NSArray, "样例 \(index)")
      XCTAssertEqual(latin(text), sample["latin"] as? Bool, "样例 \(index)")
    }
    print("排版样例 \(cases.count)")
  }

  func testLongReply() {
    let text = String(String(repeating: Mobile.remote.zh.reply + "\n\n", count: 100).prefix(30000))
    XCTAssertEqual(text.count, 30000)
    let start = CACurrentMediaTime()
    let blocks = prose(text)
    let ms = (CACurrentMediaTime() - start) * 1000
    print("三万字 \(blocks.count) 块 \(ms) ms")
    XCTAssertFalse(blocks.isEmpty)
    XCTAssertLessThan(ms, 120)
  }

  func testOnlyKnownPaths() {
    let paths = ["src/Home.ts", "/tmp/src/Week.ts", "Home.ts"]
    XCTAssertEqual(paths.changedFile("Home.ts"), 2)
    XCTAssertEqual(paths.changedFile("/root/src/Home.ts"), 0)
    XCTAssertEqual(paths.changedFile("src/Week.ts"), 1)
    XCTAssertNil(paths.changedFile("ome.ts"))
    XCTAssertNil(paths.changedFile("unknown.ts"))
    XCTAssertNil(paths.changedFile(""))
  }

  @MainActor func testWidths() {
    for bold in [false, true] {
      for points in [17.0, 34.0] {
        func width(_ narrow: Bool) -> CGFloat {
          let font = replyFont(points, bold, reading: "serif", narrow: narrow)
          return ("“”’…" as NSString).size(withAttributes: [.font: font]).width
        }
        XCTAssertLessThan(width(true), width(false))
      }
    }
  }

  @MainActor func testJobStream() {
    let desk = DeskLink(clock: FakeClock())
    desk.send = { _ in true }
    desk.start([.desk], language: "zh")
    desk.watchJob("j")
    func push(_ item: JSON) {
      desk.receive(Data(encode(["t": "push", "p": item])))
    }
    push([
      "t": "item", "thread": "j",
      "item": ["id": "s", "at": 1, "t": "say", "live": true, "text": "**a"],
    ])
    push(["t": "add", "thread": "j", "id": "s", "from": 3, "text": "**"])
    XCTAssertTrue(desk.jobPage?.items.first?.text == "**a**")
    XCTAssertTrue(desk.recent.items.isEmpty)
    desk.watchJob(nil)
    XCTAssertNil(desk.jobPage)
  }

  @MainActor func testStories() throws {
    let original = Language.shared.code
    defer { Language.shared.code = original }
    for language in ["zh", "en"] {
      Language.shared.code = language
      let demo = Demo(.live, water: "abyss")
      let talks = try XCTUnwrap(demo.recent().desk?.talks)
      XCTAssertEqual(talks.count, 10)
      XCTAssertEqual(talks.prefix(3).map(\.state), [.work, .work, .work])
      XCTAssertEqual(talks.prefix(3).map { $0.jobs.count }, [5, 2, 3])
      XCTAssertEqual(talks[0].jobs[2].model, "Haiku 5.5")
      for talk in talks {
        let items = demo.recent(talk.id).items
        XCTAssertEqual(items.first?.t, .me)
        let reply = items.first { $0.t == .say }?.text
        XCTAssertEqual(reply == nil, talk.state == .cut)
        if talk.id == "t8" {
          XCTAssertTrue(
            reply == (language == "en" ? Mobile.remote.en.reply : Mobile.remote.zh.reply))
        }
        if language == "en" {
          XCTAssertTrue(latin(talk.title) && items.allSatisfy { latin($0.text ?? "") })
          XCTAssertTrue(talk.jobs.allSatisfy { latin($0.title) && latin($0.now ?? "") })
        }
      }
    }
  }
}
