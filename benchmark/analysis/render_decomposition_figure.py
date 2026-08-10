#!/usr/bin/env python3
"""Render a mathematically additive mean-latency decomposition."""

from __future__ import annotations

import csv
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "benchmark/results/derived/component_summary.csv"
OUTPUT = ROOT / "benchmark/results/figures/latency_decomposition.svg"
FLOWS = [("registration", "Sign-up"), ("authentication", "Sign-in"), ("site_password_update", "Password update")]
SEGMENTS = [
    ("crypto_ms_mean", "Crypto/WASM", "#4c78a8"),
    ("sp_wait_ms_mean", "SP waiting", "#f58518"),
    ("dom_ms_mean", "DOM filling", "#54a24b"),
    ("website_ms_mean", "LS/website", "#e45756"),
    ("extension_other_ms_mean", "Other extension", "#b279a2"),
]


def main() -> None:
    rows = list(csv.DictReader(SOURCE.open(encoding="utf-8")))
    selected = {
        row["flow"]: row for row in rows
        if row["experiment_id"] == "local-primary" and row["system"] == "UPSPA"
    }
    totals = {flow: sum(float(selected[flow][metric]) for metric, _, _ in SEGMENTS) for flow, _ in FLOWS}
    y_max = int(math.ceil(max(totals.values()) / 50) * 50)
    width, height = 820, 480
    left, right, top, bottom = 82, 25, 55, 95
    plot_w, plot_h = width - left - right, height - top - bottom
    group_w = plot_w / len(FLOWS)
    bar_w = 90
    y = lambda value: top + plot_h * (1 - value / y_max)
    svg = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}">',
        '<style>text{font-family:Arial,sans-serif;fill:#222}.title{font-size:19px;font-weight:600}.axis{font-size:12px}.value{font-size:11px}.grid{stroke:#ddd;stroke-width:1}.frame{stroke:#333;fill:none}</style>',
        '<rect width="100%" height="100%" fill="white"/>',
        f'<text class="title" x="{width/2}" y="27" text-anchor="middle">Mean end-to-end latency decomposition (local)</text>',
    ]
    for tick in range(0, y_max + 1, 50):
        yy = y(tick)
        svg.append(f'<line class="grid" x1="{left}" y1="{yy:.1f}" x2="{left+plot_w}" y2="{yy:.1f}"/>')
        svg.append(f'<text class="axis" x="{left-10}" y="{yy+4:.1f}" text-anchor="end">{tick}</text>')
    svg.append(f'<rect class="frame" x="{left}" y="{top}" width="{plot_w}" height="{plot_h}"/>')
    svg.append(f'<text class="axis" transform="translate(20 {top+plot_h/2}) rotate(-90)" text-anchor="middle">Mean latency (ms)</text>')
    for index, (flow, label) in enumerate(FLOWS):
        center = left + group_w * (index + 0.5)
        accumulated = 0.0
        for metric, _, color in SEGMENTS:
            value = float(selected[flow][metric])
            next_value = accumulated + value
            svg.append(f'<rect x="{center-bar_w/2:.1f}" y="{y(next_value):.1f}" width="{bar_w}" height="{y(accumulated)-y(next_value):.1f}" fill="{color}"/>')
            accumulated = next_value
        svg.append(f'<text class="value" x="{center:.1f}" y="{y(accumulated)-7:.1f}" text-anchor="middle">{accumulated:.1f}</text>')
        svg.append(f'<text class="axis" x="{center:.1f}" y="{top+plot_h+25}" text-anchor="middle">{label}</text>')
    legend_x = 75
    for _, label, color in SEGMENTS:
        svg.append(f'<rect x="{legend_x}" y="{height-39}" width="13" height="13" fill="{color}"/>')
        svg.append(f'<text class="axis" x="{legend_x+18}" y="{height-28}">{label}</text>')
        legend_x += 145
    svg.append('</svg>')
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text("\n".join(svg) + "\n", encoding="utf-8")
    print(OUTPUT)


if __name__ == "__main__":
    main()
