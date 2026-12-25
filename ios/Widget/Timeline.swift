import SwiftUI
import WidgetKit
#if DEBUG
import Darwin
#endif

extension Moment: TimelineEntry {}

struct Source: TimelineProvider {
    private var state: Moment.State {
        guard let file = Common.file else { return .apart }
        return Glance.load(file).map { .known($0) } ?? .empty
    }
    func placeholder(in context: Context) -> Moment { Moment(date: .now, state: .empty) }
    // 挑小组件的那一页也只给真的，没有就说没有
    func getSnapshot(in context: Context, completion: @escaping (Moment) -> Void) { completion(Moment(date: .now, state: state)) }
    func getTimeline(in context: Context, completion: @escaping (Timeline<Moment>) -> Void) {
        let now = Date(), state = state
        guard case let .known(g) = state else { return completion(Timeline(entries: [Moment(date: now, state: state)], policy: .never)) }
        let list = Moment.plan(g, from: now)
        #if DEBUG
        Common.log("timeline \(context.family) \(list.count) peak \(peak())")
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { Common.log("drawn \(context.family) peak \(peak())") }
        #endif
        completion(Timeline(entries: list, policy: .after(now.addingTimeInterval(86_400))))
    }
    #if DEBUG
    /** 到现在为止最多占了多少兆。 */
    private func peak() -> String {
        var info = task_vm_info_data_t(), n = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<integer_t>.size)
        let ok = withUnsafeMutablePointer(to: &info) { $0.withMemoryRebound(to: integer_t.self, capacity: Int(n)) { task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &n) } }
        return ok == KERN_SUCCESS ? String(format: "%.1f", Double(max(info.ledger_phys_footprint_peak, Int64(info.phys_footprint))) / 1_048_576) : "?"
    }
    #endif
}
