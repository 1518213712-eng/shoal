// 绑定在窗口的单个外观根上。发送前调用 gather，换色时把修改主题的回调传给 flood。
import { atomsOf, look } from './source';
import { reduce, type mountWater } from './water';
export function touch(host: HTMLElement, water: ReturnType<typeof mountWater>) {
    const events = new AbortController(), signal = events.signal;
    let down = false;
    const spot = (e: PointerEvent) => {
        if (!down)
            return;
        const x = e.clientX, y = e.clientY;
        if (!reduce.matches)
            water.update({ lamp: { x, y, k: 1 } });
        if ((e.target as Element)?.closest?.("#pad,#surface,#status-layer")) return;
        for (const pane of host.querySelectorAll<HTMLElement>(document.body.dataset.cover ? '#pocket-layer.pane' : '#app .pane:not([hidden])')) {
            const r = pane.getBoundingClientRect();
            if (!r.width || r.right<0 || r.left>innerWidth) continue;
            let rim = pane.querySelector<HTMLElement>(':scope>.shine');
            if (!rim) {
                rim = document.createElement('i');
                rim.className = 'shine';
                pane.append(rim);
            }
            rim.style.backgroundImage = 'radial-gradient(circle ' + look.touch.reach + 'px at ' + (x - r.x) + 'px ' + (y - r.y) + 'px,var(--glint),transparent)';
            rim.style.opacity = '1';
        }
    };
    const off = () => {
        if (!down)
            return;
        down = false;
        water.update({ lamp: { ...water.scene.lamp, k: 0 } });
        for (const pane of host.querySelectorAll<HTMLElement>('.shine'))
            pane.style.opacity = '0';
    };
    window.addEventListener('pointerdown', e => { down = true; spot(e); }, { signal, capture: true });
    window.addEventListener('pointermove', spot, { signal });
    for (const type of ['pointerup', 'pointercancel', 'blur'])
        window.addEventListener(type, off, { signal });
    return () => events.abort();
}
export function flood(x: number, y: number, apply: () => void) {
    if (!document.startViewTransition) {
        apply();
        return;
    }
    const pass = document.startViewTransition(apply);
    const skip = () => pass.skipTransition();
    window.addEventListener('pointerdown', skip, true);
    document.addEventListener('cover',skip);
    pass.finished.finally(() => {
        window.removeEventListener('pointerdown',skip,true);
        document.removeEventListener('cover',skip);
    });
    pass.ready.then(() => {
        const r = Math.ceil(Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)));
        document.documentElement.animate(reduce.matches ? { opacity: [0, 1] } : { clipPath: [0, r].map(k => `circle(${k}px at ${x}px ${y}px)`) }, { duration: reduce.matches ? 160 : 700, easing: 'cubic-bezier(.45,.05,.25,1)', pseudoElement: '::view-transition-new(root)' });
    }).catch(() => { });
}
let cancel = () => { };
export function gather(field: HTMLTextAreaElement, bubble: HTMLElement, color: string, land: () => void, text = field.value) {
    cancel();
    if (reduce.matches) {
        bubble.animate({ opacity: [0, 1] }, 160);
        land();
        return;
    }
    const c = document.createElement('canvas'), g = c.getContext('2d')!, box = field.getBoundingClientRect(), style = getComputedStyle(field);
    c.width = box.width;
    c.height = box.height;
    g.font = style.fontSize + ' ' + style.fontFamily;
    g.textBaseline = 'middle';
    g.fillText(text, 16, box.height / 2, c.width - 32);
    const atoms = atomsOf(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height, box.x, box.y, 2);
    c.width = innerWidth;
    c.height = innerHeight;
    c.className = 'atoms';
    document.body.append(c);
    bubble.style.opacity = '0';
    const start = performance.now();
    let id = 0;
    const finish = () => { cancelAnimationFrame(id); c.remove(); bubble.style.opacity = ''; window.removeEventListener('pointerdown', finish, true); cancel = () => { }; };
    cancel = finish;
    window.addEventListener('pointerdown', finish, true);
    const draw = (now: number) => {
        const b = bubble.getBoundingClientRect();
        if (now - start > 870 || !bubble.isConnected) {
            finish();
            land();
            return;
        }
        g.clearRect(0, 0, c.width, c.height);
        g.fillStyle = color;
        for (const a of atoms) {
            const u = Math.min(1, Math.max(0, (now - start - a.wait) / 540)), k = u * u * (3 - 2 * u);
            const x = b.x + 12 + (a.x - box.x) / box.width * (b.width - 24), y = b.y + b.height * .5 + a.bow * 10;
            g.globalAlpha = 1 - k * k;
            g.fillRect(a.x + (x - a.x) * k + a.bow * 24 * Math.sin(k * Math.PI), a.y + (y - a.y) * k - 55 * Math.sin(k * Math.PI), 3, 2);
        }
        bubble.style.opacity = String(Math.max(0, (now - start - 500) / 300));
        id = requestAnimationFrame(draw);
    };
    id = requestAnimationFrame(draw);
}
