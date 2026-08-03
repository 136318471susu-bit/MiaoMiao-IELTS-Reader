from __future__ import annotations

import json
import shutil
import unittest
from pathlib import Path

from extract_words import run


class ExtractionIntegrationTest(unittest.TestCase):
    def test_real_pdf_is_repeatable_and_keeps_column_order(self) -> None:
        project = Path(__file__).resolve().parents[1]
        source = project.parent / "雅思3000单词.pdf"
        if not source.exists():
            self.skipTest("公开 CI 中不包含私有源 PDF")
        private_dir = project / "private-data"
        private_dir.mkdir(exist_ok=True)
        first_dir = private_dir / ".extraction-test-first"
        second_dir = private_dir / ".extraction-test-second"
        first_dir.mkdir(exist_ok=True)
        second_dir.mkdir(exist_ok=True)
        try:
            first = run(source, first_dir)
            second = run(source, second_dir)
            self.assertEqual(first["unique"], second["unique"])
            bank = json.loads((first_dir / "ielts-words-private.json").read_text(encoding="utf-8"))
            headwords = [word["headword"] for word in bank["words"]]
            self.assertEqual(headwords[:4], ["abandon", "discard", "ability", "abnormal"])
            self.assertIn("accept", headwords)
            self.assertIn("accuse", headwords)
            self.assertLess(headwords.index("accept"), headwords.index("accuse"))
            self.assertEqual(bank["wordCount"], len(bank["words"]))
        finally:
            for directory in (first_dir, second_dir):
                if directory.resolve().parent == private_dir.resolve():
                    shutil.rmtree(directory, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
