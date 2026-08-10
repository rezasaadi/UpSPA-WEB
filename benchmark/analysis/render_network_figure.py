#!/usr/bin/env python3
"""Render authentication latency against configured RTT as SVG."""

from __future__ import annotations

import csv
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "benchmark/results/derived/network_sensitivity.csv"
OUTPUT = ROOT / "benchmark/results/figures/authentication_network_sensitivity.svg"


def main() -> None:
    rows = list(csv.DictReader(SOURCE.open(encoding="utf-8")))
    points = [(float(row["configured_rtt_ms"]), float(row["p50_ms"]), float(row["p95_ms"])) for row in rows]
    width, height = 800, 480
    left, right, top, bottom = 80, 35, 55, 75
    plot_w, plot_h = width - left - right, height - top - bottom
    x_max = max(point[0] for point in points)
    y_max = int(math.ceil(max(point[2] for point in points) / 100) * 100)
    x = lambda value: left + plot_w * value / x_max
    y = lambda value: top + plot_h * (1 - value / y_max)
    p50_path = " ".join(f"{'M' if i == 0 else 'L'} {x(px):.1f} {y(p50):.1f}" for i, (px, p50, _) in enumerate(points))
    p95_path = " ".join(f"{'M' if i == 0 else 'L'} {x(px):.1f} {y(p95):.1f}" for i, (px, _, p95) in enumerate(points))
    svg = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}">',
        '<style>text{font-family:Arial,sans-serif;fill:#222}.title{font-size:19px;font-weight:600}.axis{font-size:12px}.value{font-size:11px}.grid{stroke:#ddd;stroke-width:1}.frame{stroke:#333;fill:none}.p50{stroke:#3274a1;fill:#3274a1}.p95{stroke:#e1812c;fill:#e1812c}.line{fill:none;stroke-width:2.5}.point{stroke:white;stroke-width:1.5}</style>',
        '<rect width="100%" height="100%" fill="white"/>',
        f'<text class="title" x="{width/2}" y="27" text-anchor="middle">Authentication latency under controlled network emulation</text>',
    ]
    for tick in range(0, y_max + 1, 100):
        yy = y(tick)
        svg.append(f'<line class="grid" x1="{left}" y1="{yy:.1f}" x2="{left+plot_w}" y2="{yy:.1f}"/>')
        svg.append(f'<text class="axis" x="{left-10}" y="{yy+4:.1f}" text-anchor="end">{tick}</text>')
    for tick in [0, 10, 30, 60, 100, 150]:
        svg.append(f'<text class="axis" x="{x(tick):.1f}" y="{top+plot_h+25}" text-anchor="middle">{tick}</text>')
    svg.extend([
        f'<rect class="frame" x="{left}" y="{top}" width="{plot_w}" height="{plot_h}"/>',
        f'<text class="axis" x="{left+plot_w/2}" y="{height-18}" text-anchor="middle">Configured round-trip latency (ms)</text>',
        f'<text class="axis" transform="translate(20 {top+plot_h/2}) rotate(-90)" text-anchor="middle">Authentication E2E latency (ms)</text>',
        f'<path class="p50 line" d="{p50_path}"/>',
        f'<path class="p95 line" d="{p95_path}"/>',
    ])
    for px, p50, p95 in points:
        svg.append(f'<circle class="p50 point" cx="{x(px):.1f}" cy="{y(p50):.1f}" r="5"/>')
        svg.append(f'<circle class="p95 point" cx="{x(px):.1f}" cy="{y(p95):.1f}" r="5"/>')
        svg.append(f'<text class="value" x="{x(px):.1f}" y="{y(p50)+18:.1f}" text-anchor="middle">{p50:.0f}</text>')
    svg.extend([
        f'<line class="p50 line" x1="{width/2-75}" y1="{height-46}" x2="{width/2-50}" y2="{height-46}"/><text class="axis" x="{width/2-43}" y="{height-42}">p50</text>',
        f'<line class="p95 line" x1="{width/2+25}" y1="{height-46}" x2="{width/2+50}" y2="{height-46}"/><text class="axis" x="{width/2+57}" y="{height-42}">p95</text>',
        '</svg>',
    ])
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text("\n".join(svg) + "\n", encoding="utf-8")
    print(OUTPUT)


if __name__ == "__main__":
    main()
