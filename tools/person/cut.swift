// 把人从黑底图里抠出来：用系统自带的前景识别。用法：cut <原图> <输出.png>
import AppKit
import CoreImage
import Vision
let a = CommandLine.arguments
guard a.count == 3, let img = CIImage(contentsOf: URL(fileURLWithPath: a[1])) else { exit(2) }
let h = VNImageRequestHandler(ciImage: img), q = VNGenerateForegroundInstanceMaskRequest()
try h.perform([q])
guard let r = q.results?.first else { print("没认出人"); exit(1) }
let buf = try r.generateMaskedImage(ofInstances: r.allInstances, from: h, croppedToInstancesExtent: false)
let out = CIImage(cvPixelBuffer: buf), c = CIContext()
try c.writePNGRepresentation(of: out, to: URL(fileURLWithPath: a[2]), format: .RGBA8, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!)
print(out.extent)
