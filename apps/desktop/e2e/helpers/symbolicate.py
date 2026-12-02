# PROBE: names the Electron Framework frames of `sample` reports with the
# breakpad symbols of the same Electron. usage: symbolicate.py <symfile> <txt>...
import bisect, re, sys, glob
sym = sys.argv[1]
addrs, names = [], []
with open(sym, errors="replace") as fh:
    for line in fh:
        if line.startswith("FUNC "):
            parts = line.rstrip("\n").split(" ")
            i = 2 if parts[1] == "m" else 1
            addrs.append(int(parts[i], 16)); names.append(" ".join(parts[i + 3:]))
        elif line.startswith("PUBLIC "):
            parts = line.rstrip("\n").split(" ")
            i = 2 if parts[1] == "m" else 1
            addrs.append(int(parts[i], 16)); names.append(" ".join(parts[i + 2:]))
order = sorted(range(len(addrs)), key=addrs.__getitem__)
addrs = [addrs[i] for i in order]; names = [names[i] for i in order]
print("symbols", len(addrs))
pat = None and re.compile(r"(\S.*?)  \(in Electron Framework\)  load address 0x([0-9a-f]+) \+ 0x([0-9a-f]+)")
pat2 = None and re.compile(r"(\S+)  \(in Electron Framework\) \+ [\d,]+  \[0x([0-9a-f]+)")
base_pat = None and re.compile(r"^\s*0x([0-9a-f]+) -\s+0x[0-9a-f]+ \+?com\.github\.Electron\.framework", re.M)
def name(off):
    i = bisect.bisect_right(addrs, off) - 1
    return names[i][:160] if i >= 0 else "?"
LINE = re.compile(r"^([\s+!:|]*\d+\s+)(.*?)  \(in Electron Framework\).*?\[0x([0-9a-f]+)[^\]]*\].*$", re.M)
for f in sys.argv[2:]:
    text = open(f, errors="replace").read()
    m = base_pat.search(text)
    if not m:
        print("no base", f)
        continue
    base = int(m.group(1), 16)
    text = LINE.sub(lambda m: f"{m.group(1)}{name(int(m.group(3), 16) - base)}  (EF)", text)
    open(f.replace(".txt", ".sym.txt"), "w").write(text)
