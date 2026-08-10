#!/usr/bin/env python3
"""Capture reproducibility metadata without hostnames, usernames, or credentials."""

from __future__ import annotations

import json
import hashlib
import os
import platform
import re
import shutil
import subprocess
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "benchmark" / "results" / "environment.json"


def command(args: list[str]) -> str | None:
    try:
        return subprocess.run(
            args, cwd=ROOT, check=True, capture_output=True, text=True, timeout=20
        ).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return None


def version(executable: str, *args: str) -> str | None:
    path = shutil.which(executable)
    return command([path, *args]) if path else None


def chrome_version() -> str | None:
    candidates = [
        Path(os.environ.get("PROGRAMFILES", "")) / "Google/Chrome/Application/chrome.exe",
        Path(os.environ.get("PROGRAMFILES(X86)", "")) / "Google/Chrome/Application/chrome.exe",
    ]
    for candidate in candidates:
        if candidate.exists():
            output = command([
                "powershell", "-NoProfile", "-Command",
                f"(Get-Item -LiteralPath '{candidate}').VersionInfo.ProductVersion",
            ])
            if output:
                return output
    return version("google-chrome", "--version") or version("chromium", "--version")


def executable_version(path_value: str | None, *args: str) -> str | None:
    if not path_value:
        return None
    path = Path(path_value)
    if not path.exists():
        return None
    if platform.system() == "Windows" and path.suffix.lower() == ".exe":
        file_version = command([
            "powershell", "-NoProfile", "-Command",
            f"(Get-Item -LiteralPath '{path}').VersionInfo.ProductVersion",
        ])
        if file_version:
            return file_version
    return command([str(path), *args])


def memory_bytes() -> int | None:
    if platform.system() == "Windows":
        output = command([
            "powershell", "-NoProfile", "-Command",
            "(Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory",
        ])
        return int(output) if output and output.isdigit() else None
    try:
        match = re.search(r"MemTotal:\\s+(\\d+)", Path("/proc/meminfo").read_text())
        return int(match.group(1)) * 1024 if match else None
    except OSError:
        return None


def main() -> None:
    config = json.loads((ROOT / "benchmark/config/benchmark.json").read_text(encoding="utf-8"))
    network_config = json.loads((ROOT / "benchmark/config/network.json").read_text(encoding="utf-8"))
    extension = json.loads((ROOT / "packages/extension/package.json").read_text(encoding="utf-8"))
    data = {
        "schema_version": 1,
        "captured_at": datetime.now(timezone.utc).isoformat(),
        "source_commit": os.environ.get("UPSPA_SOURCE_COMMIT") or command(["git", "rev-parse", "HEAD"]),
        "source_branch": os.environ.get("UPSPA_SOURCE_BRANCH") or command(["git", "branch", "--show-current"]),
        "working_tree_clean": not bool(command(["git", "status", "--porcelain"])),
        "extension_version": extension.get("version"),
        "os": {"system": platform.system(), "release": platform.release(), "architecture": platform.machine()},
        "cpu": platform.processor() or None,
        "memory_bytes": memory_bytes(),
        "browser": {
            "installed_chrome": chrome_version(),
            "benchmark_chromium": executable_version(
                os.environ.get("BENCHMARK_BROWSER_PATH"), "--version"
            ),
        },
        "toolchains": {
            "python": platform.python_version(),
            "rustc": version("rustc", "--version"),
            "cargo": version("cargo", "--version"),
            "node": version("node", "--version") or executable_version(
                os.environ.get("BENCHMARK_NODE_PATH"), "--version"
            ),
            "go_host": version("go", "version"),
            "go_build_image": "golang:1.25-alpine",
            "docker": version("docker", "--version"),
        },
        "deployment": "controlled local distributed deployment",
        "sp_configuration": config["primary_configuration"],
        "benchmark_configuration": config,
        "network_emulation_configuration": network_config,
        "raw_result_manifest_sha256": hashlib.sha256(
            (ROOT / "benchmark/results/raw/SHA256SUMS").read_bytes()
        ).hexdigest(),
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    print(OUT)


if __name__ == "__main__":
    main()
