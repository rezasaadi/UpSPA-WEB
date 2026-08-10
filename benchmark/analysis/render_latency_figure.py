#!/usr/bin/env python3
"""Render the primary p50/p95 latency figure as dependency-free SVG."""

from __future__ import annotations

import csv
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "benchmark/results/derived/latency_summary.csv"
OUTPUT = ROOT / "benchmark/results/figures/local_latency.svg"
FLOWS = [
    ("setup", "Setup"),
    ("registration", "Sign-up"),
    ("authentication", "Sign-in"),
    ("site_password_update", "Site-password\nupdate"),
    ("master_password_update", "Master-password\nupdate"),
]


def main() -> None:
    rows = list(csv.DictReader(SOURCE.open(encoding="utf-8")))
    values = {
        (row["system"], row["flow"]): (float(row["p50_ms"]), float(row["p95_ms"]))
        for row in rows if row["experiment_id"] == "local-primary"
    }
    maximum = max(p95 for pair in values.values() for p95 in [pair[1]])
    y_max = max(100, int(math.ceil(maximum / 50.0) * 50))
    width, height = 920, 500
    left, right, top, bottom = 82, 28, 55, 100
    plot_w, plot_h = width - left - right, height - top - bottom
    group_w = plot_w / len(FLOWS)
    bar_w = 40

    def y(value: float) -> float:
        return top + plot_h * (1 - value / y_max)

    svg = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}">',
        '<style>text{font-family:Arial,sans-serif;fill:#222}.title{font-size:19px;font-weight:600}.axis{font-size:12px}.value{font-size:11px}.grid{stroke:#d9d9d9;stroke-width:1}.frame{stroke:#333;stroke-width:1;fill:none}.upspa{fill:#3274a1}.baseline{fill:#e1812c}.whisker{stroke:#222;stroke-width:1.5}</style>',
        '<rect width="100%" height="100%" fill="white"/>',
        f'<text class="title" x="{width/2}" y="27" text-anchor="middle">End-to-end latency in the controlled local deployment</text>',
    ]
    for tick in range(0, y_max + 1, 50):
        yy = y(tick)
        svg.append(f'<line class="grid" x1="{left}" y1="{yy:.1f}" x2="{left+plot_w}" y2="{yy:.1f}"/>')
        svg.append(f'<text class="axis" x="{left-10}" y="{yy+4:.1f}" text-anchor="end">{tick}</text>')
    svg.append(f'<rect class="frame" x="{left}" y="{top}" width="{plot_w}" height="{plot_h}"/>')
    svg.append(f'<text class="axis" transform="translate(20 {top+plot_h/2}) rotate(-90)" text-anchor="middle">Latency (ms)</text>')

    systems = [("UPSPA", "upspa", -23), ("LOCAL_BASELINE", "baseline", 23)]
    for index, (flow, label) in enumerate(FLOWS):
        center = left + group_w * (index + 0.5)
        for system, css_class, offset in systems:
            pair = values.get((system, flow))
            if not pair:
                continue
            p50, p95 = pair
            x = center + offset - bar_w / 2
            bar_y = y(p50)
            svg.append(f'<rect class="{css_class}" x="{x:.1f}" y="{bar_y:.1f}" width="{bar_w}" height="{top+plot_h-bar_y:.1f}"/>')
            wx = x + bar_w / 2
            svg.append(f'<line class="whisker" x1="{wx:.1f}" y1="{y(p95):.1f}" x2="{wx:.1f}" y2="{bar_y:.1f}"/>')
            svg.append(f'<line class="whisker" x1="{wx-7:.1f}" y1="{y(p95):.1f}" x2="{wx+7:.1f}" y2="{y(p95):.1f}"/>')
            svg.append(f'<text class="value" x="{wx:.1f}" y="{bar_y-6:.1f}" text-anchor="middle">{p50:.1f}</text>')
        label_lines = label.split("\n")
        for line_index, line in enumerate(label_lines):
            svg.append(f'<text class="axis" x="{center:.1f}" y="{top+plot_h+28+line_index*15}" text-anchor="middle">{line}</text>')

    legend_y = height - 20
    svg.extend([
        f'<rect class="upspa" x="{width/2-125}" y="{legend_y-11}" width="14" height="14"/><text class="axis" x="{width/2-105}" y="{legend_y}">UpSPA</text>',
        f'<rect class="baseline" x="{width/2+10}" y="{legend_y-11}" width="14" height="14"/><text class="axis" x="{width/2+30}" y="{legend_y}">Local extension baseline</text>',
        f'<text class="axis" x="{width-28}" y="{legend_y}" text-anchor="end">bars: p50; whiskers: p95; n=30</text>',
        '</svg>',
    ])
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text("\n".join(svg) + "\n", encoding="utf-8")
    print(OUTPUT)


if __name__ == "__main__":
    main()
