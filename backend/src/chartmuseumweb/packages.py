"""Reading chart packages: file listings, file contents, comparisons, and a small cache."""

from __future__ import annotations

import hashlib
import io
import tarfile
import threading
from collections import OrderedDict
from dataclasses import dataclass, field
from pathlib import PurePosixPath
from typing import Any, Dict, Hashable, List, Optional, Tuple

from chartmuseumcli.client import ChartVersion
from chartmuseumcli.packaging import ChartPackageError

# Files listed first, in this order (same as the CLI).
_PRIORITY = ("Chart.yaml", "values.yaml", "values.schema.json", "README.md", "Chart.lock")
_MAX_MEMBERS = 10_000
_MAX_UNPACKED = 256 * 1024 * 1024
TEXT_LIMIT = 2 * 1024 * 1024


@dataclass
class PackageFile:
    path: str
    size: int
    sha256: str
    data: bytes = field(repr=False)


@dataclass
class Package:
    filename: str
    data: bytes = field(repr=False)
    files: "OrderedDict[str, PackageFile]" = field(repr=False)
    meta: ChartVersion = field(default_factory=dict)

    @property
    def nbytes(self) -> int:
        return len(self.data) + sum(f.size for f in self.files.values())

    def listing(self) -> List[Dict[str, Any]]:
        return [
            {"path": f.path, "size": f.size, "sha256": f.sha256[:16]} for f in self.files.values()
        ]


def sort_key(path: str) -> Tuple[int, str]:
    if path in _PRIORITY:
        return (_PRIORITY.index(path), "")
    # Top-level files, then templates/, then the rest, alphabetically.
    depth_group = 0 if "/" not in path else (1 if path.startswith("templates/") else 2)
    return (len(_PRIORITY) + depth_group, path.lower())


def index_package(data: bytes) -> "OrderedDict[str, PackageFile]":
    """Every regular file of a chart package, keyed by its path below the chart folder."""
    try:
        tar = tarfile.open(fileobj=io.BytesIO(data), mode="r:gz")
    except (tarfile.TarError, OSError, EOFError) as exc:
        raise ChartPackageError(f"not a valid chart package (.tgz): {exc}") from None
    files: Dict[str, PackageFile] = {}
    total = 0
    with tar:
        try:
            members = tar.getmembers()
        except (tarfile.TarError, OSError, EOFError) as exc:
            raise ChartPackageError(f"not a valid chart package (.tgz): {exc}") from None
        if len(members) > _MAX_MEMBERS:
            raise ChartPackageError("the package has too many files")
        for member in members:
            if not member.isfile():
                continue
            parts = [p for p in PurePosixPath(member.name).parts if p not in (".", "/")]
            if len(parts) < 2 or ".." in parts:
                continue
            total += member.size
            if total > _MAX_UNPACKED:
                raise ChartPackageError("the package is too large once unpacked")
            handle = tar.extractfile(member)
            raw = handle.read() if handle else b""
            rel = "/".join(parts[1:])
            files[rel] = PackageFile(rel, len(raw), hashlib.sha256(raw).hexdigest(), raw)
    return OrderedDict((path, files[path]) for path in sorted(files, key=sort_key))


def file_payload(file: PackageFile, limit: int = TEXT_LIMIT) -> Dict[str, Any]:
    """JSON description of one file, with its text when it is text."""
    data = file.data
    binary = b"\x00" in data[:8192]
    text: Optional[str] = None
    if not binary:
        chunk = data[:limit]
        try:
            text = chunk.decode("utf-8")
        except UnicodeDecodeError as exc:
            # A cut in the middle of a multi-byte character is fine; anything else is binary.
            if len(data) > limit and exc.start >= len(chunk) - 3:
                text = chunk[: exc.start].decode("utf-8")
            else:
                binary = True
    return {
        "path": file.path,
        "size": file.size,
        "sha256": file.sha256,
        "binary": binary,
        "truncated": bool(text is not None and len(data) > limit),
        "content": text,
    }


def compare_files(old: Package, new: Package) -> List[Dict[str, Any]]:
    """Status of every file between two packages: added, removed, modified or unchanged."""
    paths = sorted(set(old.files) | set(new.files), key=sort_key)
    result = []
    for path in paths:
        a, b = old.files.get(path), new.files.get(path)
        if a is None:
            status = "added"
        elif b is None:
            status = "removed"
        elif a.sha256 != b.sha256:
            status = "modified"
        else:
            status = "unchanged"
        result.append(
            {
                "path": path,
                "status": status,
                "oldSize": a.size if a else None,
                "newSize": b.size if b else None,
            }
        )
    return result


class PackageCache:
    """Least-recently-used cache of downloaded packages, bounded by size in bytes."""

    def __init__(self, max_bytes: int) -> None:
        self.max_bytes = max_bytes
        self._items: "OrderedDict[Hashable, Package]" = OrderedDict()
        self._size = 0
        self._lock = threading.Lock()

    def get(self, key: Hashable) -> Optional[Package]:
        with self._lock:
            package = self._items.get(key)
            if package is not None:
                self._items.move_to_end(key)
            return package

    def put(self, key: Hashable, package: Package) -> None:
        size = package.nbytes
        if size > self.max_bytes:
            return
        with self._lock:
            old = self._items.pop(key, None)
            if old is not None:
                self._size -= old.nbytes
            self._items[key] = package
            self._size += size
            while self._size > self.max_bytes and self._items:
                _, evicted = self._items.popitem(last=False)
                self._size -= evicted.nbytes

    def clear(self) -> None:
        with self._lock:
            self._items.clear()
            self._size = 0
