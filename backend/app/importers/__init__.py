"""Pluggable contest standings importer registry."""

from app.importers.award import AwardImporter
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
from app.importers.ioi import IOIImporter

register_importer("canonical_json", CanonicalJSONImporter)
register_importer("domjudge", DOMjudgeImporter)
register_importer("excel", ExcelCSVImporter)
register_importer("csv", ExcelCSVImporter)
register_importer("ioi", IOIImporter)
register_importer("award", AwardImporter)

__all__ = [
    "AwardImporter",
    "BaseImporter",
    "CanonicalJSONImporter",
    "DOMjudgeImporter",
    "ExcelCSVImporter",
    "IOIImporter",
    "ImportOptions",
    "get_importer",
    "list_importers",
    "normalize_canonical_standings",
    "register_importer",
]
