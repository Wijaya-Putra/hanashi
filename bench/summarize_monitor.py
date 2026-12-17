import csv
rows = list(csv.DictReader(open("results/monitor.csv")))
ram = [float(r["ram_used_gb"]) for r in rows]; vram = [float(r["vram_used_mb"]) for r in rows]
print(f"samples={len(rows)} duration={rows[-1]['t_s']}s")
print(f"RAM  start={ram[0]} peak={max(ram)} end={ram[-1]} GB   (limit 9.0)")
print(f"VRAM start={vram[0]} peak={max(vram)} end={vram[-1]} MB   (limit 7168)")
print(f"RAM growth over run: {ram[-1]-ram[0]:+.2f} GB")
