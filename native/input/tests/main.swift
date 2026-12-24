import Foundation
import CoreGraphics

func rect(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat) -> CGRect {
    CGRect(x:x, y:y, width:w, height:h)
}
let main = rect(0,0,1440,900)
let left = rect(-1920,-200,1920,1080)
let cases: [(CGRect,CGRect,CGRect,CGFloat)] = [
    (main, rect(20,70,503,701), rect(20,70,503,701), 2),
    (left, rect(-1711,-130,513,701), rect(209,70,513,701), 1),
    (main, rect(-200,100,400,600), rect(0,100,200,600), 2),
    (left, rect(-200,100,400,600), rect(1720,300,200,600), 1),
    (main, rect(1200,700,480,400), rect(1200,700,240,200), 1),
    (rect(1440,-900,1440,900),rect(1500,-950,400,100),rect(60,0,400,50),2)
]
var error: CGFloat = 0
for (display,window,expected,scale) in cases {
    let region = Region(display:display,window:window)!
    precondition(region.source == expected)
    let (w,h) = region.pixels(scale)
    precondition(CGFloat(w) == expected.width*scale && CGFloat(h) == expected.height*scale)
    let r = region.global
    for (x,y) in [(0.0,0.0),(0,1),(1,0),(1,1),(0.5,0.5)] {
        let p = position(x,y,in:r)
        let u = relative(p,in:r)!
        let wantX = display.minX + expected.minX + x * (expected.width - 1)
        let wantY = display.minY + expected.minY + y * (expected.height - 1)
        error = max(error, hypot(p.x-wantX,p.y-wantY))
        precondition(abs(u.x-x)*r.width <= 1.000001 && abs(u.y-y)*r.height <= 1.000001)
    }
    precondition(relative(CGPoint(x:r.maxX,y:r.midY),in:r) == nil)
}
precondition(error <= 1)
precondition(Region(display:main,window:left) == nil)
print("geometry: 30 points, max error \(error) pt")
