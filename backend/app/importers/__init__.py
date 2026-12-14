"""Pluggable contest standings importer registry."""

from app.importers.base import (
    BaseImporter,
    ImportOptions,
    get_importer,
    list_importers,
    normalize_canonical_standings,
    register_importer,
)
from app.importers.canonical_json import CanonicalJSONImporter
from app.importers.domjudge import DOMjudgeImporter
from app.importers.excel_csv import ExcelCSVImporter

register_importer("canonical_json", CanonicalJSONImporter)
register_importer("domjudge", DOMjudgeImporter)
register_importer("excel", ExcelCSVImporter)
register_importer("csv", ExcelCSVImporter)

__all__ = [
    "BaseImporter",
    "CanonicalJSONImporter",
    "DOMjudgeImporter",
    "ExcelCSVImporter",
    "ImportOptions",
    "get_importer",
    "list_importers",
    "normalize_canonical_standings",
    "register_importer",
]
