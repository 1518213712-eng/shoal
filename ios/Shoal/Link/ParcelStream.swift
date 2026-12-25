import Foundation
import CryptoKit

enum CarryError: Error { case size, mismatch, missing, changed }

@MainActor final class ParcelStream {
    nonisolated static let limit = 1024 * 1024 * 1024, block = 180 * 1024
    let link: DeskLink
    let id = UUID().uuidString
    var progress: (Int,Int) -> Void = { _,_ in }
    var waiting: () -> Void = {}
    var valid: () -> Bool = { true }
    private let owner: UUID
    init(_ link: DeskLink) { self.link = link; owner = link.owner }

    private func check() throws {
        try Task.checkCancellation()
        if !valid() || link.owner != owner { throw CancellationError() }
    }
    private func recover() async throws -> Int {
        waiting()
        while true {
            try check()
            try await Task.sleep(for:.milliseconds(300))
            if link.can.isEmpty { continue }
            guard link.can.contains(.files) else { throw DeskError.unsupported }
            do { return try await link.call(Methods.offset,.init(id:id)).at }
            catch DeskError.disconnected { continue }
        }
    }
    private func drop() {
        if link.owner == owner { link.discardUpload(id) }
    }
    func send(_ url: URL) async throws -> String {
        let file = try FileHandle(forReadingFrom:url)
        defer { try? file.close() }
        let length = try file.seekToEnd()
        guard length <= Self.limit else { throw CarryError.size }
        let size = Int(length)
        var start = 0, retries = 0
        guard link.can.contains(.files) else { throw DeskError.unsupported }
        progress(0,size)
        do {
            while true {
                try check()
                do {
                    return try await push(file,url.lastPathComponent,size,start)
                } catch let fault as DeskError {
                    if fault != .disconnected {
                        guard retries < 2, fault == .timeout || fault.isRemote else { throw fault }
                        retries += 1
                    }
                    start = try await recover()
                    guard (0...size).contains(start) else { throw CarryError.changed }
                }
            }
        } catch {
            drop()
            throw error
        }
    }

    private func push(_ file: FileHandle,_ name: String,_ size: Int,_ start: Int) async throws -> String {
        try file.seek(toOffset:0)
        var hash = SHA256(), offset = 0
        // 重连时电脑可能已经丢了半份。按它实际保留的前缀重算摘要。
        while offset < start {
            try check()
            let bytes = try read(file,min(Self.block,start-offset))
            hash.update(data:bytes)
            offset += bytes.count
            await Task.yield()
        }
        progress(start,size)
        repeat {
            try check()
            let batch = AsyncStream<(Int,Result<Methods.Saved,Error>)>.makeStream()
            var ends = [Int]()
            // 先按字节序送出，按编号收齐这一组。不能把最后一块的回应当作前面都已确认。
            repeat {
                let from = offset
                let bytes = try read(file,min(Self.block,size-from))
                hash.update(data:bytes)
                offset += bytes.count
                let end = offset
                ends.append(end)
                link.request(Methods.put,.init(id:id,name:name,size:size,from:from,data:bytes.base64EncodedString(),last:end == size ? true:nil)) {
                    batch.continuation.yield((end,$0))
                }
            } while offset < size && ends.count < 4 && link.can.contains(.files)
            var replies = [Int:Result<Methods.Saved,Error>]()
            for await (end,reply) in batch.stream {
                replies[end] = reply
                if replies.count == ends.count { break }
            }
            batch.continuation.finish()
            try check()
            for end in ends {
                guard let reply = replies[end] else { throw DeskError.disconnected }
                let result = try reply.get()
                if end == size {
                    guard try file.seekToEnd() == size else { throw CarryError.changed }
                    guard let path = result.path, !path.isEmpty, let sum = result.sum else { throw CarryError.missing }
                    guard sum.lowercased() == hash.finalize().hex else { throw CarryError.mismatch }
                    progress(end,size)
                    return path
                }
                guard result.path == nil else { throw DeskError.invalid }
                progress(end,size)
            }
        } while offset < size
        throw DeskError.invalid
    }
    private func read(_ file: FileHandle,_ count: Int) throws -> Data {
        if count == 0 { return Data() }
        guard let bytes = try file.read(upToCount:count), bytes.count == count else { throw CarryError.changed }
        return bytes
    }
    /** 取一个文件。断了接着取：ref 只在一条连接里有效，接上以后重新要一个，从写到的地方继续。 */
    func receive(to url: URL, _ take: () async throws -> Parcel) async throws -> Parcel {
        var parcel = try await take()
        guard (0...Self.limit).contains(parcel.size) else { throw CarryError.size }
        try Data().write(to:url,options:[.withoutOverwriting,.completeFileProtectionUnlessOpen])
        var verified = false
        defer { if !verified { try? FileManager.default.removeItem(at:url) } }
        let file = try FileHandle(forWritingTo:url)
        defer { try? file.close() }
        var hash = SHA256(), offset = 0, retries = 0
        progress(0,parcel.size)
        while true {
            try check()
            let part: Methods.Chunk
            do { part = try await link.call(Methods.get,.init(ref:parcel.ref,from:offset)) }
            catch let fault as DeskError {
                if fault != .disconnected {
                    guard retries < 2, fault == .timeout || fault == .busy || fault.isRemote else { throw fault }
                    retries += 1
                }
                let next = try await again(take)
                guard next.size == parcel.size, next.name == parcel.name else { throw CarryError.changed }
                parcel = next
                continue
            }
            try check()
            guard let bytes = Data(base64Encoded:part.data), bytes.count + offset <= parcel.size,
                  (part.last == true) == (bytes.count + offset == parcel.size),
                  !bytes.isEmpty || part.last == true else { throw CarryError.mismatch }
            hash.update(data:bytes)
            try file.write(contentsOf:bytes)
            offset += bytes.count
            retries = 0
            if part.last == true {
                guard let sum = part.sum else { throw CarryError.missing }
                guard hash.finalize().hex == sum.lowercased(), try file.seekToEnd() == parcel.size else { throw CarryError.mismatch }
                verified = true
            }
            progress(offset,parcel.size)
            if verified { return parcel }
        }
    }
    private func again(_ take: () async throws -> Parcel) async throws -> Parcel {
        waiting()
        while true {
            try check()
            try await Task.sleep(for:.milliseconds(300))
            if link.can.isEmpty { continue }
            do { return try await take() } catch DeskError.disconnected { continue }
        }
    }
}
private extension DeskError {
    var isRemote: Bool { if case .remote = self { return true }; return false }
}
