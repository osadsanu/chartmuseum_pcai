"""Packaging a chart folder uploaded from the browser."""

from __future__ import annotations

import tempfile
from pathlib import Path
from typing import Iterable, List, Tuple

from chartmuseumcli.packaging import ChartPackageError, package_chart

MAX_DEPTH = 32


def clean_relative_path(raw: str) -> List[str]:
    """Split a browser-supplied relative path, refusing anything that could escape the folder."""
    parts = [p for p in raw.replace("\\", "/").split("/") if p not in ("", ".")]
    if not parts:
        raise ChartPackageError(f"invalid file path {raw!r}")
    if ".." in parts or ":" in parts[0] or len(parts) > MAX_DEPTH:
        raise ChartPackageError(f"invalid file path {raw!r}")
    if any("\x00" in p for p in parts):
        raise ChartPackageError(f"invalid file path {raw!r}")
    return parts


def package_folder(entries: Iterable[Tuple[str, bytes]], *, use_helm: bool) -> Tuple[str, bytes, str]:
    """Write the files to a temporary folder and package the chart in it.

    The chart is the shallowest folder holding a Chart.yaml. Returns
    ``(filename, tgz_bytes, "helm" | "python")``.
    """
    with tempfile.TemporaryDirectory(prefix="cmweb-") as tmp:
        source = Path(tmp) / "src"
        output = Path(tmp) / "out"
        source.mkdir()
        for raw_path, data in entries:
            target = source.joinpath(*clean_relative_path(raw_path))
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
        chart_files = sorted(
            source.rglob("Chart.yaml"), key=lambda p: (len(p.relative_to(source).parts), str(p))
        )
        if not chart_files:
            raise ChartPackageError("the folder has no Chart.yaml, so it is not a Helm chart")
        tgz, built_with = package_chart(chart_files[0].parent, output, use_helm=use_helm)
        return tgz.name, tgz.read_bytes(), built_with
