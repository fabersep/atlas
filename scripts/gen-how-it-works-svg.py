"""Generates docs/assets/how-it-works.svg (the README animation).

Usage: python3 scripts/gen-how-it-works-svg.py [output.svg]
Timing (T, t0, dt, cs), rows and colors are set below; the SVG is pure CSS, no scripts.
"""
import pathlib, sys
T = 16.0
css, body = [], []
def kf(name, start, end=None, extra_from="", extra_to=""):
    s = start / T * 100
    a = (start + 0.35) / T * 100
    css.append(f"@keyframes {name}{{0%,{s:.2f}%{{opacity:0{extra_from}}}{a:.2f}%,{(end if end else 14.0)/T*100:.2f}%{{opacity:1{extra_to}}}{((end if end else 14.0)+0.5)/T*100:.2f}%,100%{{opacity:0{extra_from}}}}}")
n = [0]
def vis(start, end=None):
    n[0] += 1
    nm = f"k{n[0]}"
    kf(nm, start, end)
    return f'style="animation:{nm} {T}s linear infinite;opacity:0"'

def text(x, y, s, cls, start, end=None):
    body.append(f'<text x="{x}" y="{y}" class="{cls}" {vis(start, end)}>{s}</text>')

W, H = 920, 486
# panels
for px, title, sub, accent in [(30, "Without Atlas", "Grep + Read, step by step", "bad"), (480, "With Atlas", "Ask the map", "good")]:
    body.append(f'<rect x="{px}" y="96" width="410" height="322" rx="14" class="panel"/>')
    body.append(f'<text x="{px+22}" y="130" class="ptitle {accent}">{title}</text>')
    body.append(f'<text x="{px+22}" y="150" class="muted sm">{sub}</text>')

body.append(f'<text x="{W/2}" y="40" class="q" text-anchor="middle">“When a user changes their password, where do their other sessions get logged out?”</text>')
body.append(f'<text x="{W/2}" y="62" class="muted sm" text-anchor="middle">One question, asked to the same AI assistant</text>')

# left steps
steps = [
 ("grep", "“password”"), ("read", "auth.controller.ts"), ("read", "auth.service.ts"),
 ("grep", "“session”"), ("read", "session.service.ts"), ("read", "user.repository.ts"),
 ("grep", "“logout”"), ("read", "session.repository.ts"),
]
t0, dt = 1.0, 0.9
for i, (kind, arg) in enumerate(steps):
    y = 180 + i * 22
    st = t0 + i * dt
    body.append(f'<g {vis(st)}><text x="52" y="{y}" class="code"><tspan class="kind">{kind}</tspan> {arg}</text></g>')
# counter left
for i in range(len(steps)):
    st = t0 + i * dt
    en = (t0 + (i + 1) * dt) if i < len(steps) - 1 else (t0 + len(steps) * dt + 0.2)
    n[0] += 1; nm = f"k{n[0]}"
    s = st/T*100; a=(st+0.1)/T*100
    e = en/T*100
    css.append(f"@keyframes {nm}{{0%,{s:.2f}%{{opacity:0}}{a:.2f}%,{e-0.01:.2f}%{{opacity:1}}{e:.2f}%{{opacity:0}}{93:.2f}%,100%{{opacity:0}}}}")
    label = f"{i+1} step" + ("s" if i else "")
    body.append(f'<text x="52" y="402" class="count bad" style="animation:{nm} {T}s linear infinite;opacity:0">{label} so far…</text>')
end_l = t0 + len(steps) * dt  # ~8.2
text(236, 402, "8 steps, still incomplete", "count bad", end_l + 0.2)
# left bar
n[0]+=1; nm=f"k{n[0]}"
css.append(f"@keyframes {nm}{{0%,{t0/T*100:.2f}%{{transform:scaleX(0)}}{end_l/T*100:.2f}%,90%{{transform:scaleX(1)}}96%,100%{{transform:scaleX(0)}}}}")
body.append(f'<rect x="52" y="366" width="366" height="8" rx="4" class="track"/>')
body.append(f'<rect x="52" y="366" width="366" height="8" rx="4" class="fill bad" style="animation:{nm} {T}s linear infinite;transform-origin:52px 370px"/>')
body.append(f'<text x="52" y="358" class="muted xs">tokens used</text>')

# right
rx = 502
text(rx, 182, '<tspan class="kind">flow</tspan> AuthController.changePassword', "code", 1.0)
chain = [
 ("AuthController.changePassword", "auth.controller.ts:121", 0, ""),
 ("AuthService.changePassword", "auth.service.ts:169", 1, "calls"),
 ("emits event:AuthChangePassword", "", 2, ""),
 ("SessionService.onAuthChangePassword", "session.service.ts:91", 3, "handles"),
 ("SessionRepository.invalidateAll", "session.repository.ts:104", 4, "calls"),
]
cs = 1.9
for i, (a, loc, lvl, rel) in enumerate(chain):
    y = 216 + i * 27
    x = rx + lvl * 14
    st = cs + i * 0.5
    arrow = "↳ " if i else ""
    last = " class=\"hit\"" if i == 4 else ""
    g = f'<g {vis(st)}><text x="{x}" y="{y}" class="code{" hit" if i==4 else ""}">{arrow}{a}</text>'
    if loc:
        g += f'<text x="{x+ (14 if i else 0)}" y="{y+13}" class="muted xs mono">{loc}</text>'
    g += '</g>'
    body.append(g)
text(rx, 402, "1 step, complete chain", "count good", cs + 2.6)
n[0]+=1; nm=f"k{n[0]}"
css.append(f"@keyframes {nm}{{0%,{1.0/T*100:.2f}%{{transform:scaleX(0)}}{(cs+2.4)/T*100:.2f}%,90%{{transform:scaleX(.12)}}96%,100%{{transform:scaleX(0)}}}}")
body.append(f'<rect x="502" y="366" width="366" height="8" rx="4" class="track"/>')
body.append(f'<rect x="502" y="366" width="366" height="8" rx="4" class="fill good" style="animation:{nm} {T}s linear infinite;transform-origin:502px 370px"/>')
body.append(f'<text x="502" y="358" class="muted xs">tokens used</text>')

# footer
text(W/2, 450, "Same question. One step instead of many.", "foot", 9.6)
body[-1] = body[-1].replace('class="foot"', 'class="foot" text-anchor="middle"')
text(W/2, 472, "Atlas keeps a map of your project on your computer: who calls whom, which events connect what.", "muted sm", 10.6)
body[-1] = body[-1].replace('class="muted sm"', 'class="muted sm" text-anchor="middle"')

style = """
:root{--bg:#ffffff;--panel:#f6f8fa;--line:#d0d7de;--fg:#1f2328;--muted:#656d76;--bad:#cf222e;--good:#1a7f37;--track:#e6e9ed;--kind:#8250df}
@media (prefers-color-scheme:dark){:root{--bg:#0d1117;--panel:#161b22;--line:#30363d;--fg:#e6edf3;--muted:#8b949e;--bad:#ff7b72;--good:#56d364;--track:#262c36;--kind:#d2a8ff}}
text{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;fill:var(--fg)}
.bg{fill:var(--bg)}.panel{fill:var(--panel);stroke:var(--line)}
.q{font-size:18px;font-weight:600}.ptitle{font-size:17px;font-weight:700}
.muted{fill:var(--muted)}.sm{font-size:13px}.xs{font-size:11px}
.code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.kind{fill:var(--kind);font-weight:700}
.hit{font-weight:700}
.count{font-size:14px;font-weight:600}
.bad{fill:var(--bad)}.good{fill:var(--good)}
.track{fill:var(--track)}
.fill.bad{fill:var(--bad)}.fill.good{fill:var(--good)}
.foot{font-size:20px;font-weight:700}
@media (prefers-reduced-motion:reduce){*{animation:none!important;opacity:1!important}}
"""
svg = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" role="img" aria-label="Animation: without Atlas an assistant needs about ten search and read steps to answer a code question; with Atlas one call returns the whole call chain.">\n<style>{style}{"".join(css)}</style>\n<rect class="bg" width="{W}" height="{H}" rx="16"/>\n' + "\n".join(body) + "\n</svg>\n"
out = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else pathlib.Path(__file__).resolve().parent.parent / "docs/assets/how-it-works.svg"
out.write_text(svg)
