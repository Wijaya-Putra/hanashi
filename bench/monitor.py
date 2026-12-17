"""Sample system RAM and GPU VRAM every N seconds into results/monitor.csv. Stop with Ctrl+C."""
import csv, subprocess, sys, time, psutil
interval = float(sys.argv[1]) if len(sys.argv) > 1 else 5
with open("results/monitor.csv", "w", newline="") as f:
    w = csv.writer(f); w.writerow(["t_s", "ram_used_gb", "vram_used_mb"])
    t0 = time.time()
    try:
        while True:
            vram = subprocess.run(["nvidia-smi", "--query-gpu=memory.used", "--format=csv,noheader,nounits"],
                                  capture_output=True, text=True).stdout.strip()
            w.writerow([round(time.time() - t0), round(psutil.virtual_memory().used / 2**30, 2), vram]); f.flush()
            time.sleep(interval)
    except KeyboardInterrupt:
        pass
